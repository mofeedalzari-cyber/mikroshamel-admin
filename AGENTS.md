# MikroTik Shamel — FreeRADIUS Web Admin

This repository is part of the MikroTik Shamel ecosystem, not a standalone replacement for Android, FreeRADIUS, Supabase, or RouterOS.

- Repository: https://github.com/mofeedalzari-cyber/mikroshamel-admin
- Production branch: `radius-production` (default branch `main` is not the production source).
- Android package: `com.zarinet.netcontrol` (Android source is not included here).
- Web Admin: `public/radius/index.html` with supporting modules in `public/radius/`.
- Database: original MikroAdmin Supabase PostgreSQL project; use the configured environment. Never commit secrets.
- SQL scripts in `sql/` are historical/partial migrations, not a complete database schema or a carte blanche to reapply them.
- `tests/roaming-fixture.sql` and `tests/roaming-owner-integration.sql` are synthetic fixtures; never execute them on production. The historical happy-path roaming test assumes guest admission is enabled; it must not override the later local-isolation migration or current release gate.
- The full Cloudflare Worker, Android source, FreeRADIUS configuration, NAS provisioning and accounting agent are outside this repository. Verify those components separately.

## Required engineering rules

1. Inspect the current production branch, actual RPC signatures and permissions before modifying a shared contract.
2. Keep local RADIUS authentication independent of roaming eligibility and reservations. Never enable guest admission or alter release flags without approved isolated end-to-end tests.
3. Preserve voucher ownership, quota, session attribution, payment history and tenant isolation. Never change accounting or authentication logic on the live database merely to make the UI appear correct.
4. All server-side permission checks remain authoritative. Client visibility is not authorization.
5. Never expose service keys, customer credentials, RADIUS shared secrets, or private infrastructure configuration.
6. Verify RouterOS 6/7 and Android compatibility. Keep existing Hotspot access controls enabled if RADIUS is unavailable.
7. For browser changes, run `node scripts/check-build.mjs` and `node --test tests/web-core.test.mjs`. Run `python tests/web-regression.py` with Python Playwright and an installed Chromium (set CHROMIUM for a different path); all APIs must be mocked. Run browser desktop/mobile smoke tests and real staging integration separately.
8. Use demonstrably correct values in the UI. Unknown passwords, quota and time are not guesses or unlimited allowances. Preserve identifiers unchanged.
9. Do not deploy directly to production from a review branch. Read PRODUCTION-DEPLOY.md: an assets-only deployment could replace unrelated Worker routes. Confirm existing Worker routes and bindings and retain the previous version for rollback.
10. Report verified results separately from unresolved or inaccessible components. Do not report 100% readiness without evidence.
