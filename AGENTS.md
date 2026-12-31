# AGENTS.md — Budgeter Project Context & Learnings

Guidance for AI coding agents working in the Budgeter repository.

## 1. Architecture & Privacy Boundaries
- **Stack**: Client-side TypeScript + React 18 + Vite 5 + Tailwind CSS + Apache ECharts + TanStack Table/Virtual + PapaParse.
- **Dev-only server middleware (`vite.config.ts`)**: Serves `data/transactions.csv` via `/api/local-csv`, proxies Gemini category suggestions via `/api/gemini-suggest`, and bridges to Windows `adb.exe` via `/api/adb/*`. Keep Node-only imports (`node:child_process`, `scripts/lib/snoopAdb.mjs`) strictly inside `vite.config.ts` and `scripts/` — never import them from `src/` so `vite build` remains browser-clean.
- **Sensitive files (never commit)**:
  - `data/transactions.csv` (`*.csv`, `*.CSV` in `.gitignore`)
  - `.env.local` (`*.local` in `.gitignore`, holds `GEMINI_API_KEY`, optional `SNOOP_PIN`, and optional `VITE_MONZO_POT_NAMES`)
  - `snoop-sync-queue*.json` and `*.progress.json` (in `.gitignore`, exported Snoop queues contain real merchants and amounts)
- **Public-repo hygiene (never commit personal data)**:
  - Never hardcode personal Monzo pot names or real `pot_*` IDs in `src/` or tests; keep generic defaults in `src/data/pots.ts`, load personal pot names via `VITE_MONZO_POT_NAMES` in `.env.local`, and keep `DEFAULT_POT_ALIASES` empty in `src/App.tsx`.
  - Never copy real people's names, real merchants/locations, or live emulator/CSV transaction snippets into unit tests (`*.test.ts`) or docs — always use synthetic placeholders (e.g. `Jane Doe`, `Acme Services Ltd`, `pot_0000000000000000000001`).
  - Never hardcode local Windows usernames or `/mnt/c/Users/<real-user>/...` paths — rely on `detectWslWindowsPath()` in `scripts/lib/snoopAdb.mjs`, `DEFAULT_ADB_PATH = ''` in `src/App.tsx`, and `<username>` placeholders in UI/docs.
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
  - Pre-March 2026 pot transfers use raw IDs (e.g. `pot_0000000000000000000001` = legacy Bills pot); March 2026+ uses named pots (`Bills`, `Savings`, etc.; add personal pot names via `VITE_MONZO_POT_NAMES` in `.env.local`).
  - Snoop sometimes mislabels pot withdrawals as `Income` or `Finances`. `filterTransactions()` shields `tx.isMonzoPot` whenever `excludeTransfers` is enabled so pot shuffling never inflates income/savings rate, and `CategoryFixerPanel` flags them as `100%` `Internal Transfers` fixes.
- **Granular time ranges (`src/data/analytics.ts`)**: Supports `1W`, `2W`, `1M`, `MTD`, `3M`, `6M`, `12M`, `All`, specific years, and custom ranges; Cashflow Pulse auto-switches between Day (`<=45d`, including `£0` no-spend days), Week (`<=190d`), and Month buckets.

## 4. Gemini API Conventions
- **Current SDK**: `@google/genai` (`GoogleGenAI`) with `ai.interactions.create(...)` and JSON Schema `response_format` (`type: 'text'`, `mime_type: 'application/json'`). Never use deprecated `@google/generative-ai` or `gemini-2.5-*`/`2.0-*`/`1.5-*` models.
- **Models & Privacy**: `CategoryFixerPanel` offers `gemini-4-hydrogen` (balanced) and `gemini-3.5-flash-lite` (fastest), always passing `store: false` so transaction payloads are not retained server-side.
- **Two-tier inference**: Run deterministic local history matching (`buildHistoricalSuggestions`) first before sending remaining `General` rows to Gemini.

