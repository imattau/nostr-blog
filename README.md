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
- Client-side profile and post loading from Nostr relays

## Getting Started

### Nsite development

```bash
npm ci
npm run dev
```

The local server serves the static nsite app shell. Author data loads when the site is opened at its published NIP-5A hostname, whose address encodes the author's public key.

### Node SSR development (optional)

```bash
npm run dev:server
```

This keeps the original runtime setup form and server API.

### Production nsite

```bash
npm run build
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

The nsite output has no setup page or server API. The build creates a static app shell and does not need account details or relay access. When opened at its published NIP-5A hostname, the app derives the author from the public key encoded in that hostname and fetches the account's profile and `#nostrblog` posts from Nostr relays. The site id in the hostname must match `.nsite/config.json`.

1. Install and configure [nsyte](https://nsyte.run/docs/installation/) with the NIP-46 or local signer account that owns the site.
2. Build and publish the site with the configured nsyte signer:

```bash
npm run deploy:nsite
```

The project config in `.nsite/config.json` selects the named NIP-5A site `nostr-blog`, leaves account-wide profile and relay metadata untouched, and sets `/index.html` as the client-route fallback. Signer credentials stay in nsyte's secure credential store. Rebuild only when the app changes; posts and profile updates are loaded from relays at runtime.

## How It Works

1. `npm run build` generates the static app shell in `dist-nsite/` without a configured npub.
2. At runtime, the app decodes the author's public key from the published NIP-5A hostname, then fetches profile metadata and `#nostrblog` posts.
3. `nsyte deploy` uploads the files to Blossom servers and publishes a named NIP-5A manifest using the local nsyte signer.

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
