# litrop-plugins

This repository stores external modepacks for MEGA-MD.

- Modepack path: `plugins-optional/`
- Source project: `pgwiz/pgwiz-md-litrop`
## Sync note (2026-12-12)

194 of the 212 optional plugins share filenames with PGWIZ-MD and are synced
byte-for-byte to its fixed versions (`origin/main`, with the 16 free-provider
rescues taken from `origin/muse/free-providers`). The 18 optional-only plugins
were audited separately: dead discardapi calls were replaced with free/local
providers (icanhazdadjoke + local jokes, local quotes, local `qrcode`,
TinyURL/is.gd, Openverse fallback), the hardcoded-key YouTube fallback was
removed in favour of the owner's ytsp extractor (`YTSP_API_BASE` env
override) with a clear fail-fast message, and dangerous/SSRF-prone commands
were gated or validated (`wipe` owner/admin + count cap, `tagall` admin,
`pingweb`/`tinyurl`/`igsc` public-URL checks).

These plugins expect the litrop core to provide `../lib/baileys/loader`,
`../lib/identity.js`, `../lib/apiUtils.js`, `../lib/freeProviders.js`,
`../lib/localImage.js` and `../lib/categoryImage.js` (same relative paths as
PGWIZ-MD). API keys, where needed, come from environment variables only.
