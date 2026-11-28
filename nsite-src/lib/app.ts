import { queryNostr, pubkeyFromNsiteHostname, encodeNpub } from "../../src/lib/nostr";
import { normalizeEvent, type Post, type Profile } from "../../src/lib/normalize";
import { fetchOlderPosts, fetchPostBySlug, renderFeaturedPost, renderMarkdown, renderPostCard } from "../../src/lib/client";
import { renderNoteContent, sanitizeImageUrl } from "../../src/lib/sanitize";

const BOOTSTRAP_RELAYS = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://relay.nostr.band",
];
const OPEN_WRITE_RELAYS = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://relay.nostr.band",
  "wss://relay.nostr.bg",
  "wss://relay.nostrata.xyz",
];

interface NsiteBlog {
  npub: string;
  pubkey: string;
  relays: string[];
  profile: Profile;
  posts: Post[];
}

const emptyProfile: Profile = {
  name: "",
  displayName: "",
  picture: "",
  banner: "",
  about: "",
  nip05: "",
  website: "",
};

async function loadBlog(hostname: string, siteId: string): Promise<NsiteBlog> {
  const pubkey = pubkeyFromNsiteHostname(hostname, siteId);
  const npub = encodeNpub(pubkey);
  const relayEvents = await queryNostr(BOOTSTRAP_RELAYS, {
    kinds: [10002], authors: [pubkey], limit: 1,
  }, 6000);
  const authorRelays = relayEvents[0]?.tags
    .filter((tag) => tag[0] === "r" && tag[1]?.startsWith("wss://"))
    .map((tag) => tag[1]) ?? [];
  const relays = [...new Set([...BOOTSTRAP_RELAYS, ...authorRelays])];

  const [profileEvents, postEvents] = await Promise.all([
    queryNostr(relays, { kinds: [0], authors: [pubkey], limit: 1 }, 8000),
    queryNostr(relays, { kinds: [1, 30023], authors: [pubkey], "#t": ["nostrblog"], limit: 50 }, 10_000),
  ]);

  let profile = emptyProfile;
  try {
    const metadata = JSON.parse(profileEvents[0]?.content || "{}");
    profile = {
      name: typeof metadata.name === "string" ? metadata.name : "",
      displayName: typeof metadata.display_name === "string" ? metadata.display_name : (typeof metadata.name === "string" ? metadata.name : ""),
      picture: typeof metadata.picture === "string" ? metadata.picture : "",
      banner: typeof metadata.banner === "string" ? metadata.banner : "",
      about: typeof metadata.about === "string" ? metadata.about : "",
      nip05: typeof metadata.nip05 === "string" ? metadata.nip05 : "",
      website: typeof metadata.website === "string" ? metadata.website : "",
    };
  } catch {
    // The blog can still render posts if the author profile is unavailable.
  }

  const posts = postEvents
    .map(normalizeEvent)
    .filter((post): post is Post => post !== null)
    .filter((post, index, all) => all.findIndex((candidate) => candidate.id === post.id) === index)
    .sort((a, b) => b.publishedAt - a.publishedAt);

  return { npub, pubkey, relays, profile, posts };
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function renderAuthor(blog: NsiteBlog): string {
  const profile = blog.profile;
  const name = profile.displayName || profile.name || "Nostr Blog";
  const picture = sanitizeImageUrl(profile.picture);
  return `<a href="/about.html" class="group block rounded-xl border border-gray-200 dark:border-gray-800 p-5 hover:shadow-md hover:border-gray-300 dark:hover:border-gray-700 transition-all"><div class="flex items-start gap-4">${picture ? `<img src="${picture}" alt="${escapeHtml(name)}" class="w-14 h-14 rounded-full object-cover shrink-0 bg-gray-100 dark:bg-gray-900" />` : `<div class="w-14 h-14 rounded-full bg-blue-100 dark:bg-blue-900 flex items-center justify-center shrink-0"><span class="text-lg font-bold text-blue-600 dark:text-blue-400">${escapeHtml((name[0] || "?").toUpperCase())}</span></div>`}<div class="min-w-0"><h1 class="text-lg font-semibold group-hover:text-blue-600 dark:group-hover:text-blue-400">${escapeHtml(name)}</h1>${profile.about ? `<p class="text-sm text-gray-600 dark:text-gray-400 mt-1 line-clamp-2">${escapeHtml(profile.about)}</p>` : ""}<p class="text-xs text-gray-400 dark:text-gray-500 mt-1 font-mono truncate">${escapeHtml(blog.npub.slice(0, 16))}...${escapeHtml(blog.npub.slice(-8))}</p><p class="text-sm text-blue-600 dark:text-blue-400 mt-2 font-medium">About the author &rarr;</p></div></div></a>`;
}

function renderHome(blog: NsiteBlog): string {
  const { posts, relays, pubkey } = blog;
  const featured = posts.find((post) => post.image) || posts[0];
  const remaining = posts.filter((post) => post.id !== featured?.id);
  const featuredHtml = featured
    ? `<section class="mb-16">${renderFeaturedPost(featured).replace(`href="/post/${featured.slug}"`, `href="/post/${encodeURIComponent(featured.slug)}.html"`)}</section>`
    : `<div class="text-center py-20"><h2 class="text-2xl font-bold mb-4">No posts yet</h2><p class="text-gray-500 dark:text-gray-400">No #nostrblog posts were found on the author's relays.</p></div>`;
  const postGrid = remaining.map((post) => renderPostCard(post).replace(`href="/post/${post.slug}"`, `href="/post/${encodeURIComponent(post.slug)}.html"`)).join("");

  return `<div class="max-w-5xl mx-auto px-4 py-12 sm:py-16"><section class="mb-12">${renderAuthor(blog)}</section><section class="mb-10"><form id="search-form" class="relative" role="search" onsubmit="return false"><input id="search-input" type="search" placeholder="Search posts..." autocomplete="off" class="w-full pl-10 pr-4 py-2.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 focus:ring-2 focus:ring-blue-500 outline-none text-sm" /><svg class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg><div id="search-results" class="hidden absolute top-full left-0 right-0 mt-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-xl z-50 max-h-[60vh] overflow-y-auto"></div></form></section>${featuredHtml}${remaining.length ? `<section>${featured?.image ? `<h2 class="text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-6">More Posts</h2>` : ""}<div id="post-grid" class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">${postGrid}</div></section>` : `<div id="post-grid" class="hidden"></div>`}<div class="mt-10 text-center"><button id="load-more-btn" class="hidden px-6 py-3 rounded-lg bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-50">Load More Posts</button><p id="load-more-status" class="hidden text-sm text-gray-500 mt-4"></p></div><script type="application/json" id="runtime-post-data">${JSON.stringify({ pubkey, relays, ids: posts.map((post) => post.id), oldestTime: posts.at(-1)?.publishedAt, posts: posts.map(({ slug, title, summary, content }) => ({ slug, title, summary, content })) }).replace(/</g, "\\u003c")}</script></div>`;
}

function renderAbout(blog: NsiteBlog): string {
  const { profile, npub, posts } = blog;
  const name = profile.displayName || profile.name || "Nostr Blog";
  const picture = sanitizeImageUrl(profile.picture);
  const banner = sanitizeImageUrl(profile.banner);
  const website = profile.website ? (/^https?:\/\//i.test(profile.website) ? profile.website : `https://${profile.website}`) : "";
  const cards = posts.map((post) => `<a href="/post/${encodeURIComponent(post.slug)}.html" class="group block rounded-xl border border-gray-200 dark:border-gray-800"><div class="p-5"><div class="text-xs text-gray-500 dark:text-gray-400 mb-2">${new Date(post.publishedAt * 1000).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })}</div><h3 class="text-lg font-semibold group-hover:text-blue-600">${escapeHtml(post.title)}</h3>${post.summary ? `<p class="text-sm text-gray-600 dark:text-gray-400 mt-2">${escapeHtml(post.summary)}</p>` : ""}</div></a>`).join("");
  return `<div class="max-w-5xl mx-auto px-4 py-12 sm:py-16"><div class="text-center" itemscope itemtype="https://schema.org/Person">${banner ? `<div class="aspect-[3/1] rounded-2xl overflow-hidden mb-8 bg-gray-100"><img src="${banner}" alt="" class="w-full h-full object-cover" /></div>` : ""}<div class="${banner ? "-mt-16 mb-6" : "mb-6"}">${picture ? `<img src="${picture}" alt="${escapeHtml(name)}" itemprop="image" class="w-28 h-28 rounded-full object-cover mx-auto border-4 border-white dark:border-gray-950 bg-gray-100" />` : `<div class="w-28 h-28 rounded-full bg-blue-100 dark:bg-blue-900 flex items-center justify-center mx-auto border-4 border-white dark:border-gray-950"><span class="text-3xl font-bold text-blue-600">${escapeHtml((name[0] || "?").toUpperCase())}</span></div>`}</div><h1 class="text-3xl font-bold mb-2" itemprop="name">${escapeHtml(name)}</h1>${profile.nip05 ? `<p class="text-sm text-green-600 mb-3">&#10003; ${escapeHtml(profile.nip05)}</p>` : ""}${website ? `<a href="${escapeHtml(website)}" target="_blank" rel="noopener noreferrer" itemprop="url" class="inline-block text-sm text-blue-600 hover:underline mb-4">${escapeHtml(website.replace(/^https?:\/\//, ""))}</a>` : ""}${profile.about ? `<p class="mt-6 text-left max-w-xl mx-auto text-gray-700 dark:text-gray-300 leading-relaxed whitespace-pre-wrap" itemprop="description">${escapeHtml(profile.about)}</p>` : ""}<div class="mt-10 pt-8 border-t border-gray-200 dark:border-gray-800"><dl class="flex justify-center gap-8"><div><dt class="text-2xl font-bold">${posts.length}</dt><dd class="text-sm text-gray-500">Posts</dd></div><div><dt class="text-xs text-gray-400 break-all max-w-[200px] font-mono">${escapeHtml(npub.slice(0, 16))}...${escapeHtml(npub.slice(-8))}</dt><dd class="text-sm text-gray-500 mt-0.5">npub</dd></div></dl></div></div>${posts.length ? `<section class="mt-16"><h2 class="text-xl font-bold mb-6">Posts by ${escapeHtml(name)}</h2><div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">${cards}</div></section>` : ""}<div class="text-center mt-10"><a href="/" class="text-sm text-blue-600 hover:underline">&larr; Back to blog</a></div></div>`;
}

function renderPost(post: Post, relays: string[]): string {
  const image = sanitizeImageUrl(post.image);
  const commentRelays = [...new Set([...relays, ...OPEN_WRITE_RELAYS])].join(",");
  return `<nav aria-label="Breadcrumb" class="max-w-3xl mx-auto px-4 pt-8 text-sm text-gray-500"><a href="/">Home</a><span class="px-2">/</span><span>${escapeHtml(post.title)}</span></nav><article class="max-w-3xl mx-auto px-4 py-8 sm:py-12">${image ? `<div class="aspect-[2/1] rounded-2xl overflow-hidden mb-8 bg-gray-100"><img src="${image}" alt="${escapeHtml(post.title)}" class="w-full h-full object-cover" /></div>` : ""}<header class="mb-10"><div class="text-sm text-gray-500 mb-4">${new Date(post.publishedAt * 1000).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })} · ${post.kind === 30023 ? "Article" : "Note"}</div><h1 class="text-3xl sm:text-4xl font-bold leading-tight">${escapeHtml(post.title)}</h1></header><div id="nsite-post-body" class="prose dark:prose-invert max-w-none"></div><footer class="mt-16 pt-8 border-t border-gray-200 dark:border-gray-800"><a href="/" class="text-sm text-blue-600 hover:underline">&larr; Back to all posts</a></footer><section class="max-w-3xl mx-auto px-4 pb-16"><h2 class="text-xl font-bold mb-6">Comments</h2><disgus-comments pubkey="${post.pubkey}" relays="${escapeHtml(commentRelays)}"${post.kind === 1 ? ` event-id="${post.id}"` : ""}></disgus-comments></section></article>`;
}

function attachHomeInteractions(blog: NsiteBlog): void {
  const button = document.getElementById("load-more-btn") as HTMLButtonElement | null;
  const status = document.getElementById("load-more-status");
  const grid = document.getElementById("post-grid");
  const runtimeData = document.getElementById("runtime-post-data");
  const data = JSON.parse(runtimeData?.textContent || "{}") as { ids?: string[]; oldestTime?: number };
  const knownIds = new Set(data.ids || []);
  let oldestTime = data.oldestTime;

  if (blog.posts.length && button) {
    button.classList.remove("hidden");
    button.addEventListener("click", async () => {
      if (!status || !grid) return;
      button.disabled = true;
      const posts = await fetchOlderPosts([blog.pubkey], blog.relays, oldestTime, knownIds);
      if (!posts.length) {
        status.textContent = "No more posts found.";
        status.classList.remove("hidden");
        button.classList.add("hidden");
        return;
      }
      for (const post of posts) {
        knownIds.add(post.id);
        const wrapper = document.createElement("div");
        wrapper.innerHTML = renderPostCard(post);
        const card = wrapper.firstElementChild as HTMLAnchorElement | null;
        if (card) card.href = `/post/${encodeURIComponent(post.slug)}.html`;
        if (card) grid.appendChild(card);
      }
      oldestTime = posts.at(-1)?.publishedAt;
      button.disabled = false;
    });
  }

  const input = document.getElementById("search-input") as HTMLInputElement | null;
  const results = document.getElementById("search-results");
  input?.addEventListener("input", () => {
    const query = input.value.trim().toLowerCase();
    if (!results) return;
    if (query.length < 2) {
      results.classList.add("hidden");
      return;
    }
    const found = blog.posts.filter((post) => `${post.title} ${post.summary} ${post.content}`.toLowerCase().includes(query)).slice(0, 20);
    results.innerHTML = found.length
      ? found.map((post) => `<a href="/post/${encodeURIComponent(post.slug)}.html" class="block p-3 hover:bg-gray-50 dark:hover:bg-gray-800 border-b border-gray-100 dark:border-gray-800"><div class="text-sm font-medium">${escapeHtml(post.title)}</div>${post.summary ? `<div class="text-xs text-gray-500 mt-0.5">${escapeHtml(post.summary)}</div>` : ""}</a>`).join("")
      : '<div class="p-4 text-sm text-gray-500">No results found.</div>';
    results.classList.remove("hidden");
  });
}

function ensureCommentsScript(): void {
  if (document.querySelector('script[src="/disgus/disgus.js"]')) return;
  const script = document.createElement("script");
  script.src = "/disgus/disgus.js";
  script.defer = true;
  document.body.appendChild(script);
}

export async function startNsiteApp(): Promise<void> {
  const container = document.getElementById("nsite-app");
  if (!container) return;
  const siteId = container.dataset.siteId || "nostr-blog";

  try {
    const blog = await loadBlog(window.location.hostname, siteId);
    const path = decodeURIComponent(window.location.pathname);
    const postMatch = path.match(/^\/post\/(.+?)(?:\.html)?\/?$/);

    if (postMatch) {
      const post = await fetchPostBySlug([blog.pubkey], blog.relays, postMatch[1]);
      if (!post) {
        container.innerHTML = '<article class="max-w-3xl mx-auto px-4 py-20 text-center"><h1 class="text-2xl font-bold mb-3">Post not found</h1><a href="/" class="text-blue-600 hover:underline">&larr; Back to all posts</a></article>';
        return;
      }
      container.innerHTML = renderPost(post, blog.relays);
      const body = document.getElementById("nsite-post-body");
      if (body) {
        if (post.kind === 30023) renderMarkdown(post.content, body);
        else body.innerHTML = renderNoteContent(post.content);
      }
      ensureCommentsScript();
      return;
    }

    if (path === "/about.html" || path === "/about") {
      container.innerHTML = renderAbout(blog);
      return;
    }

    container.innerHTML = renderHome(blog);
    attachHomeInteractions(blog);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load this nsite.";
    container.innerHTML = `<div class="max-w-3xl mx-auto px-4 py-20 text-center"><h1 class="text-2xl font-bold mb-3">Nostr Blog unavailable</h1><p class="text-sm text-gray-500 dark:text-gray-400">${escapeHtml(message)}</p></div>`;
  }
}
