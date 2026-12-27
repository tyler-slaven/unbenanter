# Unbenannter

A contract and auction-budget manager for a 12-team dynasty fantasy football league.

## Production status

The [clean production URL](https://tyler-slaven.github.io/unbenanter/) uses its own free Supabase project, with real league records loaded privately and a commissioner-controlled launch gate (no demo records). Setup, authorization and cutover details: [production runbook](supabase/production/README.md). 2026 remains active; 2027 projections and future-rights cuts do not wait for season archive.

## Development status

The approved interface prototype is in [`prototype/`](prototype/). Open `prototype/index.html` in a browser; no installation or build is required. All prototype records are fictional; offline demo changes are temporary simulations.

The hosted development database has a tested [contract-cut proof of concept and public read endpoint](supabase/spikes/). The interface defaults to persistent fictional database records when served over HTTP(S); use `?mode=demo` for the original standalone simulation. No real league records or accounts have been imported. Discord OAuth and verified email links use a pinned Supabase SDK; franchise claims, commissioner approval and authenticated cuts are connected. Discord sign-in, franchise approval and real fictional cuts have passed hosted acceptance testing. Commissioner trade entry and audited reversal of erroneous cuts or trades are implemented and tested against the development ledger. Both production sign-in methods passed commissioner acceptance. No real data or Sleeper writes are permitted.

## Architecture

- GitHub Pages: static frontend, with no always-running application server.
- Supabase: PostgreSQL ledger, authentication, row-level security and atomic database commands. Managers may sign in with Discord (including phone-only Discord accounts) or verified email and request a franchise; the commissioner approves the account-to-franchise mapping. Email delivery must be configured before inviting managers.
- Sleeper: read-only data source, reconciled by the commissioner; the contract ledger is authoritative for future contractual rights and auction accounting.
- Keep contract rights separate from season-specific cap obligations. A locked charge never moves or changes through an ordinary cut or trade.
- Store money as integer cents. Before the auction, every team must have at least $1 per vacant roster slot.
- The retained roster and auction budget lock fourteen days before the auction. Later cuts affect future seasons only. Dead cap is 50% of salary in the first affected contract year and 25% in the second, never beyond the guaranteed term.
- Guaranteed terms are one to three years; a three-year rookie deal may have a fourth-year option. Unassigned terms default to one year. Trades transfer remaining rights, options and future obligations; commissioner corrections are audited.
- Maintain versioned SQL migrations and private, restorable backups.

## Compatibility

- Responsive desktop, tablet and phone layouts; primary actions are touch-friendly and wide tables scroll inside their own containers.
- Release testing covers current Chrome, Edge, Firefox and Safari, plus iOS Safari and Android Chrome. Keyboard navigation and no page-wide overflow at narrow viewports are acceptance criteria.
- Keep ordinary HTML, CSS and JavaScript with no additional frontend dependency unless justified.

## Implementation sequence

1. Validate a one-command contract-cut workflow with synthetic data, authentication, authorization, atomic accounting and audit history.
2. Implement remaining approved workflows and regression tests.
3. Reconcile and import real league records into a private database.
4. Deploy the authenticated application and verify access controls.

Do not commit actual league records, identity mappings, database credentials, private workbook links or backups. Public frontend configuration is not a substitute for server-side authorization.

### Season controls

The commissioner configures an Eastern auction date. The roster/auction budget and pool lock at 11:59 PM Eastern 14 calendar days before the auction, even if a franchise is short of the $1-per-vacancy minimum. Trades are frozen until auction finalization; late cuts only affect uncommitted future years. The database applies the cutoff on reads and materializes it on the next valid mutation or commissioner confirmation. Closing a finalized active season archives the contract ledger and opens the next offseason, without requiring an auction date yet. Auction import/finalization is implemented below; historical Sleeper standings are not implemented. Development-only fixtures; do not close the real season here.

### Auction import

Commissioner-only Sleeper-first import of a completed NFL auction for the working season. The fallback accepts a tab-separated spreadsheet paste/file or raw Sleeper pick JSON. Map Sleeper roster IDs explicitly to stable franchises and review winning bids, keeper flags and rookie classifications. Preview lists every team's budget, vacancies, awards and remaining cap; duplicate picks, missing/unknown catalog IDs, retained-player discrepancies, unavailable players, budget shortfalls and unfilled/overfilled slots block finalization. Before the auction date the preview is rehearsal-only. Confirmation uses a server-side revision, immutable roster lock, idempotent request and atomic transaction; commits new current-season salaries (not keeper salary), marks terms pending when the assignment window is open, and opens the active season. The pre-lock real player catalog/bootstrap imports are still pending. No actual league data or Sleeper rosters are modified by development tests.

### Post-auction contract assignments

Approved franchise owners can save and revise one-, two-, or three-year terms on new auction awards from My team until the assignment deadline (7 days after the auction, 11:59 PM Eastern). Three-year rookies receive a conditional fourth-year option; all unelected terms default to one year automatically. No scheduled job is needed. The database validates ownership, deadline, revision and all selections atomically; only future uncommitted salary obligations change, with superseded obligations preserved as zero-value rows. Recording a cut or trade of future contract rights locks that award’s selected term; Sleeper roster moves are untouched. The commissioner sees election progress by team. The actual development ledger remains in the fictional offseason.

Try the [fictional term-assignment rehearsal](https://tyler-slaven.github.io/unbenanter/prototype/?mode=demo&terms=1#my-team). Save and revise assignments; refreshing resets the rehearsal, with no database writes.
