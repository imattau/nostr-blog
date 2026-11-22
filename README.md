# nostr-blog

A static [NIP-5A nsite](https://github.com/nostr-protocol/nips/blob/master/5A.md) for Nostr blog posts. The default build uses the nsyte publishing account as the blog author; an optional Node SSR deployment remains available.

## Features

- Static NIP-5A site built with Astro and published through nsyte
- Kind 30023 long-form articles rendered via Markdown
- Kind 1 short notes with inline image/video embedding
- Featured post with hero image
- "Load More" pagination
- Light/dark mode
- Nostr-native comments via Disgus
- Author profile page
- Build-time post snapshot from Nostr relays

## Getting Started

### Nsite development

```bash
npm ci
NSITE_NPUB=npub1... npm run dev
```

Open `http://localhost:4321`. The build uses the nsite signer account as the blog author; there is no setup form.

### Node SSR development (optional)

```bash
npm run dev:server
```

This keeps the original runtime setup form and server API.

### Production nsite

```bash
NSITE_NPUB=npub1... npm run build
```

This creates the static site in `dist-nsite/`.

### Node SSR production (optional)

```bash
npm run build:server
npm start
```

Configure the Node server via environment variables:

| Variable | Default | Description |
|---|---|---|
| `PORT` | `4321` | HTTP server port |
| `HOST` | `127.0.0.1` | Bind address |

### Deploy the Node SSR app (optional)

```bash
scripts/deploy-remote.sh --host user@server --domain blog.example.com
```

See `scripts/deploy-remote.sh --help` for options (Caddy/nginx reverse proxy, systemd service, etc.).

### Publish as an Nsite

The nsite output has no setup page or server API. It uses the public key of the nsyte publishing account as the blog author, fetches that account's `#nostrblog` posts while building, and emits static home, author, and post pages.

1. Install and configure [nsyte](https://nsyte.run/docs/installation/) with the NIP-46 or local signer account that owns the site.
2. Set `NSITE_NPUB` to that account's public npub. Never put a private key or bunker secret in this variable.
3. Optionally set `NSITE_SITE_URL` to the public gateway URL for canonical tags and sitemap generation, then publish:

```bash
NSITE_NPUB=npub1... NSITE_SITE_URL=https://your-nsite-gateway.example npm run deploy:nsite
```

The project config in `.nsite/config.json` selects the named NIP-5A site `nostr-blog`, leaves account-wide profile and relay metadata untouched, and sets `/index.html` as the client-route fallback. Signer credentials stay in nsyte's secure credential store. Rebuild and redeploy after publishing new blog posts so the static pages and manifest include them.

The build stops if it cannot fetch either the signer's profile or tagged posts, to avoid publishing an empty snapshot after a relay outage. Set `NSITE_ALLOW_EMPTY=true` only when an empty site is intentional.

## How It Works

1. `NSITE_NPUB` is decoded to the public key that owns the nsite and authored blog.
2. The build discovers that author's relay list and fetches profile metadata and `#nostrblog` posts.
3. Astro generates static home, author, and post HTML into `dist-nsite/`.
4. `nsyte deploy` uploads the files to Blossom servers and publishes a named NIP-5A manifest.

For the optional Node SSR mode, use `npm run dev:server` or `npm run build:server`; that mode continues using the runtime setup form and server cache.

## Security

- All user-facing text is HTML-escaped before DOM injection
- Markdown content is stripped of raw HTML before parsing
- Image/video URLs are validated against allowed protocols
- Content Security Policy headers are set on all responses
- API endpoints have CSRF origin validation and rate limiting
- Server binds to `127.0.0.1` by default (reverse proxy expected)
- The bundled Disgus comments library handles all key material client-side

## Tech Stack

- [Astro](https://astro.build) 5 (static nsite output; optional Node adapter)
- [nostr-tools](https://github.com/nbd-wtf/nostr-tools) 2
- [Nostrify](https://nostrify.dev) 0.55 (relay and event handling)
- [marked](https://marked.js.org) 15
- [Tailwind CSS](https://tailwindcss.com) 3
