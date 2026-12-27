# Production setup and release

- Production: https://tyler-slaven.github.io/unbenanter/ (Supabase project `vsjundbwlwzibezvgtdh`).
- Development: https://tyler-slaven.github.io/unbenanter/prototype/ (Supabase project `raserfohfszawcrdbthg`).
- The root HTML is generated from the shared prototype shell by `node scripts/build-production.cjs`. CI checks it is current. Production loads only the production publishable config; it never loads demo fixtures and ignores development mode parameters. It requires a verified session before requesting records.
- The production database is free and intentionally empty of teams, players, contracts and manager assignments until the reviewed one-time ledger import. Do not apply test fixtures or copy development auth identities.

## Provisioning record (2026-12-23)

The base contract-cut schema and read-snapshot, franchise-claims, commissioner-actions, season-controls, auction-import and contract-terms migrations were applied, with browser-role EXECUTE grants stripped/revoked during provisioning. Do not apply the dev-only offseason-review migration there. The final `prelaunch.sql` was applied to production; it revokes public and browser-role execution from all raw ledger functions and spike RPCs, then grants only the account-state and authenticated snapshot wrappers. No direct browser writes are enabled. RLS remains enabled. Test the gate using `supabase/spikes/qa.test.sh` **only against the isolated CI PostgreSQL database**.

## Authentication configuration

Add the production Discord redirect to the existing Discord application without removing the development redirect: `https://vsjundbwlwzibezvgtdh.supabase.co/auth/v1/callback`. Enable Discord in the production project's Auth settings with the existing client ID and secret. Set production site URL and redirect allowlist to the clean root URL; do not allow localhost or wildcards. Allow signups and require verified accounts. Preserve Discord sign-in.

### Discord accounts without email

Apply `supabase/spikes/discord-without-email.sql` before enabling Discord’s **Allow users without an email** provider setting. The backend now accepts either a verified email or a Supabase-managed Discord identity with a nonempty provider account ID, and rejects anonymous accounts. It does not trust editable user metadata. The claim queue displays the Discord name and stable ID, and an email only when confirmed. Commissioner approval remains mandatory; the provider login alone does not validate league Discord server membership. Keep email confirmation and OTP enabled for email sign-in. A manager who created a separate email account must not claim the same franchise from a second Discord account; reconcile the duplicate identities before moving membership.


### Passwordless email verification (2026-12-25)

Use a dedicated free league Gmail account, not the commissioner's personal mailbox. The Supabase default mail service only supports authorized project team recipients. Enable email sign-in only after each environment's delivery settings are configured (`emailEnabled` in `prototype/auth.js` for development and `production-config.js` for production). Verify live delivery and redemption before opening the league. On 2026-12-25, development delivered a code and authenticated a verified email account; production SMTP, provider and templates were confirmed configured by the commissioner and the client flag was enabled for prelaunch delivery testing. The commissioner subsequently confirmed that production Discord and six-digit email sign-in worked. Do not expose an unconfigured email flow.

1. Enable two-step verification on the league Gmail account and create a separate Gmail app password for each Supabase environment. Store the app password only in that project's SMTP configuration; never paste it into chat, source files or GitHub.
2. In Auth > Email > SMTP Settings enable custom SMTP. Sender email and username: the full league Gmail address; sender name: Unbenannter; host: `smtp.gmail.com`; port: `587` (STARTTLS); password: the app password. Minimum interval: 60 seconds. Keep a conservative email sending limit (30/hour is sufficient for 12 managers).
3. Enable the Email provider and require email confirmation; keep user signups allowed. Set OTP length to six and expiration to 600 seconds.
4. Change **both** Confirm sign up and Magic Link/OTP email templates. Subject: `Unbenannter sign-in code`. Body:

   ```html
   <h2>Sign in to Unbenannter</h2>
   <p>Your verification code is:</p>
   <p style="font-size: 28px; font-weight: bold; letter-spacing: 4px">{{ .Token }}</p>
   <p>Enter this code on the league website. If you didn't request it, ignore this email.</p>
   ```

5. Configure development first, enable its client flag, and test a new recipient outside the Supabase organization, then returning sign-in, invalid/expired codes, resend, reload, and a separate browser profile. Confirm that a verified account still needs commissioner-approved franchise access. If someone signs in with different addresses or creates a duplicate account, reconcile the identity before approving any franchise request.
6. After development passes, repeat SMTP and provider/template configuration in production and enable its client flag. Verify new and returning email sign-in and persistence behind the closed prelaunch access gate. Do not open the league release gate for an authentication test. Discord must continue to work. Supabase manages persistent and automatically refreshed sessions; signing out, clearing browser storage, private browsing or session revocation can require verification again.