## 5. Snoop Android Emulator Automation (`scripts/lib/snoopAdb.mjs`)
- **Emulator setup & auto-start**: Snoop runs in a Windows Android Studio **Medium Phone (with Google Play, WHPX)** emulator (`Medium_Phone_API_37.0`). Bridge WSL directly to Windows' `adb.exe` (`/mnt/c/Users/<username>/AppData/Local/Android/Sdk/platform-tools/adb.exe`) on `emulator-5554`. `ensureEmulatorRunning` auto-boots the AVD detached if offline (`launchSnoop`, `prepareSnoopJob`, `scripts/snoop-sync.mjs`).
- **Launch, PIN unlock & session recovery**: Launch Snoop with `cmd package resolve-activity --brief app.snoop` + `am start -n <component>` (never `monkey`, which hangs on API 35/37). `vite.config.ts` and `scripts/snoop-sync.mjs` read `SNOOP_PIN` exclusively from `.env.local` / env vars on the local Node process (never entered in the frontend, stored in `sessionStorage`, sent over HTTP, logged, or returned via `/api/adb/status`, which only exposes `hasEnvPin`); `unlockSnoopWithPin` handles Snoop's Compose `pin_dot_view` keypad via keyevents, `dismissSnoopOverlays` closes post-PIN/Home-floating promo modals (`Skip`, even while Home's bottom nav bar remains behind the scrim), and `restartSnoopSession` auto-restarts Snoop once when stale QuickBoot sessions show `"Sorry, I couldn't load this screen"`.
- **Fast UI dumping (`scripts/lib/FastUiDump.java` → `scripts/lib/fast-ui-dump.dex`)**: Snoop's `All Transactions` emits `TYPE_WINDOW_CONTENT_CHANGED` every ~100ms, causing stock `uiautomator dump` to hang (`ERROR: could not get idle state.`). `dumpUiXml` prefers `FastUiDump --server 17389` over `adb forward tcp:17389 tcp:17389` (~68ms/dump once warm vs ~6–12s one-shot), falling back cleanly to one-shot `FastUiDump` and `rm -f` + `uiautomator dump`.
- **Search-first, month stepping & Snoop UI guards**:
  - **Search-first + reuse**: `searchTransactionInSnoop` uses `Transaction search` (`search_field`) across payday-cycle months and reuses the open search field across consecutive batch jobs (`keepSearchOpen: true`, `clear input`), excluding `EditText` nodes in `findTransactionRowNode`.
  - **Tab disambiguation & overflow bounds**: Snoop's `Spending` tab also renders `app.snoop:id/item_picker_list_item` month pills — always use `isAllTransactionsScreen` to verify `All Transactions`, step only 1 adjacent pill per tap (`1.8s` spacing, `2s` settle), and use `getScreenExtent` without overflowing `y2 > 3200` Compose wrappers inflating `maxY`.
  - **Two-step bulk confirmation**: `All N transactions` triggers a second confirmation dialog (`"Are you sure you want to recategorise ..."` → `"Yes, I'm sure"`), handled via `findRecategoriseScopeButton` and `findRecategoriseFinalConfirmButton` (resolving Compose clickable parent cards).
- **Server-side background queue (`scripts/lib/snoopBatchRunner.mjs`, `/api/adb/batch/*`)**: Batch execution lives in Node inside `vite.config.ts` so `auto` batches keep running across tab switches or closed browser tabs (~15–17s/job live) and pause cleanly in `awaiting-review` with screenshots on ambiguity.
- **TypeScript `.mjs` declarations & XML entities**: TypeScript `moduleResolution: "bundler"` requires `.d.mts` (`scripts/lib/snoopAdb.d.mts`, `scripts/lib/snoopBatchRunner.d.mts`), and XML entities (`&amp;` in `Home & Family` / `Health & Beauty`) must always be unescaped before matching.

## 6. Verification Commands
```bash
npm test            # Vitest unit suite (analytics, fixer, pots, snoopSync)
npx tsc --noEmit    # TypeScript type check
npm run build       # Production tsc + Vite bundle check
npm run dev         # Local dev server with CSV, Gemini, and ADB middlewares
```
