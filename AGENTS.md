# AGENTS.md — Budgeter Project Context & Learnings

Guidance for AI coding agents working in `the Budgeter repository`.

## 1. Architecture & Privacy Boundaries
- **Stack**: Client-side TypeScript + React 18 + Vite 5 + Tailwind CSS + Apache ECharts + TanStack Table/Virtual + PapaParse.
- **Dev-only server middleware (`vite.config.ts`)**: Serves `data/transactions.csv` via `/api/local-csv`, proxies Gemini category suggestions via `/api/gemini-suggest`, and bridges to Windows `adb.exe` via `/api/adb/*`. Keep Node-only imports (`node:child_process`, `scripts/lib/snoopAdb.mjs`) strictly inside `vite.config.ts` and `scripts/` — never import them from `src/` so `vite build` remains browser-clean.
- **Sensitive files (never commit)**:
  - `data/transactions.csv` (`*.csv`, `*.CSV` in `.gitignore`)
  - `.env.local` (`*.local` in `.gitignore`, holds `GEMINI_API_KEY`)
- **`.gitignore` gotcha**: Anchor Python `lib/` / `lib64/` rules to `/lib/` and `/lib64/` so subdirectories like `scripts/lib/` are tracked cleanly.

## 2. WSL2 + Windows Environment Quirks
- **Vite HMR on `/mnt/c/...`**: Windows 9P mounts do not emit Linux inotify events reliably. `vite.config.ts` enables `server.watch: { usePolling: true, interval: 500 }`. Note: edits to `scripts/lib/snoopAdb.mjs` (imported by `vite.config.ts`) require restarting `npm run dev`.
- **Port 5173 conflict**: Another local app may occupy `5173`, causing Vite to bind to `5174` (`http://127.0.0.1:5174/`). Check the `npm run dev` log before opening or verifying a URL.
- **Git remote & sandbox**: `origin` uses SSH (`git@github.com:ollie299792458/budgeter.git`) via `core.sshcommand=ssh.exe`. `git commit` and `git push` require unsandboxed execution (`BypassSandbox: true`) on this mount/network setup.

## 3. Transaction Data & Domain Nuances (Snoop + Monzo)
- **CSV Schema (`data/transactions.csv`)**: `Date`, `Merchant Name`, `Description`, `Amount` (negative = spend, positive = income/refund), `Category` (15 Snoop categories), `Notes`, `Account Provider`, `Account Name`, `Status`, `Sub Type`.
- **Blank merchants**: `Merchant Name` can be empty; `src/data/parser.ts` falls back to normalized `Description`.
- **`Internal Transfers` & `Pending`**: ~24% of rows are `Internal Transfers`; exclude transfers and `Pending` rows by default when computing spend/income KPIs.
- **Monzo Pots (`src/data/pots.ts`)**:
  - Pre-March 2026 pot transfers use raw IDs (e.g. `pot_0000000000000000000001` = legacy Bills pot); March 2026+ uses named pots (`Bills`, `Savings`, `Emergency Fund`, `Rainy Day`, etc.).
  - Snoop sometimes mislabels pot withdrawals as `Income` or `Finances`. `filterTransactions()` shields `tx.isMonzoPot` whenever `excludeTransfers` is enabled so pot shuffling never inflates income/savings rate, and `CategoryFixerPanel` flags them as `100%` `Internal Transfers` fixes.
- **Granular time ranges (`src/data/analytics.ts`)**: Supports `1W`, `2W`, `1M`, `MTD`, `3M`, `6M`, `12M`, `All`, specific years, and custom ranges; Cashflow Pulse auto-switches between Day (`<=45d`, including `£0` no-spend days), Week (`<=190d`), and Month buckets.

## 4. Gemini API Conventions
- **Current SDK**: `@google/genai` (`GoogleGenAI`) with `ai.interactions.create(...)` and JSON Schema `response_format` (`type: 'text'`, `mime_type: 'application/json'`). Never use deprecated `@google/generative-ai` or `gemini-2.5-*`/`2.0-*`/`1.5-*` models.
- **Models & Privacy**: `CategoryFixerPanel` offers `gemini-4-hydrogen` (balanced) and `gemini-3.5-flash-lite` (fastest), always passing `store: false` so transaction payloads are not retained server-side.
- **Two-tier inference**: Run deterministic local history matching (`buildHistoricalSuggestions`) first before sending remaining `General` rows to Gemini.

## 5. Snoop Android Emulator Automation (`scripts/lib/snoopAdb.mjs`)
- **Emulator setup**: Snoop works in a Windows Android Studio **Medium Phone (API 35 with Google Play)** emulator with WHPX enabled. Bridge WSL directly to Windows' `adb.exe` (`/mnt/c/Users/<username>/AppData/Local/Android/Sdk/platform-tools/adb.exe`) on `emulator-5554`.
- **TypeScript `.mjs` declarations**: TypeScript with `moduleResolution: "bundler"` expects `.d.mts` (`scripts/lib/snoopAdb.d.mts`), not `.d.ts`, for `.mjs` imports.
- **XML entities**: Android `uiautomator` serializes `&` as `&amp;` (affecting `Home & Family` and `Health & Beauty`). Always unescape XML entities before matching labels.
- **Snoop "All Transactions" UI navigation**:
  - Month carousel (`Sep | Oct | Nov`) sits in the upper ~16%–38% band with the active pill centered near `50%` X.
  - **Step months by tapping the adjacent pill** (`activeIdx - 1` left for older months, `activeIdx + 1` right for newer months) in a batched `tapRepeat` shell call rather than horizontal swiping, then verify with one UI dump.
  - **Scroll & disambiguate rows**: Scroll vertically and pair `merchant` + `£` amount (plus `accountName` when present) on the same horizontal band (`|dy| <= 130px`) so duplicate merchants (e.g. `ASDA £26.04` vs `ASDA £2.20`) aren't confused.
  - **ADB performance**: Combine `uiautomator dump` + `cat` into a single `adb exec-out sh -c` invocation (`dumpUiXml`) to halve WSL→Windows process spawn latency.

## 6. Verification Commands
```bash
npm test            # Vitest unit suite (analytics, fixer, pots, snoopSync)
npx tsc --noEmit    # TypeScript type check
npm run build       # Production tsc + Vite bundle check
npm run dev         # Local dev server with CSV, Gemini, and ADB middlewares
```
