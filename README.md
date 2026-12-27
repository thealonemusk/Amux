# Amux — India Venture Funding Monitor

[![Refresh India funding data](https://github.com/thealonemusk/Amux/actions/workflows/refresh-funding-data.yml/badge.svg)](https://github.com/thealonemusk/Amux/actions/workflows/refresh-funding-data.yml)

A static, frontend-only VC fund-manager style dashboard for **India's startup
funding activity**. The dashboard presents one unified, source-neutral dataset
assembled from two sources on every refresh:

- the public Notion database
  [Weekly Funding Updates](https://meadow-pillow-7fa.notion.site/Weekly-Funding-Updates-56051167de464258a6c58c144f30fdac)
  (deal-level weekly tables), and
- [Entrackr's](https://entrackr.com/monthly-funding-report) weekly funding
  roundups (deal-level coverage for weeks the Notion pages don't contain, plus
  cross-source additions for overlapping weeks).

- **Stack:** React 18 + TypeScript + Vite, hand-built SVG/CSS charts (no chart
  library), static JSON snapshot bundled at build time.
- **Coverage at last snapshot:** 154 weeks · 2,778 deals · $32.83B disclosed
  capital · 2 Jan 2024 → 24 Dec 2026 (2,258 Notion deals + 520 Entrackr deals
  across 24 backfilled weeks).
- **Auto-refresh:** a GitHub Actions cron fetches **both sources** and commits a
  fresh `src/data/funding.json` every **Tuesday & Friday (08:00 IST)**; Vercel
  rebuilds and redeploys the static site — no backend, no serverless functions.

## Views

| View | What it answers |
|---|---|
| **Overview** | KPI cards with period-over-period deltas, weekly/monthly/quarterly capital deployment with a rolling average, latest-week pulse, stage mix donut, top sectors, Indian hubs, deal-size distribution, recent transactions. |
| **Deal book** | Every Indian funding transaction (all sources, one table) with sorting, search, stage/sector/hub/period filters, pagination and CSV export. |
| **Weekly pulse** | Week-by-week timeline + a detail panel per week (capital, deals, avg ticket, largest round, stage & sector mix, full deal list). |
| **Sector intelligence** | Quarterly capital stacked by funding stage, sector × quarter momentum heatmap, sortable sector leaderboard with drill-down into the overview. |
| **Company tracker** | Repeat raisers / follow-on activity: rounds, total raised, avg round, first/latest round, latest stage, focus, hub. |

Global pill filters (period preset, stage, macro sector, hub, company search)
scope every chart, tile and table on the page. All deals live in the same
`weeks` / `deals` arrays and behave identically — there is no source-specific
view, styling or labelling in the UI.

## Data pipeline & tests

```bash
npm run fetch:data   # Notion scrape → Entrackr weekly merge → audit + test suite
npm run test:data    # verify the data files only
```

**1. `scripts/fetch-notion.mjs`** scrapes the Notion page (public API:
`loadPageChunk` + `queryCollection`), normalizes rows into deals, and **refuses
to write** if its audit finds any problem:

- every week page in the Notion root is accounted for (scraped **or**
  classified empty — blank page / empty table);
- every row id returned by Notion is reconciled:
  `parsed deals + ignored blank rows + duplicate rows + dropped rows = Notion rows`,
  and each week's row ids are checked against Notion's own `sizeHint` / `hasMore`;
- required columns still exist (schema-drift guard);
- timeline gaps (>10 days between deal-bearing weeks) and missing week numbers
  are recorded in `meta.coverage`.

**2. `scripts/fetch-entrackr-articles.mjs`** discovers Entrackr's individual
funding-round articles (news / snippets / exclusive) through Entrackr's daily
sitemaps for 6 Jul – 20 Dec 2026, parses company, amount, stage, sector and
city from each article, drops anything already in the curated weekly lists and
writes `scripts/entrackr-articles.json` (incremental: scanned URLs are cached).
This recovers rounds the weekly roundups only mention as "N more startups" —
135 article-derived deal rows (~$0.43B).

**3. `scripts/fetch-entrackr-gap.mjs`** merges everything into the same
`funding.json`:

- **Curated weekly backfill** (`scripts/entrackr-backfill.json`): deal-level
  rows for the 23 reported gap weeks (`W2 Q2 FY27` – `W12 Q3 FY27`), extracted
  from Entrackr's weekly roundups (company, amount in USD M — ₹ crore converted
  at ≈ ₹95/US$ unless the article gives a USD figure — stage, sector, city,
  week start date). Source articles are re-fetched each run to confirm headline
  totals still match. Each curated edition is then augmented with the daily
  article deals for that week (smallest first) only while the week stays within
  Entrackr's published deal count and capital.
- **Article-only week:** `W4 Q3 FY27` (19–24 Oct) had no Entrackr weekly roundup
  but is covered by 11 daily articles, so the week is created from them.
- **Balancing rows:** any rounds still not named after articles are folded into
  one `"Undisclosed rounds"` row per week (`unnamedDeals` = how many rounds it
  represents). Every reported week's deal count and capital still equals
  Entrackr's published figures; balancing rows are hidden from the deal tables
  and CSV export (the footer notes how many unnamed rounds are included in
  totals) and ignored by round-level stats (median ticket, largest round, size
  histogram, company tracker).
- **Overlapping weeks:** the `W13 Q3 FY27` Notion week also receives the 11
  extra deals from Entrackr's 21–26 Dec edition (matched companies skipped).
- **Newer editions:** new Entrackr weekly editions are discovered and merged on
  every run so future refreshes keep data from both sources.
- `src/data/entrackr-gap.json` is kept as a source-level audit reference
  (monthly report totals + per-week reported vs extracted counts); not displayed.

**4. `scripts/verify-data.mjs`** is a 56-check test suite over both files:
meta/count/total reconciliation (weighted counts), per-week counts & amounts,
deal field integrity, week/date consistency, duplicates, balancing-row rules,
coverage audit consistency, article-only week validation, and the Entrackr
reconciliation (every reported week equals its reported deals & capital;
extracted named deals + balancing units = reported deals).

### Backfilled coverage notes

- The Notion page itself has **23 empty week pages** between `W2 Q2 FY27` and
  `W12 Q3 FY27` (22 blank pages, 1 empty table; `W12 Q2 FY27` was never created)
  — no deals for **4 Jul – 20 Dec 2026**. Those weeks are backfilled from
  Entrackr: **24 weeks · 520 deals · $5.32B** — 443 named deal rows (curated
  weekly-roundup rows + daily-article rows) and 22 balancing rows covering the
  **77 rounds** Entrackr did not name individually.
- Entrackr published no weekly roundup for **19–24 Oct 2026** (`W4 Q3 FY27`);
  that week is built from 11 Entrackr daily funding articles ($176.4M).
- Entrackr's 13–18 Jul edition was mis-titled "July 06 – July 11"; it is dated
  13–18 Jul after checking its publication date and previous-week chain.
- Also excluded from Notion: 16 blank placeholder rows and 2 exact duplicate rows
  (FlexifyMe, WeHouse), documented in `meta.coverage.rowAudit`.
- Entrackr monthly reports (audit reference): Jul $662.2M / 85 deals · Aug
  $955M / 88 · Sep $1,282.8M / 93 (derived from the Q3 report: Q3 ≈ $2.9B /
  266 deals minus Jul & Aug) · Oct $677.8M / 108 · Nov $856.84M / 73.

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
   manual dispatch). It scrapes Notion, extracts new Entrackr daily articles,
   merges Entrackr weekly reports + articles, runs the audit + tests, commits
   `src/data/funding.json` (+ `entrackr-gap.json`, `scripts/entrackr-articles.json`),
   and pushes. Vercel's Git integration then redeploys automatically. When neither
   source has changed, no commit is created.
   - The repository uses Git's SHA-256 object format; the workflow therefore
     checks out with a plain shallow `git clone` instead of `actions/checkout`.
   - The workflow needs `contents: write` (already set) and a branch without
     protection blocking the bot.
   - Optional: create a Vercel **Deploy Hook** and add it as the
     `VERCEL_DEPLOY_HOOK` repository secret for an explicit trigger in addition
     to the git push.
4. To refresh manually: **Actions → Refresh India funding data → Run workflow**
   (or run `npm run fetch:data` locally and commit).

> Why not fetch the sources in the browser? `notion.site/api/v3/*` does not send
> CORS headers, so a pure frontend cannot call it cross-origin. Scheduled
> rebuilds keep the deployment static and frontend-only.

## Project structure

```
scripts/fetch-notion.mjs          Notion scraper + data-loss audit gate
scripts/entrackr-backfill.json    curated Entrackr weekly-roundup deal rows for the gap weeks
scripts/fetch-entrackr-articles.mjs  Entrackr daily funding-article extractor (sitemaps → deals)
scripts/entrackr-articles.json    extracted daily-article deals + scan cache
scripts/fetch-entrackr-gap.mjs    Entrackr weekly/article merge into funding.json
scripts/verify-data.mjs           post-scrape test suite (56 checks over both files)
src/data/funding.json           unified dataset (weeks, deals, meta.coverage)
src/data/entrackr-gap.json      Entrackr audit reference (monthly + weekly reported vs extracted)
src/lib/data.ts                 types, normalization (stage/sector/hub), filters, aggregations, formatters, CSV
src/lib/appTypes.ts             view ids & shared view props
src/components/Charts.tsx       TimeBars, RankBars, StackedColumns, Donut, Heatmap, Sparkline
src/components/DealTable.tsx    sortable / paginated / exportable deal table
src/components/FilterBar.tsx    global pill filter dock (period presets, stage, sector, hub, search)
src/views/                      Overview, DealBook, WeeklyPulse, Sectors, Companies
.github/workflows/              twice-weekly refresh workflow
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
