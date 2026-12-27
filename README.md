# Amux — India Venture Funding Monitor

[![Refresh India funding data](https://github.com/thealonemusk/Amux/actions/workflows/refresh-funding-data.yml/badge.svg)](https://github.com/thealonemusk/Amux/actions/workflows/refresh-funding-data.yml)

A static, frontend-only VC fund-manager style dashboard for **India's startup
funding activity**, sourced from the public Notion database
[Weekly Funding Updates](https://meadow-pillow-7fa.notion.site/Weekly-Funding-Updates-56051167de464258a6c58c144f30fdac).

- **Stack:** React 18 + TypeScript + Vite, hand-built SVG/CSS charts (no chart
  library), static JSON snapshot bundled at build time.
- **Coverage at last snapshot:** 130 active weeks · 2,258 deals · $27.5B
  disclosed capital · 2 Jan 2024 → 24 Dec 2026 · 1,843 Indian companies.
- **Auto-refresh:** a GitHub Actions cron scrapes Notion and commits a fresh
  `src/data/funding.json` every **Tuesday & Friday (08:00 IST)**; Vercel
  rebuilds and redeploys the static site — no backend, no serverless functions.

## Views

| View | What it answers |
|---|---|
| **Overview** | KPI cards with period-over-period deltas, weekly/monthly/quarterly capital deployment with a rolling average, latest-week pulse, stage mix donut, top sectors, Indian hubs, deal-size distribution, recent transactions. |
| **Deal book** | Every Indian funding transaction with sorting, search, stage/sector/hub/period filters, pagination and CSV export. |
| **Weekly pulse** | Week-by-week timeline + a detail panel per week (capital, deals, avg ticket, largest round, stage & sector mix, full deal list). |
| **Sector intelligence** | Quarterly capital stacked by funding stage, sector × quarter momentum heatmap, sortable sector leaderboard with drill-down into the overview. |
| **Company tracker** | Repeat raisers / follow-on activity: rounds, total raised, avg round, first/latest round, latest stage, focus, hub. |

Global pill filters (period preset, stage, macro sector, hub, company search)
scope every chart, tile and table on the page. Company names link to the
website URLs stored as hyperlinks on the Notion "Company" cells (2,235 of 2,258
deals; 7 recovered by propagating sibling rows, 2 fixed up with `https://`), and
are clickable in the deal tables, latest-week list, weekly largest round and
sector leaderboard.

## Data pipeline & tests

```bash
npm run fetch:data   # scrape Notion + run the data-loss audit + test suite
npm run test:data    # verify src/data/funding.json only
```

`scripts/fetch-notion.mjs` scrapes the Notion page (public API: `loadPageChunk`
+ `queryCollection`), normalizes rows into deals, and **refuses to write** if
the post-scrape audit finds any problem:

- every week page in the Notion root is accounted for (scraped **or**
  classified empty — blank page / empty table);
- every row id returned by Notion is reconciled:
  `parsed deals + ignored blank rows + duplicate rows + dropped rows = Notion rows`,
  and each week's row ids are checked against Notion's own `sizeHint` / `hasMore`;
- required columns still exist (schema-drift guard);
- timeline gaps (>10 days between deal-bearing weeks) and missing week numbers
  are recorded in `meta.coverage` and surfaced in the UI.

`scripts/verify-data.mjs` is a 46-check test suite over both written snapshots
(`funding.json` + `entrackr-gap.json`): meta/count totals, per-week counts &
amounts, deal field integrity, week/date consistency, duplicates, coverage
audit consistency, gap recording, company website-link coverage/integrity and
the Entrackr backfill (totals, splits, derived September, weekly cadence, no
overlap with Notion weeks).

### Known source gap (not a scraper bug) — backfilled from Entrackr

The public Notion page itself has **23 empty week pages** between `W2 Q2 FY27`
and `W12 Q3 FY27` (22 blank pages, 1 empty table; `W12 Q2 FY27` was never
created). As a result the source contains no deals for **4 Jul 2026 – 20 Dec
2026** (171 days). This is the only gap > 10 days in the dataset; the dashboard
shows a "Source coverage gap" note whenever the selected period touches it, and
the audit reports it on every run. Also, 16 blank placeholder rows and 2 exact
duplicate rows (FlexifyMe, WeHouse) in Notion are excluded and documented in
`meta.coverage.rowAudit`.

**Entrackr backfill (`scripts/fetch-entrackr-gap.mjs` → `src/data/entrackr-gap.json`):**
Entrackr's [monthly funding reports](https://entrackr.com/monthly-funding-report)
and weekly roundups publish totals, not deal rows, so the gap is filled with
clearly-labelled aggregates:

- **Monthly (Jul–Nov 2026):** Jul $662.2M / 85 deals · Aug $955M / 88 · Sep
  $1,282.8M / 93 (derived from the Q3 2026 report: Q3 ≈ $2.9B / 266 deals minus
  Jul & Aug) · Oct $677.8M / 108 · Nov $856.84M / 73 → **$4.43B across 447
  deals**. Each month links to its Entrackr source article in the UI.
- **Weekly:** 23 Entrackr weekly editions between 6 Jul and 19 Dec 2026
  ($5.10B / 498 deals); Entrackr published no edition for 19–24 Oct. One edition
  is dated 13–18 Jul after checking its publication date and previous-week
  chain (Entrackr had titled it "July 06 – July 11").
- The Overview shows a **Coverage gap — backfilled from Entrackr** card and
  renders these figures as grey bars on the monthly and weekly capital charts
  (with a Notion / Entrackr legend and Source column in the table view). They
  are never mixed into the Notion deal book, which stays deal-level only.
- The scraper reconciles every month against Entrackr's own growth/early split,
  checks the derived September figures against the Q3 report, validates the
  weekly cadence and ensures Entrackr weeks never overlap Notion weeks.

## Local development

```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # type-check + production build -> dist/
npm run preview      # serve the production build
```

## Deploying on Vercel (frontend only) + twice-weekly auto-refresh

1. Push this repository to GitHub (Vercel's Git integration needs it for the
   refresh workflow).
2. In Vercel: **Add New → Project → Import** the repo. It auto-detects Vite;
   `vercel.json` pins the build command (`npm run build`), output directory
   (`dist`) and cache headers. No environment variables or functions needed.
3. The workflow `.github/workflows/refresh-funding-data.yml` runs on GitHub's
   scheduler every **Tuesday and Friday at 02:30 UTC (08:00 IST)** (and on
   manual dispatch). It scrapes Notion, runs the audit + tests, commits the
   updated `src/data/funding.json`, and pushes. Vercel's Git integration then
   redeploys automatically.
   - The workflow needs `contents: write` (already set) and a branch without
     protection blocking the bot. If `main` is protected, allow GitHub Actions
     to push or relax the rule for the bot.
   - Optional: create a Vercel **Deploy Hook** and add it as the
     `VERCEL_DEPLOY_HOOK` repository secret if you want an explicit trigger in
     addition to the git push.
4. To refresh manually: **Actions → Refresh India funding data → Run workflow**
   (or run `npm run fetch:data` locally and commit).

> Why not fetch Notion in the browser? `notion.site/api/v3/*` does not send
> CORS headers, so a pure frontend cannot call it cross-origin. Scheduled
> rebuilds keep the deployment static and frontend-only.

## Project structure

```
scripts/fetch-notion.mjs     Notion scraper + data-loss audit gate
scripts/fetch-entrackr-gap.mjs  Entrackr monthly/weekly gap backfill (aggregates)
scripts/verify-data.mjs      post-scrape test suite (46 checks over both files)
src/data/funding.json        normalized Notion snapshot (weeks, deals, meta.coverage)
src/data/entrackr-gap.json   Entrackr aggregates for the Jul–Dec 2026 gap
src/lib/data.ts              types, normalization (stage/sector/hub), filters, aggregations, formatters, CSV
src/lib/appTypes.ts          view ids & shared view props
src/components/Charts.tsx    TimeBars, RankBars, StackedColumns, Donut, Heatmap, Sparkline
src/components/DealTable.tsx sortable / paginated / exportable deal table
src/components/FilterBar.tsx global pill filter dock (period presets, stage, sector, hub, search)
src/views/                   Overview, DealBook, WeeklyPulse, Sectors, Companies
.github/workflows/           twice-weekly refresh workflow
```

## Design notes

- Visual language: light dotted canvas, floating rounded shell, pill top-nav
  with a black active tab, vivid green/blue/pink KPI badges, soft 26px cards;
  full dark theme via the header toggle (persisted in `localStorage`).
- Chart palette is validated for colour-vision deficiency in both themes
  (light surface `#ffffff`: blue `#2f5bff`, pink `#f01b57`, teal `#009c9c`,
  amber `#c98a05`, violet `#7a5af5`, green `#0a9445`; dark steps on `#1b1c1f`).
- Every chart has hover/keyboard readouts, a legend where needed, and a
  table-view toggle (the accessible twin). Single-axis charts only.
