# Contract-cut development spike

This is a deliberately small, disposable database proof of concept, not a production migration or a complete league application. It was applied to the separate free-tier development project and tested on PostgreSQL 17 on December 21, 2026. The hosted migration is `20261221225841_contract_cut_development_spike`.

- `contract-cut.sql`: nine minimal private relational tables, two authenticated public RPC wrappers, preview, confirmation, lazy roster lock and audit logic.
- `contract-cut.test.sql`: integration assertions using fictional contracts and simulated authenticated/anonymous database roles. The script opens a transaction and rolls back all fixtures, including test-only auth users. Run only in the empty development database as the database owner.

The tests passed before committing these files. They cover pre-lock 50%/25% dead cap, post-lock preservation of salary and retained roster, exact cents, minimum remaining auction money, option-only release, cross-team and unassigned-account denial, direct ledger-write denial, revoked membership, stale previews, transaction rollback, audit history and matching/mismatched idempotency requests.

Security advisors returned only intentional informational notices for the private tables' deny-by-default RLS (no direct table policies). Performance advisors identified unindexed foreign keys; revisit those when implementing the final schema and actual query patterns. There are no public table grants or exposed security-definer RPCs. The private privileged helpers explicitly verify the current authenticated manager and use a fixed search path.

The database role tests do **not** prove Discord sign-in, HTTP JWT verification, frontend integration, true concurrency, backups, or production migration. The spike assumes whole-dollar winning bids, an established manager mapping, assigned terms and a valid synthetic season configuration. It does not implement term selection, trades, commissioner overrides, full auction inventory, rollover, or real imports. Review these limitations before converting the validated design into production migrations.
