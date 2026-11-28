# Budgeter

Local-first personal finance telemetry & transaction visualizer built with TypeScript, React, Vite, Tailwind CSS, and Apache ECharts.

## Features

- **100% Local-First Privacy**: CSVs are parsed entirely in the browser (and ignored by Git via `.gitignore`).
- **Smart Data Hygiene**: One-click toggles to exclude `Internal Transfers` and `Pending` transactions, plus a **Privacy Mode** to mask exact `£` figures.
- **Overview & Cashflow Pulse**: Monthly Income vs. Spend with Net Cashflow overlay and interactive category breakdown.
- **Money Flow Sankey**: Trace cashflow from Total Spend / Income → Categories → Top Merchants.
- **5-Year Trends & Heatmap**: Year-over-Year monthly/cumulative category curves and a GitHub-style daily spend calendar heatmap.
- **Merchants & Recurring Radar**: Auto-detected weekly, monthly, quarterly, and annual subscriptions plus a frequency vs. average ticket habit map.
- **Accounts & Cards**: Spend breakdown over time by provider or individual account.
- **Virtualized Transaction Explorer**: Instant search, sort, and filtered CSV export across tens of thousands of rows.

## Setup & Development

```bash
npm install
npm run dev
```

Place your transaction export at `data/transactions.csv` to auto-load it in dev mode, or drag and drop any CSV directly onto the app.

## Scripts

```bash
npm run dev     # Start local Vite dev server (http://127.0.0.1:5173)
npm test        # Run Vitest unit tests
npm run build   # Type-check and build production bundle
```
