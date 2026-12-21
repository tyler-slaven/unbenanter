# Unbenannter development interface

There is no build step or runtime dependency. Open `index.html` directly in a browser for the offline demo. When served over HTTP(S), the app defaults to the connected, read-only development database. Use `?mode=database` to explicitly connect or `?mode=demo` to explicitly simulate. All league records are fictional.

In connected mode, a single public RPC returns the persistent player directory, contract rights, per-year cap obligations, server-computed team budgets, season dates and sanitized activity. The frontend uses only a project URL and publishable key. Manager and commissioner changes are unavailable until Discord or verified email authentication and membership authorization have been tested. Errors are shown explicitly; the interface never silently falls back to fixture records.

Offline mode still supports simulated cuts, search, seasons and demo CSV export; refresh or Reset demo restores the original fixture. No actual Sleeper data is accessed. The development preview is not the production MVP.

Run `node prototype/smoke.test.cjs` from the repository root to exercise the request shape, rendering, guarded routes, connection failures and offline cut. An optional path to a JSON snapshot from the development RPC tests the real database payload without making network requests. HTTP/CORS and actual Discord login require a hosted browser test.
