# Production setup and release

- Production: https://tyler-slaven.github.io/unbenanter/ (Supabase project `vsjundbwlwzibezvgtdh`).
- Development: https://tyler-slaven.github.io/unbenanter/prototype/ (Supabase project `raserfohfszawcrdbthg`).
- The root HTML is generated from the shared prototype shell by `node scripts/build-production.cjs`. CI checks it is current. Production loads only the production publishable config; it never loads demo fixtures and ignores development mode parameters. It requires a verified session before requesting records.
- The production database is free and intentionally empty of teams, players, contracts and manager assignments until the reviewed season transition. Do not apply test fixtures or copy development auth identities.

## Provisioning record (2026-12-23)

The base contract-cut schema and read-snapshot, franchise-claims, commissioner-actions, season-controls, auction-import and contract-terms migrations were applied, with browser-role EXECUTE grants stripped/revoked during provisioning. Do not apply the dev-only offseason-review migration there. The final `prelaunch.sql` was applied to production; it revokes public and browser-role execution from all raw ledger functions and spike RPCs, then grants only the account-state and authenticated snapshot wrappers. No direct browser writes are enabled. RLS remains enabled. Test the gate using `supabase/spikes/qa.test.sh` **only against the isolated CI PostgreSQL database**.

## Authentication configuration

Add the production Discord redirect to the existing Discord application without removing the development redirect: `https://vsjundbwlwzibezvgtdh.supabase.co/auth/v1/callback`. Enable Discord in the production project's Auth settings with the existing client ID and secret. Set production site URL and redirect allowlist to the clean root URL; do not allow localhost or wildcards. Allow signups, require verified accounts, and configure/test transactional SMTP before offering passwordless email to league members. The Supabase default SMTP is not suitable for external users. Auth secrets belong in the dashboard, never the repo.

## Release gates

1. Keep `data_ready=false, launch_open=false` during 2026. The root is sign-in/prelaunch only. Confirm the commissioned account by comparing its verified Discord identity to the previously verified dev account; explicitly bootstrap its user ID in the production commissioner table. Never grant the first signup automatically.
2. After the season actually ends, refresh the authoritative private workbook and Sleeper draft/transaction/catalog records. Stage the real franchises, all historical auction salary charges at the original payer, current multiyear rights and dead cap, and the archived 2026 season. One-year 2026 contracts and waiver rentals expire; neither creates 2027 retention rights. Preserve trades, roster lock calendar rules and original guaranteed ends. Do not commit operational data, backups, service role keys, or identity mappings to the public repo.
3. Reconcile all 12 teams, caps, open slots, available pool and historical charges against the source. Produce a private restorable database export. With a verified commissioner assigned, set only `data_ready=true` to allow a read-only commissioner preview; managers still cannot read the ledger.
4. Before opening, implement and test launch-gated write/claim endpoints (each must enforce the launch gate server-side, as well as the existing verified-account, membership, commissioner, revision, and season checks). No write grant or launch toggle alone is sufficient. Verify email/Discord, claim approval, owner-only cuts, cross-team access, corrections and rollback using CI fixtures and authorized commissioner review. Disable sample rehearsal and other dev-only affordances in production.
5. Only after validation and commissioner go-ahead, grant the intended launch-gated RPCs and open `launch_open` atomically. Confirm unassigned users see franchise selection, pending users cannot read league records, and approved members see My Team and the auction pool. Monitor first sign-ins and keep a private backup outside GitHub. To suspend, close the launch gate and disable writes; verify anonymous/private access again.

Free Supabase projects may pause with inactivity; monitor availability and restore if needed. No paid AWS or other hosting is required at this stage.
