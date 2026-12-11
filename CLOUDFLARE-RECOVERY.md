# Cloudflare recovery and preflight

This repository contains the RADIUS frontend only. The current Worker production code, complete assets, routes and bindings must be restored before production deployment.

## Build check only

With Node.js 22.19.0 or later, run:

```sh
npx --yes wrangler@4.173.1 deploy --config wrangler.preflight.jsonc --dry-run --outdir .preflight-output
```

The configuration is explicitly separate from production. Do not deploy it without `--dry-run` or rename it to the production configuration.

## Restore production

1. Disable automatic builds on the existing Worker.
2. In an empty directory, use `npx wrangler init --from-dash mikroshamel-admin` after authenticating locally. Verify which code and bindings were recovered; static assets and original framework source may require a separate backup. Never commit API tokens, secrets or .env files.
3. Compare the original assets and code with the current frontend. Merge only the intended changes under public/radius, preserving other paths, bindings and the service worker.
4. Validate the actual recovered production project with `wrangler deploy --dry-run`. Review runtime settings and deploy as a version for testing before promoting to production.
5. Re-enable automatic builds only after the production configuration and complete assets have been verified.

The database release gate remains closed. This preflight does not enable general network sharing.
