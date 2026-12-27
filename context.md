# Amux — Project Context & Session Handoff

_Last updated: 2026-12-27 (session end). This file captures the full working context of the build session so a future session can pick up without re-deriving it._

## 1. What this project is

**Amux — India Venture Funding Monitor**: a static, frontend-only VC fund-manager style dashboard for India's startup funding activity.

- **Path:** `C:\Users\Ashutosh Jha\OneDrive\Desktop\Amux`
- **Repo:** `https://github.com/thealonemusk/Amux` — branch `main`, tracks `origin/main`.
  - The repo uses Git's **SHA-256 object format** (`extensions.objectformat=sha256`, 64-char hashes). This matters for Actions (see §7).
  - Git credential is stored via Windows Credential Manager; `gh` CLI is **not** authenticated. `api.github.com` is unreachable/redirected in this network (curl gets 301 → github.com), so GitHub REST API calls from this machine don't work — use `git` and public HTML pages instead.
- **Stack:** React 18 + TypeScript + Vite. No chart library — all charts are hand-built SVG/CSS (`src/components/Charts.tsx`). Data is a static JSON snapshot bundled at build time.
- **Deployment target:** Vercel, static frontend only (no backend/serverless functions), auto-refreshed twice a week by a GitHub Actions cron.
- **Previous project scrapped:** the repo originally contained a typewriter-focus app ("Amux — Typewriter Focus"). All old `src/components`, `src/lib`, `src/types.ts`, `src/App.tsx`, `src/styles.css`, `public/fonts`, `dist`, `.frames/`, and a stale `vite preview` server (port 4174) were removed.

## 2. User's requirements / preferences (accumulated over the session)

1. **Scrap the old project**; build a professional VC fund-manager dashboard from the Notion page `https://meadow-pillow-7fa.notion.site/Weekly-Funding-Updates-56051167de464258a6c58c144f30fdac`.
2. **Auto-fetch & update twice a week** on Vercel as a **frontend-only** deployment.
3. **Clean up stale assets/code** from the previous project.
4. **India everywhere** — it is only *India's* venture funding monitor: brand, title, headings, chart subtitles, KPI notes, search placeholder, footer, metadata.
5. **UI style like the Dribbble "Cognify – Project Intelligence Dashboard"** shot (`https://dribbble.com/shots/27061220-Cognify-Project-Intelligence-Dashboard`).
6. **Remove the sidebar "Data source" card** (done — app uses a pill top-nav, no sidebar).
7. **New logo** used both in the site and as the tab favicon (blue→violet gradient squircle with white "A" and a pink spark — see §5).
8. **Data-loss testing after scraping** — scraping must have a real audit/test suite, not manual spotting ("do better").
9. **Backfill the missing gap (Jul–Dec 2026)** from Entrackr (`https://entrackr.com/monthly-funding-report`).
10. **Backfilled data must be the same shape as Notion data and searchable** (deal rows, not an aggregate overlay).
11. **Entrackr is just a source** — the UI must be **independent of source**: no source-specific bars/legend/card/note/source column.
12. **Balance the numbers** — weekly backfilled totals/counts must match Entrackr's published figures.
13. **No company website hyperlinks in the UI** — company names are plain text everywhere.
14. **No "Source coverage gap" warning** in the UI.
15. **From the next refresh, pull data from both sources for a week and keep everything** (dual-source refresh).
16. **Recover the unnamed rounds** Entrackr discloses in its daily articles instead of showing "Undisclosed rounds · N unnamed rounds" as a fake company in the deal list.
17. Commit & push work to GitHub as it's completed; keep the Actions workflow working.
18. Create this `context.md` with the full chat context.

## 3. Current dataset (authoritative numbers)

Last full pipeline run: **2026-12-27**. Verified by `npm run test:data` → **56/56 checks pass**.

