# Unbenannter

A contract and auction-budget manager for a 12-team dynasty fantasy football league.

## Development status

The approved interface prototype is in [`prototype/`](prototype/). Open `prototype/index.html` in a browser; no installation or build is required. All prototype records are fictional; offline demo changes are temporary simulations.

The hosted development database has a tested [contract-cut proof of concept and public read endpoint](supabase/spikes/). The interface defaults to persistent fictional database records when served over HTTP(S); use `?mode=demo` for the original standalone simulation. No real league records or accounts have been imported. Discord OAuth and verified email links use a pinned Supabase SDK; franchise claims, commissioner approval and authenticated cuts are connected. Discord sign-in, franchise approval and real fictional cuts have passed hosted acceptance testing. Commissioner trade entry and audited reversal of erroneous cuts or trades are implemented and tested against the development ledger. Email delivery acceptance testing remains outstanding. No real data or Sleeper writes are permitted.

## Architecture

- GitHub Pages: static frontend, with no always-running application server.
- Supabase: PostgreSQL ledger, authentication, row-level security and atomic database commands. Managers may sign in with Discord or verified email and request a franchise; the commissioner approves the account-to-franchise mapping. Email delivery must be configured before inviting managers.
- Sleeper: read-only data source, reconciled by the commissioner; the contract ledger is authoritative for future contractual rights and auction accounting.
- Keep contract rights separate from season-specific cap obligations. A locked charge never moves or changes through an ordinary cut or trade.
- Store money as integer cents. Before the auction, every team must have at least $1 per vacant roster slot.
- The retained roster and auction budget lock seven days before the auction. Later cuts affect future seasons only. Dead cap is 50% of salary in the first affected contract year and 25% in the second, never beyond the guaranteed term.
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