## Release gates

1. Keep `data_ready=false, launch_open=false` until initial import and verification. The root is sign-in/prelaunch only. Confirm the commissioned account by comparing its verified Discord identity to the previously verified dev account; explicitly bootstrap its user ID in the production commissioner table. Never grant the first signup automatically.
2. Before initial launch, refresh the authoritative private workbook and Sleeper draft/transaction/catalog records. Stage the real franchises, all historical auction salary charges at the original payer, current multiyear rights and dead cap, and the active 2026 season. One-year 2026 contracts and waiver rentals have no 2027 retention rights. The auction salaries were already spent; no expiry jobs or new 2026 charges are needed. Preserve trades, roster lock calendar rules and original guaranteed ends. Do not commit operational data, backups, service role keys, or identity mappings to the public repo.
3. Reconcile all 12 teams, caps, open slots, available pool and historical charges against the source. Produce a private restorable database export. With a verified commissioner assigned, set only `data_ready=true` to allow a read-only commissioner preview; managers still cannot read the ledger.
4. `launch-permissions.sql` installs launch-gated write/claim endpoints, with no browser execution grants. All 13 commands have an account check and a gate lock before entering the existing validated ledger transaction. The original transaction tests run again through these production wrappers in isolated CI. Verify Discord, claim approval, owner-only cuts, cross-team access, corrections and rollback using CI fixtures and authorized commissioner review. Disable sample rehearsal and other dev-only affordances in production.
5. Only after validation and commissioner go-ahead, grant the intended launch-gated RPCs and open `launch_open` atomically. Confirm unassigned users see franchise selection, pending users cannot read league records, and approved members see My Team and the auction pool. Monitor first sign-ins and keep a private backup outside GitHub. To suspend, close the launch gate and disable writes; verify anonymous/private access again.

Free Supabase projects may pause with inactivity; monitor availability and restore if needed. No paid AWS or other hosting is required at this stage.

## Rehearsal and actual import

1. Refresh the private authoritative workbook and Sleeper files. Run `node scripts/prepare-offseason.cjs <private-source-basename>` (no `.json` suffix). Resolve any discrepancy or new transaction before continuing. This creates `private/production-import-input.json` alongside the local preview and reconciliation report.
2. Run `node supabase/production/bootstrap.cjs --active` to generate `private/production-active-dry-run.sql` ending in **ROLLBACK**. The script checks all 228 original auction awards, 12 teams, original payers, transaction sequence, future rights, and separate salary and dead cap totals. `bootstrap.sql` is a template, not a migration. No DB is contacted by the generator; CI runs the generated SQL using fictional data and checks rollback. The owner may rehearse against empty production with both gates closed.
3. Run `node supabase/production/bootstrap.cjs --active --stage` after reconciling fresh evidence; it refuses unreconciled activity. Review the private generated staging SQL before executing once, on the empty production ledger, as the database owner. It inserts the active 2026 season, original auction charges, 2027+ obligations, catalog and transaction history, reconciles the database against the source, and sets only `data_ready=true`. The historical committed timestamp is the workbook evidence timestamp, not a claimed auction timestamp. Historical imported trades/cuts are preserved as baseline events, not reversible website requests. Roster lock and auction dates remain unset pending the actual draft schedule.
4. Verify the private commissioner preview and create a restorable backup. After separate launch approval, apply `launch-grants.sql` and open `launch_open` in one owner transaction. Do not open management access beforehand.


After launch, the website is authoritative for contract rights. Do **not** rerun the bootstrap or overwrite manager cuts with a workbook/Sleeper refresh. Record any subsequent contract-relevant Sleeper trades or releases through the commissioner controls. Closing the completed season is an archival operation only; it carries the existing future obligations into the next offseason without recalculating paid salaries or requiring a second import. Apply `supabase/spikes/active-season-cut-preview.sql` to display the next auction budget during a paid active season.

### Player birth dates

Apply `player-birthdates.sql` after `prelaunch.sql` (and before a fresh bootstrap, if provisioning from scratch). It adds nullable birth-date metadata to the private player catalog and includes it only in the existing gated snapshot. Existing permissions and financial records are unchanged. To backfill an already provisioned catalog, generate owner-only SQL with `node scripts/player-birthdates.cjs` using the saved Sleeper player catalog and reconciled private directory. Inspect source and matched ID counts before running; only existing exact IDs are updated. Do not rerun the season bootstrap on a live league. New reconciled imports include optional DOBs from Sleeper; team defense and missing dates stay blank.
