# Unbenannter development interface

There is no build step; the sole external runtime dependency is the pinned official Supabase JS SDK (2.120.1) with a SHA-256 integrity check. Open `index.html` directly in a browser for the offline demo. When served over HTTP(S), the app defaults to the connected fictional development database. Use `?mode=database` to explicitly connect or `?mode=demo` to explicitly simulate. All league records are fictional.

In connected mode, a single public RPC returns the persistent player directory, contract rights, per-year cap obligations, server-computed team budgets, season dates and sanitized activity. The frontend uses only a project URL and publishable key. Signed-out viewers are read-only. Signed-in users request a franchise; an explicitly bootstrapped commissioner approves or declines. Approved managers may preview and confirm cuts in their own fictional roster. Email delivery needs configuration. Never promote the first signup automatically. Errors are shown explicitly; the interface never silently falls back to fixture records.

The auction UI shows available budget, open roster spots, and readiness (including true shortfalls), not a separate discretionary-budget metric. The server still computes readiness against the $1-per-vacancy minimum.

Commissioners can preview and record one-way or two-way trades of future contract rights and preview an audited reversal of a recorded cut or trade. A correction requires a reason and cannot rewrite committed charges or a subsequently changed contract. Only the commissioner can access the commands and source-event list. No Sleeper writes. Rookie option exercise itself is deferred, but available options follow a trade.

Offline mode still supports simulated cuts, search, seasons and demo CSV export; refresh or Reset demo restores the original fixture. No actual Sleeper data is accessed. The development preview is not the production MVP.

Run `node prototype/smoke.test.cjs` from the repository root to exercise the request shape, rendering, guarded routes, connection failures and offline cut. An optional path to a JSON snapshot from the development RPC tests the real database payload without making network requests. HTTP/CORS and actual Discord login require a hosted browser test.

## Acceptance test

Open the hosted **My team** route, sign in with Discord, and request a fictional franchise. Verify a new account is pending and has no cut access. The database owner must independently identify the actual commissioner account before inserting its UID into the private commissioner table. After approval, preview a cut, confirm it, refresh, and verify the persistent ledger. Keep all identities out of GitHub.

### Season controls

The commissioner configures an Eastern auction date. The roster/auction budget and pool lock at 11:59 PM Eastern 14 calendar days before the auction, even if a franchise is short of the $1-per-vacancy minimum. Trades are frozen until auction finalization; late cuts only affect uncommitted future years. The database applies the cutoff on reads and materializes it on the next valid mutation or commissioner confirmation. Closing a finalized active season archives the contract ledger and opens the next offseason, without requiring an auction date yet. Auction import/finalization is implemented below; historical Sleeper standings are not implemented. Development-only fixtures; do not close the real season here.

### Auction import

Commissioner-only Sleeper-first import of a completed NFL auction for the working season. The fallback accepts a tab-separated spreadsheet paste/file or raw Sleeper pick JSON. Map Sleeper roster IDs explicitly to stable franchises and review winning bids, keeper flags and rookie classifications. Preview lists every team's budget, vacancies, awards and remaining cap; duplicate picks, missing/unknown catalog IDs, retained-player discrepancies, unavailable players, budget shortfalls and unfilled/overfilled slots block finalization. Before the auction date the preview is rehearsal-only. Confirmation uses a server-side revision, immutable roster lock, idempotent request and atomic transaction; commits new current-season salaries (not keeper salary), marks terms pending when the assignment window is open, and opens the active season. The pre-lock real player catalog/bootstrap imports are still pending. No actual league data or Sleeper rosters are modified by development tests.

### Post-auction contract assignments

Approved franchise owners can save and revise one-, two-, or three-year terms on new auction awards from My team until the assignment deadline (7 days after the auction, 11:59 PM Eastern). Three-year rookies receive a conditional fourth-year option; all unelected terms default to one year automatically. No scheduled job is needed. The database validates ownership, deadline, revision and all selections atomically; only future uncommitted salary obligations change, with superseded obligations preserved as zero-value rows. Recording a cut or trade of future contract rights locks that award’s selected term; Sleeper roster moves are untouched. The commissioner sees election progress by team. The actual development ledger remains in the fictional offseason.

