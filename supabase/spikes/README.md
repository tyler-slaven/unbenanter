# Contract-cut development spike

This is a deliberately small, disposable database proof of concept, not a production migration or a complete league application. It was applied to the separate free-tier development project and tested on PostgreSQL 17 on December 21, 2026. The hosted migration is `20261221225841_contract_cut_development_spike`.

- `contract-cut.sql`: nine minimal private relational tables, two authenticated public RPC wrappers, preview, confirmation, lazy roster lock and audit logic.
- `contract-cut.test.sql`: integration assertions using fictional contracts and simulated authenticated/anonymous database roles. The script opens a transaction and rolls back all fixtures, including test-only auth users. Run only in the empty development database as the database owner.

The tests passed before committing these files. They cover pre-lock 50%/25% dead cap, post-lock preservation of salary and retained roster, exact cents, minimum remaining auction money, option-only release, cross-team and unassigned-account denial, direct ledger-write denial, revoked membership, stale previews, transaction rollback, audit history and matching/mismatched idempotency requests.

Security advisors returned only intentional informational notices for the private tables' deny-by-default RLS (no direct table policies). Performance advisors identified unindexed foreign keys; revisit those when implementing the final schema and actual query patterns. There are no public table grants or exposed security-definer RPCs. The private privileged helpers explicitly verify the current authenticated manager and use a fixed search path.

The database role tests do **not** prove Discord sign-in, HTTP JWT verification, frontend integration, true concurrency, backups, or production migration. The spike assumes whole-dollar winning bids, an established manager mapping, assigned terms and a valid synthetic season configuration. It does not implement term selection, trades, commissioner overrides, full auction inventory, rollover, or real imports. Review these limitations before converting the validated design into production migrations.

## Persistent fictional read slice

`read-snapshot.sql` adds a narrowly scoped public read RPC (hosted migration `20261221230949_development_public_read_snapshot`). All nine private tables are still deny-by-default, and no membership or raw audit contents are returned. `seed-dev.cjs` produces the one-time SQL seed from the interface's existing fictional sample; it reconstructs valid prior-cut contracts and exact dead cap instead of importing arbitrary aggregate charges. The development project is now populated with 12 teams, 155 players, 139 contracts and 36 projected team-season summaries. The original cut tests require a fresh empty spike, not this populated development database.

Anonymous-role SQL verification confirmed that the snapshot returns the projected ledger and budgets but cannot directly read memberships, write obligations or confirm cuts. The UI smoke test passed against the actual RPC JSON shape. A real browser-to-Data-API request and Discord login are still separate validation steps.

## Commissioner contract actions

After `contract-cut.sql`, `read-snapshot.sql`, and `franchise-claims.sql`, apply `commissioner-actions.sql`. Run `commissioner-actions.test.sql` against the seeded development ledger; its synthetic accounts, trades, reversals, and lock are rolled back. Commissioner previews and confirmations use the same financial-write lock and revision checks as manager cuts. The correction workflow reverses an entire recorded action only while all affected rights and charges remain reversible; it cannot arbitrarily edit a salary, term, or historical charge. Correction reasons are stored in the private event payload; the public activity feed exposes sanitized player-level actions only.

### Season controls

The commissioner configures an Eastern auction date. The roster/auction budget and pool lock at 11:59 PM Eastern 14 calendar days before the auction, even if a franchise is short of the $1-per-vacancy minimum. Trades are frozen until auction finalization; late cuts only affect uncommitted future years. The database applies the cutoff on reads and materializes it on the next valid mutation or commissioner confirmation. Closing a finalized active season archives the contract ledger and opens the next offseason, without requiring an auction date yet. Auction import/finalization is implemented below; historical Sleeper standings are not implemented. Development-only fixtures; do not close the real season here.

### Auction import

Commissioner-only Sleeper-first import of a completed NFL auction for the working season. The fallback accepts a tab-separated spreadsheet paste/file or raw Sleeper pick JSON. Map Sleeper roster IDs explicitly to stable franchises and review winning bids, keeper flags and rookie classifications. Preview lists every team's budget, vacancies, awards and remaining cap; duplicate picks, missing/unknown catalog IDs, retained-player discrepancies, unavailable players, budget shortfalls and unfilled/overfilled slots block finalization. Before the auction date the preview is rehearsal-only. Confirmation uses a server-side revision, immutable roster lock, idempotent request and atomic transaction; commits new current-season salaries (not keeper salary), marks terms pending when the assignment window is open, and opens the active season. The pre-lock real player catalog/bootstrap imports are still pending. No actual league data or Sleeper rosters are modified by development tests.

### Post-auction contract assignments

Approved franchise owners can save and revise one-, two-, or three-year terms on new auction awards from My team until the assignment deadline (7 days after the auction, 11:59 PM Eastern). Three-year rookies receive a conditional fourth-year option; all unelected terms default to one year automatically. No scheduled job is needed. The database validates ownership, deadline, revision and all selections atomically; only future uncommitted salary obligations change, with superseded obligations preserved as zero-value rows. Recording a cut or trade of future contract rights locks that award’s selected term; Sleeper roster moves are untouched. The commissioner sees election progress by team. The actual development ledger remains in the fictional offseason.

Apply `contract-terms.sql` after `auction-import.sql`. In the hosted development project the migration was applied in five parts (helpers, save function, closeout, snapshot, RPC). To run the integration fixture, concatenate `auction-import.test.sql` up to (excluding) its final rollback, `contract-terms.test.sql`, and a final rollback. The combined test passed against Supabase: authorization, atomicity, retries, revised terms, rookie options, immutable auction charges, cut/trade locking, automatic defaults and rollover. No test records persisted. The private schema remains inaccessible except through explicitly authorized functions.
