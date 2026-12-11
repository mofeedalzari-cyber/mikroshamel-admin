# Production deployment — RADIUS-only
This branch is prepared exclusively from the files in this repository. The real Worker name is mikroshamel-admin. No other project is imported.

Cloudflare Workers Builds:
- Production branch: radius-production
- Root directory: /
- Build command: node scripts/check-build.mjs
- Deploy command: npx --yes wrangler@4.173.1 deploy --keep-vars
- Use Node.js 22.19 or newer.

IMPORTANT: The repository only includes RADIUS pages. Deploying it replaces existing Worker code and assets; /network and any other unrepresented paths will not be preserved. Verify existing production routes and bindings before changing the production branch or enabling builds. Keep the current Cloudflare version available for rollback. To inspect the candidate without promoting it, use wrangler versions upload rather than deploy. No service keys are required in the repository. The database release gate is unchanged.

The service worker clears old panel shell caches and uses the network; offline mode is not provided. The manifest references only existing icons. Do not put credentials in this repository.