- **154 weeks** — 130 Notion + 24 backfilled (23 reported Entrackr weeks + 1 article-only week)
- **2,778 deals** (weighted count including unnamed rounds) across **2,723 rows**:
  - 2,258 Notion-sourced rows (`source: "notion"`)
  - 465 Entrackr-sourced rows (`source: "entrackr"`): 443 named rows + 22 balancing rows
- **$32,826.9M (~$32.83B)** disclosed capital, 2 Jan 2024 → 24 Dec 2026
- **No empty Notion weeks remain uncovered**; **77 unnamed rounds** remain in 22 balancing rows.

### Files

- `src/data/funding.json` — the unified dataset (`meta`, `weeks[]`, `deals[]`).
  - Deal fields: `id, company, companyUrl, amountM (number|null), series, sector, hq, date, sourceUrl, weekId, week, weekNum, quarter, quarterNum, fy, fyStartYear, source ("notion"|"entrackr")`, optional `unnamedDeals` (balancing rows only — number of underlying rounds the row represents; `0` allowed).
  - Week fields: `id, label, rawTitle, weekNum, quarter, quarterNum, fy, fyStartYear, startDate, endDate, dealCount, totalAmountM, notionUrl, source`, optional `sourceUrl, sourceTitle, reportedDeals, reportedTotalM, entrackrMerged, articleOnly`.
  - `backfilled deals date = week startDate` (weekly roundups don't publish exact dates; consistent across all Entrackr rows).
  - `meta`: `title, sourceUrl, generatedAt, weekCount, dealCount (weighted), dealRows, totalAmountM, dateStart, dateEnd, emptyWeekCount, emptyWeeks, otherPages, coverage`.
  - `meta.coverage`: `totalWeekPages (153), notionWeeks (130), backfilledWeeks (24), activeWeeks (154), emptyWeekPages (23), emptyWeeks, missingWeekNumbers, gaps ([] now), notionSourceGap, uncoveredEmptyWeeks ([]), rowAudit, backfill`.
  - `meta.coverage.rowAudit`: `notionRows 2276 = parsedDeals 2258 + ignoredBlankRows 16 + duplicates 2 + droppedRows 0`; `duplicateDetails` (FlexifyMe W10 Q2 FY26, WeHouse W11 Q2 FY26); `mismatches []`; `companyUrlsPropagated 7`; `companyUrlCoverage`.
  - `meta.coverage.backfill`: `source, dealLevel, backfilledWeeks 24, missingEditions, articleOnlyWeeks ["W4 Q3 FY27"], articleDeals 135, articleAmountM 432.24, namedRows 443, balancingRows 22, deals 520, totalAmountM 5320.46, reportedDeals 498, reportedTotalM 5101.93, mergedEditions [{label:"W13 Q3 FY27", added:11, matched:8}], weeks[...]`.
- `src/data/entrackr-gap.json` — **audit reference only, not shown in UI**: Entrackr monthly totals + per-week reported vs extracted counts for the 23 reported gap weeks.
- `scripts/entrackr-backfill.json` — curated Entrackr weekly-roundup deals for the 23 reported gap weeks + `overlapEditions` (W13 Q3 FY27, Dec 21–26 edition, 19 named deals → merged 11 extras after 8 matched Notion).
- `scripts/entrackr-articles.json` — extracted daily-article deals + incremental scan cache (`scanned`, `parsed`, `deals`, `meta`). ~369 KB.

### Known caveats / inconsistencies (documented intentionally)

- Notion page has 23 empty week pages (W2 Q2 FY27 – W12 Q3 FY27 except W12 Q2 FY27 never created): no deals 4 Jul – 20 Dec 2026. Backfilled from Entrackr.
- Entrackr weekly figures are internally inconsistent in a few weeks (e.g., W6 Aug 3–8 growth section says "six deals" vs lead counts; Aug monthly split 13+75+8 ≠ 88). Balancing rows + per-week caps keep our totals equal to Entrackr's **published weekly** figures; over/under is within `max(0.75, 1%)` tolerance. W7 Q3 FY27 ends at $31.4M vs reported $31.3M (FX rounding of ₹ crore at ≈ ₹95/US$).
- Entrackr's 13–18 Jul edition was mis-titled "July 06 – July 11" (published 18 Jul, previous-week chain proves 13–18 Jul); dated 13–18 Jul in `entrackr-backfill.json`.
- Entrackr did **not** publish a weekly roundup for 19–24 Oct 2026 (`W4 Q3 FY27`). That week is built from **11 daily articles** ($176.38M), marked `articleOnly: true` — there is no official weekly count/total for it.
- `W13 Q3 FY27` Notion week (9 deals through 24 Dec) also has 11 Entrackr-only deals from the 21–26 Dec edition → 20 deals / $204.35M.
- Remaining unnamed rounds: 77 across 22 balancing rows (`"Undisclosed rounds"`, series `Undisclosed`, `unnamedDeals = N`). Hidden from deal tables/CSV, included in totals/KPIs/charts; excluded from median/largest/size histogram/company tracker.
- `WizCommerce` (W2 Q2 FY27) amount is null: its daily article ("$8.3 Mn") got mapped to the Notion-covered W1 Q2 FY27 week (published before Jul 6) and wasn't used for enrichment. Not critical.
- Daily-article parsing is heuristic; future weeks' auto-discovery/extraction is best-effort and deduped against Notion by company. W13 Q3 & gap weeks are curated (`entrackr-backfill.json`) + extracted articles.
- 23 companies (30 deals) have no website URL in Notion; company links are no longer displayed anyway (data still carries `companyUrl`).
- 4 IISc/other obvious data oddities retained as authored in Notion (e.g., sector values like "Bengaluru", "Pre-Seed" from HQ column; these classify as Other/Unknown city). Only 4 deals fall in macro sector "Other".
- FX convention: ₹1 crore ≈ $0.105M (₹95/US$, `USD_M_PER_CRORE = 10/95`); parenthetical USD figures in Entrackr article bodies are preferred when present.

## 4. Data pipeline (all in `scripts/`)

```bash
npm run fetch:data   # notion -> articles -> merge -> verify
npm run test:data    # verify-data.mjs only (56 checks)
npm run fetch:articles  # Entrackr daily-article extractor only
npm run dev / build / preview
```

Order matters: **fetch-notion → fetch-entrackr-articles → fetch-entrackr-gap → verify-data**.

### 4.1 `scripts/fetch-notion.mjs`

- Scrapes public Notion API (no auth):
  - `POST /api/v3/loadPageChunk` with `{pageId, limit:100, cursor, chunkNumber, verticalColumns:false}` — root page (ID `56051167-de46-4258-a6c5-8c144f30fdac`) paginated via `cursor.stack` (153 week pages), then one call per week page to find its `collection_view` (+ `collection` schema).
  - `POST /api/v3/queryCollection?src=initial_load` with body `{collectionView:{id,spaceId}, collectionViewBlock:{id,spaceId}, clientType:"notion_app", supportsResultPagination:false, userTimeZone:"Asia/Calcutta", isFullScreen:false, isMobile:false}` and headers `x-notion-space-id`, `x-notion-cell-hint: prod-space-usw2-0002`, `x-notion-cell-hint-source: space-id-mapping`. (Old `{collectionId,...}` body returns empty `shouldUseClientMode:true`.)
  - Retries with backoff on 429/5xx/network errors. Concurrency 4, 60ms pacing.
- Columns: `Company (title, hyperlink), Amount ($M), Series, Sector, HQ, Date, Source`. Schema-drift guard: all 7 must exist.
- Week label parsing: `W1 Q4 FY24`, `W2 Q3 Fy27`, and author variants `W1 Q2 2027` → normalised `W1 Q2 FY27`; first table view chosen if multiple; empty pages/empty tables → `emptyWeeks`.
- Per-week row reconciliation against Notion's `sizeHint` / `hasMore` / row ids: `parsed + ignoredBlank + duplicates + dropped = returned rows`; hard-fails and refuses to write on any mismatch/dropped/failed week/schema drift.
- Company URLs normalised (`https://` prefixed if scheme-less: fixed `www.yuvrit.in`, `Metadome.ai`) and propagated from sibling rows of same company (+7 deals → 2,235/2,258).
- Duplicate rows deduped per week on `weekId|company|amount|date` (2 removed); blank placeholder rows ignored (16).
- No-op guard: compares Notion-only view of existing `funding.json` (strips `source:"entrackr"` rows/weeks, recomputes Notion week totals in canonical id order) against fresh scrape; skips write if unchanged (so merged Entrackr rows aren't clobbered / no timestamp-only commits). Note: floating sum order was fixed by summing week/company totals in id-sorted order.
- Also writes `meta.coverage.gaps` (timeline gaps >10 days between deal weeks) and `notionSourceGap` is preserved by the merge.

### 4.2 `scripts/fetch-entrackr-articles.mjs` (added last)

- Daily sitemaps `https://entrackr.com/sitemap_YYYY-MM-DD.xml` for 6 Jul – 20 Dec 2026 (168 requests), collects `/news/`, `/snippets/`, `/exclusive/` URLs filtered by funding slug patterns (436 candidates), fetches each article (concurrency 5, cached in `entrackr-articles.json` by URL; `PARSER_VERSION` bump forces re-parse), parses:
  - company (title before raise verb / after "leads … round in …", strips descriptors like "X-based healthtech startup ", possessive prefixes, trailing "also"),
  - amount (`$X Mn/million/Bn/K`, `Rs X Cr` → ×0.105, prefers parenthetical USD in body, body fallback when title has no amount),
  - stage (`Series A–H`, `Pre-Series A–D`, `Pre-Seed`, `Seed`, `Angel`, `Debt`, `Pre-IPO`, `Strategic`, `Bridge`, `Growth`),
  - city (`X-based`), sector (descriptor phrase + body pattern), published date → week label (Monday on/before date, quarter week numbering: W1 = Monday on/before Indian fiscal quarter start; Q1 Apr–Jun, Q2 Jul–Sep, Q3 Oct–Dec, Q4 Jan–Mar).
  - Filters out fund/VC raises, IPOs/RHP, revenue/profit/loss, M&A, arbitration, grants, etc.
- Allowed gap weeks: `W2 Q2 FY27..W13 Q2 FY27` + `W1 Q3 FY27..W12 Q3 FY27` (24 labels incl. `W4 Q3 FY27`). Skips companies already in curated weekly lists (fuzzy match).
- Latest run: 436 candidates → 366 parsed deals → 149 gap-week article deals ($1,515.1M) after dedupe; 135 rows ultimately merged ($432.24M): 124 in reported weeks + 11 in W4 Q3 article-only week.
- No-op write guard (ignores `meta.generatedAt`).

### 4.3 `scripts/fetch-entrackr-gap.mjs` (merge)

1. Re-fetches curated weekly source URLs to verify headline deal count/total still match (`reportedDeals` / `reportedTotalM` in `entrackr-backfill.json`); tolerates fetch failure with warning; fails on mismatch.
2. Fetches the 5 monthly reports (used only for `entrackr-gap.json` audit reference; totals: Jul $662.2M/85 · Aug $955M/88 · Sep $1,282.8M/93 derived = Q3 $2.9B/266 − Jul − Aug · Oct $677.8M/108 from Nov report · Nov $856.84M/73).
3. Strips prior Entrackr rows/weeks from `funding.json`, normalises Notion weeks to `source:"notion"` with recomputed counts, then merges:
   - curated gap editions (augmented with that week's daily-article deals: enrich null amounts, add extras sorted smallest-first while `count < reportedDeals` and `sum + amount <= reportedTotal + 0.05`),
   - article-only weeks (e.g. `W4 Q3 FY27` → 11 named deals, no balancing),
   - curated `overlapEditions` (W13 Q3 FY27: adds only companies not already in that Notion week, fuzzy dedupe),
   - **discovered newer Entrackr weekly editions** (listing pages + heuristic `autoExtractDeals` + dedupe against Notion; this is the "both sources every refresh" hook — new editions not covered by curated data).
4. Balancing: per curated edition, residual = `reportedDeals − namedCount` (unnamed) and `reportedTotalM − sum(named amounts)`; if residual amount > tolerance (`max(0.75, reported*1%)`) or unnamed > 0, one `"Undisclosed rounds"` row is added with `unnamedDeals = residualDeals` (can be 0) and `amountM = residual` (or null if ≤ tolerance).
5. Recomputes `meta` (weekCount, weighted dealCount, dealRows, totalAmountM, dateStart/End), `coverage` (notionWeeks/backfilledWeeks/gaps/uncoveredEmptyWeeks/articleOnlyWeeks/backfill stats), writes `funding.json` and `entrackr-gap.json` (stable-write guards, ignoring timestamps).

### 4.4 `scripts/verify-data.mjs` — 56 checks

Covers: meta/weighted counts/totals; week ordering/uniqueness/source; Notion vs backfilled week date non-overlap; deal required fields, unique ids, duplicate deals, week links, date-in-week, source values, balancing-row rules; per-week counts/totals; coverage accounting (`notionWeeks + emptyWeekPages = totalWeekPages`, row audit, gaps, backfill stats, article-only weeks); Entrackr reference (months, derived September, 23 weekly editions, reported-vs-extracted reconciliation, funding.json backfilled weeks match reference, article deals stats, uncovered empty weeks = none, unpublished edition recorded).

## 5. Frontend (design + code)

- **Style (Cognify-inspired):** dotted light canvas (`#e8eaee` + dot grid), floating rounded shell (`radius 32px`), pill top-nav with **black active tab**, white brand pill with logo + **INDIA** chip, circular icon buttons, floating pill filter dock, big serif-free headings (34px, weight 800), KPI cards with **gradient icon badges** (ring + gradient circle: green/blue/pink/amber/violet/teal) and 40px numerals, 26px cards, pill CTAs, dark theme toggle (persisted `amux-theme` in localStorage; inline script in `index.html` avoids flash).
- **Fonts:** Plus Jakarta Sans (+ Inter fallback) via Google Fonts.
- **Logo:** `public/favicon.svg` & `public/logo.svg` + inline `BrandMark` in `src/components/Icons.tsx` — rounded-square (rx 20) blue→violet gradient (`#3d6bff → #7a5af5`), white rounded "A" (`M16 48 L32 15 L48 48`, stroke 7.5), pink spark dot (`#ff7aa0`, cx 50 cy 14.5 r 5.4).
- **Views** (`src/views/`):
  - `Overview.tsx` — 6 KPI tiles (Capital deployed, Deals closed, Active companies, Average ticket, Median ticket, Largest round) with deltas vs prior period & sparklines; **Capital deployment** columns chart (Weekly/Monthly/Quarterly toggle, rolling avg reference line 4-wk/3-mo/2-qtr, table-view twin); **Latest week in India** card (top 5 rounds, WoW delta, source link, "Open weekly pulse"); **Funding stage mix donut** (6 slices: Pre-seed & Seed, Pre-Series A, Series A, Series B, Series C & later, Debt & undisclosed; center readout; legend list); **Top sectors** & **Capital by Indian hub** ranked bars; **Deal size distribution** histogram (count mode); **Recent Indian transactions** table (8 rows); Export CSV (excludes balancing rows).
  - `DealBook.tsx` — full sortable/paginated DealTable (25/page, page-size select), Export CSV, search via global filter dock.
  - `WeeklyPulse.tsx` — week list (newest first, active = black pill) + detail (capital/deals/avg ticket/largest round, stage & sector mix, full deal table, "View source" button; `week.notionUrl` holds the source URL for backfilled weeks too).
  - `Sectors.tsx` — Quarterly capital by stage (StackedColumns), Sector momentum heatmap (top 8 sectors × quarters, sequential blue ramp `--seq-1..7` + scale legend), sortable **Sector leaderboard** (click sector → filters overview).
  - `Companies.tsx` — repeat raisers / all companies toggle, stat strip (companies tracked, repeat raisers, multi-round capital, follow-on rounds), sortable paginated company table (25/page).
- **Global filters** (`FilterBar.tsx`): custom period menu (Recent: All periods / Last 4·13·26·52 weeks; Fiscal year: FY27→FY24; Quarter: Q3 FY27→Q4 FY24; shows date ranges), stage select (11 normalised groups), macro sector select (14), hub select (top 14 cities + Other cities), company search, Reset, filtered summary (`N Indian deals · $X deployed`; singular "deal" handled).
  - Periods with `priorWeekIds` enable deltas ("vs prior 13 weeks", "vs FY26", "vs Q1 FY27").
- **DealTable** hides balancing rows (`isAggregateDeal`), footer says "Showing X–Y of Z named deals · N unnamed rounds included in totals" when applicable; company names are plain text (`span.co-name`).
- **No source-specific UI:** no grey bars, no gap card, no coverage note, no source column. Footer attribution: "Sources: Weekly Funding Updates (Notion) & Entrackr weekly funding reports · 2,778 Indian startup deals across 154 weeks".
- **Normalisation in `src/lib/data.ts`:**
  - `normalizeStage` → STAGE_ORDER (Angel/Grant, Pre-Seed, Seed, Pre-Series A, Series A, Series B, Series C, Series D+, Bridge/Growth, Debt, Undisclosed); `stageBucketOf` → 6+Other stacked-chart buckets.
  - `classifySector` keyword rules → 14 MACRO_SECTORS (Fintech, Enterprise & AI, Consumer & D2C, E-Commerce & Quick Commerce, Health & Wellness, Edtech, Food & Agritech, Climate/Energy/EV, Mobility & Logistics, Space & Defence, Industrials & Hardware, Media/Gaming/Entertainment, Real Estate & Hospitality, Other).
  - `cleanCity` aliases (Bangalore→Bengaluru, Gurgaon→Gurugram, Delhi/NCR variants→Delhi NCR, typo fixes, junk values → ''), top-14 cities = hubs (`cityGroup`), rest `Other cities`.
  - Weighted counts: `dealUnits(d) = d.unnamedDeals ?? 1`; `isAggregateDeal(d) = d.unnamedDeals != null`. Used in `summarize` (count, priced units, avg), `rankBy` (deals/value), `bucketTime`, `rollupWeeks`, `sectorQuarterMatrix`; excluded from `companyRollup`, `sizeDistribution`, median, largest, CSV (`dealsToCsv` skips aggregate rows).
  - `dealsToCsv`, `downloadCsv`, formatters (`fmtCapital` compact $B/$M, `fmtDealAmount`, `fmtAxisM`, `fmtInt`, `fmtPct`, `fmtSignedPct`, `deltaRatio`, `fmtDate`, `fmtDateShort`, `fmtDateTime`, `weekRangeLabel`), period presets `PERIODS`.
  - `bucketTime(deals, gran, weekIds)`, `rollupWeeks`, `sizeDistribution`, `sectorQuarterMatrix`, `companyRollup`.
- **Charts** (`src/components/Charts.tsx`): `TimeBars` (columns, gradient fill `--series-1-top/bottom`, rounded top, rolling-avg dashed ref line in `--ink-2`, hover/keyboard tooltip, table twin via ChartCard), `RankBars` (HTML ranked bars, gradient blue or grey for Other), `StackedColumns` (category colours from `stageBucketColorVar`, legend pills, per-column tooltip listing all series), `Donut` (SVG circles dasharray, linked legend rows, center readout), `Heatmap` (CSS grid, sequential ramp, hover tooltip, scale legend), `Sparkline`.
  - Validated chart palette (both modes, CVD-checked via dataviz validator):
    - Light (on `#ffffff`): blue `#2f5bff`, pink `#f01b57`, teal `#009c9c`, amber `#c98a05`, violet `#7a5af5`, green `#0a9445` (7 `#e0661f`, 8 `#d6409f`, other `#c7cdd6`).
    - Dark (on `#1b1c1f`/`#1c1c1e`): `#5c7dff`, `#ee4a78`, `#1ba3a3`, `#c98f1a`, `#8f7df2`, `#22a356` (7 `#ff8a4c`, 8 `#e06bb0`, other `#4b4f58`).
  - Every chart has a Chart/Table toggle (chart card `.seg-icons`), hover + keyboard (arrow keys) readouts, tooltips; table views; single-axis only; bars ≤ 24px; solid hairline gridlines.
- **Shell** (`src/App.tsx`): header brand pill (BrandMark + "Amux" + "INDIA" chip), centre nav pills (Overview / Deal book / Weekly pulse / Sector intelligence / Company tracker), right: sync pill "Snapshot 27 Dec 2026", Notion source link icon, theme toggle. No sidebar, no nav icons. Route is state-only (`useState<ViewId>`), scrolls to top on nav. Helper `openWeek(id)` switches to Weekly pulse with that week selected.
- **Misc:** `index.html` title "Amux — India Venture Funding Monitor", meta description India, favicon `/favicon.svg`, Plus Jakarta Sans + Inter preload, theme pre-paint script. `vercel.json` (framework vite, build `npm run build`, output `dist`, cache headers for assets/index/favicon). `.gitignore` (node_modules, dist, .vercel, *.local, .DS_Store, *.log).

## 6. Local commands / verification done

```bash
npm install
npm run dev            # http://localhost:5173
npm run build          # tsc && vite build -> dist/ (bundle ~1.2 MB JS / ~255 KB gzip, includes data JSON)
npm run test:data      # 56 checks
npm run fetch:data     # notion -> articles -> merge -> verify  (idempotent; ~40-60s warm)
```

Browser QA done with headless Chrome (DevTools MCP on port 9222) + Vite dev server: light/dark, desktop/mobile (≤1080 collapses top nav into horizontal scroll row), filter menu, period presets/deltas, tooltips, table toggles, all five views, search for "Emergent" shows backfilled W3 Q2 FY27 $130M Series C deal; search "Undisclosed" shows balancing rows with "N unnamed rounds" (now hidden from tables after the last UI patch — DealTable filters `isAggregateDeal`; verify via build).

## 7. GitHub Actions & deployment

- Workflow: `.github/workflows/refresh-funding-data.yml` — **Refresh India funding data**
  - Triggers: `schedule: cron '30 2 * * 2,5'` (Tue & Fri 02:30 UTC = 08:00 IST), `workflow_dispatch`, `push` to `main` touching `scripts/**` or the workflow file.
  - `permissions: contents: write`; concurrency group `refresh-funding-data`.
  - Steps: **Checkout via manual shallow `git clone`** (`https://x-access-token:${GITHUB_TOKEN}@github.com/${GITHUB_REPOSITORY}.git`, `--depth 1 --branch main`) — **because `actions/checkout` fails on this SHA-256 repo** (`mismatched algorithms: client sha1; server sha256`; also had a checkout race fetching a push SHA). Then `actions/setup-node@v5` (Node 22), `node scripts/fetch-notion.mjs`, `node scripts/fetch-entrackr-articles.mjs`, `node scripts/fetch-entrackr-gap.mjs`, `node scripts/verify-data.mjs`, commit step (`git add src/data/funding.json src/data/entrackr-gap.json scripts/entrackr-articles.json`; commit `chore(data): refresh India funding dataset` if diff; `git push`), optional `VERCEL_DEPLOY_HOOK` curl (secret).
  - GITHUB_TOKEN pushes do **not** re-trigger workflows (GitHub rule), so no loop; no-op guards avoid timestamp-only commits.
- Run history (all on GitHub repo Actions page): #1 ❌ checkout ref race; #2 ❌ SHA-256 mismatch; #3 ✅ (bot commit `09b842d`); #4 ✅; #5 ✅; #6 ✅; #7 ✅ (after article extractor merge). Latest run #7 = success.
- Commit history on `main` (latest last):
  - `0d1dd98` feat: India venture funding monitor dashboard with audited Notion data pipeline
  - `e1151b2` ci: run data refresh on pipeline changes and add workflow badge
  - `5effab8` ci: bump actions to v5, use Node 22, checkout main explicitly
  - `fc5d3e0` ci: checkout via shallow clone to support SHA-256 repo format
  - `09b842d` chore(data): refresh India funding dataset (bot)
  - `6004543` ci: avoid timestamp-only data commits; narrow refresh trigger paths
  - `1dfd931` feat: backfill Jul–Dec 2026 gap from Entrackr and link company websites
  - `b15e4db` feat: unify Entrackr backfill as normal deal rows; dual-source refresh
  - `7b68727` feat: recover unnamed gap rounds from Entrackr daily funding articles
  - (+ this `context.md` commit)
- **Vercel:** not imported yet (user-side step). Import `thealonemusk/Amux` in Vercel; `vercel.json` handles build. Optional `VERCEL_DEPLOY_HOOK` secret. If `main` is protected, allow Actions to push.
- README has the workflow badge: `https://github.com/thealonemusk/Amux/actions/workflows/refresh-funding-data.yml/badge.svg`.

## 8. Open items / suggested next steps

1. **Vercel import** by the user (frontend only) — verify first deploy; optionally add `VERCEL_DEPLOY_HOOK` secret.
2. Remaining **77 unnamed rounds** (22 balancing rows) — could be reduced further by widening daily-article discovery beyond current slug filters (e.g., older/other categories, `/fintrackr/` funding stories, articles with no funding verb in slug) or by inspecting remaining weeks manually. Currently hidden from table/CSV and included in totals.
3. `W4 Q3 FY27` has no official weekly total; only 11 article-derived deals ($176.4M). Keep its `articleOnly` flag if future Entrackr data appears.
4. Daily-article extraction for *future* weeks (post-20 Dec 2026): currently the article extractor window is fixed (`WINDOW_START 2026-07-06`, `WINDOW_END 2026-12-20`) and `fetch-entrackr-gap.mjs` auto-discovers newer weekly editions with a heuristic parser. To keep sourcing future weeks from both sources, extend the article window/date dynamic logic and re-verify dedupe against Notion for those weeks (the W13 merge already demonstrates the dedupe path).
5. `fetch-entrackr-articles.mjs` fetches 168 sitemaps per run (~10–20s); acceptable, could be made date-incremental later.
6. Could improve data hygiene: `WizCommerce` amount null; Notion rows with junk HQ values; some Entrackr company names parsed with minor artifacts (e.g. "Hakimo" vs curated "Hakimo Incuspaze" — curated row kept, article row deduped by fuzzy match; "Fibe" ₹424 Cr article parsed at $44.63M vs not in curated W11; cap rules apply).
7. Screenshots/temp artifacts from QA live only in temp; not committed.

## 9. Quick sanity checklist for a fresh session

```bash
git fetch && git status -sb            # should be clean, main == origin/main
npm run test:data                      # expect PASS 56/56 · 154 weeks · 2,778 deals · $32826.9M
npm run fetch:data                     # expect: notions/articles/merge no-op ("keeping"/"no changes") + PASS
npm run build                          # tsc + vite build
```
- If Notion data changes: `fetch-notion.mjs` writes `funding.json` (Notion-only) then the merge re-adds Entrackr rows — always run the whole `fetch:data` chain, not `fetch-notion` alone.
- If Entrackr edits an article so its headline differs from `scripts/entrackr-backfill.json` (`reportedDeals`/`reportedTotalM`), the merge audit fails and refuses to write — update curated figures if the change is legitimate.
- If `actions/checkout` is ever reintroduced, the SHA-256 repo will break the run — keep the manual shallow clone (or configure a SHA-256 compatible checkout).
- Do not add source-specific UI or company website links (user explicitly asked to keep the display source-independent and plain).