Try the [fictional term-assignment rehearsal](https://tyler-slaven.github.io/unbenanter/prototype/?mode=demo&terms=1#my-team). Save and revise assignments; refreshing resets the rehearsal, with no database writes.

### Manager-facing offseason review

`?mode=review#overview` is a commissioner-only, read-only review of the real projected 2027 contracts and auction pool. It uses the existing verified commissioner session and `spike_offseason_review`; the normal development RPC remains fictional. Sign in on My team first if needed. No roster edits, imports, claims, or contract actions are possible in this review. It is a dated snapshot, not a live roster sync. It does not close the still-active 2026 season.

`node scripts/prepare-offseason.cjs` validates the locally stored commissioner/Sleeper inputs, replays completed contract-rights trades/releases, and generates a private preview and reconciliation report under the ignored `private/` directory. Expired one-year deals and in-season waiver rentals have no future contract, cap charge or franchise association; historical auction prices are market context, not salaries for the coming draft. Continuing and previously released multiyear contracts account for all 2027 salary/dead cap. The temporary review is not a second writable ledger; retire it after migration to the authorized real ledger.

### Manager experience

The connected site defaults to My Team (approved franchise or guided onboarding); explicit league and auction links still work. The sign-in flow displays email delivery, error, franchise confirmation and pending approval states. The development ledger is still fictional; email delivery and actual first-time account approval must be acceptance-tested before league invitations. Commissioner navigation is hidden for other accounts, in addition to the existing server authorization checks.

Auction Pool defaults to Available and has a fallback across availability categories for specific searches, 25 results per page, a compact budget summary and explicit historical bid context. My Team emphasizes budget and vacancies, retained salary, dead cap and remaining guaranteed terms. Both tables adapt to single-width player rows on phones. Mobile navigation exposes the primary destinations and a More menu. The read-only review uses the same layout and cannot invoke any contract writes. There are no new runtime dependencies or backend changes.

The UI smoke suite also covers signed-out/default routing, provider error display, email send/retry states (mocked), claim confirmation and rejection, role-specific navigation, cross-status searches, cut cancellation, result display and stale-preview recovery. It does not replace real-device, OAuth or email-delivery testing.


### FantasyPros auction value benchmark

Historical production is separate from auction values. The authorized production snapshot exposes optional `seasonStats`, keyed by actual NFL season: provider, season, HALF scoring, as-of date, season-complete flag, and exact Sleeper-ID pairs of [games, half-PPR points]. PPG is computed from the unrounded points; the displayed benchmark is not custom league scoring. Unknown records remain blank. The 2026 snapshot is season-to-date as of December 27; replace it with a verified final-season snapshot after Week 18. Owner-only imports live in the private schema; raw provider data remains in `private/`, not GitHub. No additional services or runtime packages are required.

The Pool supports an optional `auctionValues` map on the snapshot, keyed by season. The benchmark must be genuine FantasyPros 12-team half-PPR ($200 budget) salary-cap values for that exact draft year. The Pool shows the source and as-of date, defaults to descending projected value when data exists, preserves historical winning bids, and distinguishes an explicit $0 from an unrated player. Baseline values are not keeper/inflation adjusted and do not affect contract accounting. Without valid data, a pending notice replaces the projected-value column.

For commissioner review, place a verified export in the ignored file `private/fantasypros-auction-values-2027.json` with `source: "FantasyPros"`, `season: 2027`, `scoring: "HALF"`, `budgetCents: 20000`, `teamCount: 12`, `asOf: "YYYY-MM-DD"`, and `valuesCents` (object keyed by exact Sleeper player IDs, integer cents). `scripts/prepare-offseason.cjs` validates metadata and player IDs before including it in the private snapshot. Resolve unmatched IDs rather than guessing; keep provider data out of the public repository. The eventual production snapshot can expose the same optional field to authorized league members. This does not scrape FantasyPros or provide an automatic provider API integration; refresh and staging remain commissioner-controlled. No 2027 values were available when checked on 2026-12-23. Source: https://www.fantasypros.com/nfl/auction-values/calculator.php.

### Player-first UI (December 27)

Auction search and position, availability, and sort controls stay visible while scrolling. Search identifies matches beyond the active filters and permits an explicit expansion. Results load in 50-player batches rather than numbered pages. Historical bids remain labeled as such; the projected-value column appears only with a valid season benchmark. The default contract roster sorts by position, showing annual salary and the final guaranteed season, with the per-season obligation breakdown and available cap totals in an expandable Cap forecast. Cut previews, conditional rights, and dead-cap detail remain available. On phone and tablet widths the existing primary navigation sits at the bottom; no new runtime dependencies or ledger changes. Browser tests cover 1280, 390, and 320px widths, sticky controls, result expansion, position sorting, forecast disclosure, and cut cancellation.

### Player age

Player identity includes age on September 1 of the selected season, from Sleeper's exact birth date matched by player ID. Unknown, invalid, and team-defense ages are omitted, never inferred from a stale current-age field. Both player lists support youngest-first sorting, with unknown ages last. Birth dates are optional catalog metadata, not part of contract accounting. Historical and locked inventory can reuse the current catalog's immutable birth date.
