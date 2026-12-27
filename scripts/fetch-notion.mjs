#!/usr/bin/env node
/**
 * Scrapes the public Notion page "Weekly Funding Updates" into a normalized
 * dataset at src/data/funding.json.
 *
 * The Notion page is a set of child pages (one per week), each containing a
 * table (collection_view) whose rows are the funding deals:
 *   Company | Amount ($M) | Series | Sector | HQ | Date | Source
 *
 * Usage: node scripts/fetch-notion.mjs
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_FILE = resolve(__dirname, '../src/data/funding.json');

const SITE = 'https://meadow-pillow-7fa.notion.site';
const ROOT_PAGE_ID = '56051167-de46-4258-a6c5-8c144f30fdac';
const SOURCE_URL = `${SITE}/Weekly-Funding-Updates-56051167de464258a6c58c144f30fdac`;
const SPACE_ID = '919f402a-26d8-4f3f-ba46-5ee4cf7c5eb2';

const HEADERS = {
  'Content-Type': 'application/json',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'notion-client-version': '23.13.20261224.2014',
  'notion-audit-log-platform': 'web',
  Origin: SITE,
  Referer: `${SITE}/`,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(path, body, extraHeaders = {}) {
  const MAX_ATTEMPTS = 4;
  let lastError;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(`${SITE}${path}`, {
        method: 'POST',
        headers: { ...HEADERS, ...extraHeaders },
        body: JSON.stringify(body),
      });
      if (res.ok) return res.json();
      const text = await res.text().catch(() => '');
      lastError = new Error(`POST ${path} -> ${res.status} ${res.statusText} ${text.slice(0, 200)}`);
      // Retry only on rate-limit / transient server errors.
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt === MAX_ATTEMPTS) throw lastError;
    } catch (err) {
      lastError = err;
      // Network errors (DNS, reset, timeout) are retryable too.
      if (/POST .* -> \d{3}/.test(String(err?.message ?? err)) || attempt === MAX_ATTEMPTS) {
        throw err;
      }
    }
    const backoff = 1000 * 2 ** (attempt - 1) + Math.floor(Math.random() * 400);
    console.warn(`  retry ${attempt}/${MAX_ATTEMPTS} for ${path}: ${lastError?.message}`);
    await sleep(backoff);
  }
  throw lastError;
}

/** Load every block of a page, following Notion's cursor pagination. */
async function loadFullPage(pageId) {
  const blocks = {};
  let cursor = { stack: [] };
  let chunkNumber = 0;

  for (;;) {
    const data = await post('/api/v3/loadPageChunk', {
      pageId,
      limit: 100,
      cursor,
      chunkNumber,
      verticalColumns: false,
    });
    for (const [id, entry] of Object.entries(data.recordMap?.block ?? {})) {
      blocks[id] = entry.value.value;
    }
    const nextStack = data.cursor?.stack ?? [];
    if (!nextStack.length) break;
    cursor = data.cursor;
    chunkNumber += 1;
    if (chunkNumber > 50) break;
  }

  return { blocks, recordMap: blocks };
}

async function loadWeekPage(pageId) {
  // A week page is small, but use the paginated loader for safety.
  const blocks = {};
  let cursor = { stack: [] };
  let chunkNumber = 0;
  let recordMap = {};

  for (;;) {
    const data = await post('/api/v3/loadPageChunk', {
      pageId,
      limit: 100,
      cursor,
      chunkNumber,
      verticalColumns: false,
    });
    recordMap = data.recordMap ?? {};
    for (const [id, entry] of Object.entries(recordMap.block ?? {})) {
      blocks[id] = entry.value.value;
    }
    const nextStack = data.cursor?.stack ?? [];
    if (!nextStack.length) break;
    cursor = data.cursor;
    chunkNumber += 1;
    if (chunkNumber > 20) break;
  }

  return { blocks, recordMap };
}

async function queryCollection(viewId, viewBlockId) {
  const data = await post(
    '/api/v3/queryCollection?src=initial_load',
    {
      collectionView: { id: viewId, spaceId: SPACE_ID },
      collectionViewBlock: { id: viewBlockId, spaceId: SPACE_ID },
      clientType: 'notion_app',
      supportsResultPagination: false,
      userTimeZone: 'Asia/Calcutta',
      isFullScreen: false,
      isMobile: false,
    },
    {
      'x-notion-space-id': SPACE_ID,
      'x-notion-cell-hint': 'prod-space-usw2-0002',
      'x-notion-cell-hint-source': 'space-id-mapping',
    },
  );
  return data;
}

// ---------------------------------------------------------------------------
// Notion value helpers
// ---------------------------------------------------------------------------

/** Concatenate plain text from a Notion rich-text property. */
function richText(prop) {
  if (!Array.isArray(prop)) return '';
  return prop
    .map((run) => (Array.isArray(run) ? run[0] ?? '' : typeof run === 'string' ? run : ''))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Extract the first hyperlink annotation ("a") from a rich-text property. */
function linkOf(prop) {
  if (!Array.isArray(prop)) return '';
  for (const run of prop) {
    if (!Array.isArray(run) || !Array.isArray(run[1])) continue;
    for (const annot of run[1]) {
      if (Array.isArray(annot) && annot[0] === 'a' && typeof annot[1] === 'string') {
        return annot[1];
      }
    }
  }
  return '';
}

/** Extract the date ("d") annotation from a Notion date property. */
function dateOf(prop) {
  if (!Array.isArray(prop)) return '';
  for (const run of prop) {
    if (!Array.isArray(run) || !Array.isArray(run[1])) continue;
    for (const annot of run[1]) {
      if (Array.isArray(annot) && annot[0] === 'd' && annot[1]?.start_date) {
        return annot[1].start_date;
      }
    }
  }
  return '';
}

/** Ensure a URL has a scheme (Notion authors sometimes type "www.site.com"). */
function normalizeHttpUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/[^\s]*)?$/i.test(s)) return `https://${s}`;
  return s;
}

function parseAmount(raw) {
  if (raw == null) return null;
  const cleaned = String(raw).replace(/[^0-9.\-]/g, '');
  if (!cleaned) return null;
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? n : null;
}

function parseWeekLabel(label) {
  // Handles "W1 Q4 FY24", "W2 Q3 Fy27" and the author's "W1 Q2 2027" variant.
  const m = /^W\s*(\d+)\s+Q(\d)\s+(?:FY\s*)?(\d{2}|\d{4})$/i.exec(label.trim());
  if (!m) return null;
  const weekNum = Number(m[1]);
  const quarterNum = Number(m[2]);
  const yearRaw = m[3];
  const fyShort = yearRaw.length === 4 ? Number(yearRaw) % 100 : Number(yearRaw);
  if (weekNum < 1 || weekNum > 53 || quarterNum < 1 || quarterNum > 4) return null;
  const fyShortPadded = String(fyShort).padStart(2, '0');
  return {
    weekNum,
    quarterNum,
    fyShort,
    fyLabel: `FY${fyShortPadded}`,
    fyStartYear: 2000 + fyShort - 1, // Indian FY: Apr (FY-1) -> Mar (FY)
    quarterLabel: `Q${quarterNum} FY${fyShortPadded}`,
    normalizedLabel: `W${weekNum} Q${quarterNum} FY${fyShortPadded}`,
  };
}

function slugify(s) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const REQUIRED_COLUMNS = ['Company', 'Amount ($M)', 'Series', 'Sector', 'HQ', 'Date', 'Source'];

function isoAddDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function weekOrderKey(w) {
  return w.fyStartYear * 10000 + w.quarterNum * 100 + w.weekNum;
}

function isBlankRow(props, get) {
  const company = richText(get('Company') ?? props.title);
  if (company) return false;
  return (
    !richText(get('Amount ($M)')) &&
    !richText(get('Series')) &&
    !richText(get('Sector')) &&
    !richText(get('HQ')) &&
    !dateOf(get('Date')) &&
    !richText(get('Source'))
  );
}

async function main() {
  console.log('Fetching root page...');
  const { blocks: rootBlocks } = await loadFullPage(ROOT_PAGE_ID);
  const root = rootBlocks[ROOT_PAGE_ID];
  if (!root) throw new Error('Root page not found');

  const childIds = root.content ?? [];
  const missingChildBlocks = childIds.filter((id) => !rootBlocks[id]);
  if (missingChildBlocks.length) {
    throw new Error(
      `Root pagination incomplete: ${missingChildBlocks.length} of ${childIds.length} child blocks were not returned.`,
    );
  }

  const weekEntries = [];
  const nonWeekPages = [];

  for (const id of childIds) {
    const b = rootBlocks[id];
    if (!b || !b.alive) continue;
    const title = richText(b.properties?.title);
    const parsed = parseWeekLabel(title);
    if (b.type === 'page' && parsed) {
      weekEntries.push({ id, title, rawTitle: title, ...parsed });
    } else if (b.type === 'page') {
      nonWeekPages.push({ id, title, url: `${SITE}/${slugify(title)}-${id.replace(/-/g, '')}` });
    }
  }

  console.log(
    `Found ${weekEntries.length} week pages (and ${nonWeekPages.length} other pages). Fetching rows...`,
  );

  const weeks = [];
  const emptyNoTable = []; // placeholder page with no table block at all
  const emptyRows = []; // table exists but contains zero rows
  const deals = [];
  const failures = [];
  const rowMismatches = [];
  const seenDealKeys = new Set();
  const rowAudit = { notionRows: 0, parsedDeals: 0, ignoredBlankRows: 0, duplicates: 0, droppedRows: 0 };
  const duplicateRows = []; // exact same company+amount+date within one week page

  // Small concurrency pool to stay polite to Notion.
  const CONCURRENCY = 4;
  let cursorIdx = 0;

  async function worker() {
    for (;;) {
      const idx = cursorIdx++;
      if (idx >= weekEntries.length) return;
      const week = weekEntries[idx];
      try {
        const { blocks, recordMap } = await loadWeekPage(week.id);
        const viewBlock = Object.values(blocks).find(
          (b) => b.type === 'collection_view' && b.parent_id === week.id,
        );
        if (!viewBlock) {
          // Placeholder pages the author creates ahead of time and leaves empty.
          emptyNoTable.push({
            id: week.id,
            label: week.normalizedLabel,
            reason: 'blank page (no table block)',
            fyStartYear: week.fyStartYear,
            quarterNum: week.quarterNum,
            weekNum: week.weekNum,
          });
          continue;
        }
        const collectionId = viewBlock.collection_id;
        // Some weeks expose multiple views (e.g. a duplicate table). Prefer the
        // first table view, falling back to the first listed view.
        const viewIds = viewBlock.view_ids ?? [];
        const viewId =
          viewIds.find(
            (vid) => recordMap.collection_view?.[vid]?.value?.value?.type === 'table',
          ) ?? viewIds[0];
        const collection = recordMap.collection?.[collectionId]?.value?.value ?? {};
        const schema = collection.schema ?? {};
        const nameByKey = Object.fromEntries(
          Object.entries(schema).map(([key, def]) => [key, def.name]),
        );
        const keyByName = Object.fromEntries(
          Object.entries(nameByKey).map(([key, name]) => [name, key]),
        );

        if (!viewId || !collectionId) {
          failures.push({ week: week.title, error: 'missing viewId/collectionId' });
          continue;
        }

        // Schema-drift guard: every expected column must still exist.
        const schemaNames = new Set(Object.values(nameByKey));
        const missingColumns = REQUIRED_COLUMNS.filter((c) => !schemaNames.has(c));
        if (missingColumns.length) {
          failures.push({
            week: week.title,
            error: `schema changed — missing column(s): ${missingColumns.join(', ')}`,
          });
          continue;
        }

        const q = await queryCollection(viewId, viewBlock.id);
        const resultReducer = q.result?.reducerResults?.collection_group_results;
        const rowIds =
          resultReducer?.blockIds ??
          q.allBlockIds ??
          q.result?.blockIds ??
          [];
        const sizeHint = typeof q.result?.sizeHint === 'number' ? q.result.sizeHint : null;
        const hasMore = resultReducer?.hasMore === true;

        // Reconcile what Notion says exists against what we actually received.
        if (hasMore) {
          rowMismatches.push({
            week: week.normalizedLabel,
            problem: 'queryCollection reported hasMore=true — extra rows were not fetched',
          });
        }
        if (sizeHint != null && rowIds.length !== sizeHint) {
          rowMismatches.push({
            week: week.normalizedLabel,
            problem: `Notion sizeHint=${sizeHint} but received ${rowIds.length} row ids`,
          });
        }

        // Dedupe row ids while preserving order.
        const orderedIds = [];
        const seenRows = new Set();
        for (const rid of rowIds) {
          if (!seenRows.has(rid)) {
            seenRows.add(rid);
            orderedIds.push(rid);
          }
        }

        const rowBlocks = q.recordMap?.block ?? {};
        let weekTotal = 0;
        let weekCount = 0;
        const weekDates = [];
        let ignoredBlank = 0;
        let duplicates = 0;
        let dropped = 0;

        for (const rid of orderedIds) {
          const row = rowBlocks[rid]?.value?.value;
          if (!row) {
            dropped++;
            continue;
          }
          if (row.alive === false) {
            ignoredBlank++; // deleted/archived Notion row — not data loss
            continue;
          }
          const props = row.properties ?? {};
          const get = (name) => props[keyByName[name]];

          const company = richText(get('Company') ?? props.title);
          if (!company) {
            if (isBlankRow(props, get)) ignoredBlank++;
            else dropped++;
            continue;
          }
          const companyUrl = linkOf(get('Company') ?? props.title);
          const amountM = parseAmount(richText(get('Amount ($M)')));
          const series = richText(get('Series'));
          const sector = richText(get('Sector'));
          const hq = richText(get('HQ'));
          const date = dateOf(get('Date'));
          const sourceUrl = richText(get('Source'));
          const sourceLink = linkOf(get('Source'));

          const dedupeKey = `${week.id}|${company.toLowerCase()}|${amountM}|${date}`;
          if (seenDealKeys.has(dedupeKey)) {
            duplicates++;
            if (duplicateRows.length < 25) {
              duplicateRows.push({
                week: week.normalizedLabel,
                company,
                amountM,
                date: date || '',
              });
            }
            continue;
          }
          seenDealKeys.add(dedupeKey);

          const deal = {
            id: rid,
            company,
            companyUrl: normalizeHttpUrl(companyUrl),
            amountM,
            series: series || '',
            sector: sector || '',
            hq: hq || '',
            date: date || '',
            sourceUrl: normalizeHttpUrl(sourceLink || sourceUrl),
            weekId: week.id,
            week: week.normalizedLabel,
            weekNum: week.weekNum,
            quarter: week.quarterLabel,
            quarterNum: week.quarterNum,
            fy: week.fyLabel,
            fyStartYear: week.fyStartYear,
            source: 'notion',
          };
          deals.push(deal);
          weekCount += 1;
          if (amountM != null) weekTotal += amountM;
          if (date) weekDates.push(date);
        }

        // Every id Notion returned must be accounted for: parsed, blank, dup, or dropped.
        if (weekCount + ignoredBlank + duplicates + dropped !== orderedIds.length) {
          rowMismatches.push({
            week: week.normalizedLabel,
            problem: `row accounting mismatch: parsed ${weekCount} + ignored ${ignoredBlank} + dup ${duplicates} + dropped ${dropped} != returned ${orderedIds.length}`,
          });
        }

        rowAudit.notionRows += orderedIds.length;
        rowAudit.parsedDeals += weekCount;
        rowAudit.ignoredBlankRows += ignoredBlank;
        rowAudit.duplicates += duplicates;
        rowAudit.droppedRows += dropped;

        weekDates.sort();
        if (weekCount === 0) {
          emptyRows.push({
            id: week.id,
            label: week.normalizedLabel,
            reason:
              orderedIds.length === 0
                ? 'table has no rows'
                : `table has ${orderedIds.length} row(s) but none contain a company name`,
            fyStartYear: week.fyStartYear,
            quarterNum: week.quarterNum,
            weekNum: week.weekNum,
          });
          continue;
        }
        weeks.push({
          id: week.id,
          label: week.normalizedLabel,
          rawTitle: week.rawTitle,
          weekNum: week.weekNum,
          quarter: week.quarterLabel,
          quarterNum: week.quarterNum,
          fy: week.fyLabel,
          fyStartYear: week.fyStartYear,
          startDate: weekDates[0] ?? '',
          endDate: weekDates[weekDates.length - 1] ?? '',
          dealCount: weekCount,
          totalAmountM: Number(weekTotal.toFixed(2)),
          notionUrl: `${SITE}/W${week.weekNum}-Q${week.quarterNum}-FY${week.fyShort}-${week.id.replace(/-/g, '')}`,
        });
      } catch (err) {
        failures.push({ week: week.title, error: String(err?.message ?? err) });
      }
      // Pace requests slightly.
      await sleep(60);
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  // Sort weeks chronologically: FY start year, quarter, week number.
  const byWeekOrder = (a, b) =>
    a.fyStartYear - b.fyStartYear || a.quarterNum - b.quarterNum || a.weekNum - b.weekNum;
  weeks.sort(byWeekOrder);
  const emptyWeeksAll = [...emptyNoTable, ...emptyRows].sort(byWeekOrder);

  // Sort deals by date desc, then amount desc.
  deals.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return (b.amountM ?? 0) - (a.amountM ?? 0);
  });

  // Propagate company website links (the hyperlink on Notion's "Company" cell)
  // to every row of the same company, so rows where the author omitted the
  // link still get the hyperlink that exists elsewhere in the Notion database.
  const urlByCompany = new Map();
  for (const d of deals) {
    if (!d.companyUrl) continue;
    const key = d.company.toLowerCase();
    if (!urlByCompany.has(key)) urlByCompany.set(key, d.companyUrl);
  }
  let companyUrlsPropagated = 0;
  for (const d of deals) {
    if (d.companyUrl) continue;
    const url = urlByCompany.get(d.company.toLowerCase());
    if (url) {
      d.companyUrl = url;
      companyUrlsPropagated += 1;
    }
  }
  const dealsWithCompanyUrl = deals.filter((d) => d.companyUrl).length;

  // -------------------------------------------------------------------------
  // Post-scrape audit: coverage, numbering, timeline gaps
  // -------------------------------------------------------------------------
  const hardErrors = [];

  // 1. Every week page is either scraped or explicitly classified as empty.
  const accountedPages = weeks.length + emptyWeeksAll.length;
  if (accountedPages !== weekEntries.length) {
    hardErrors.push(
      `Page accounting mismatch: ${weeks.length} scraped + ${emptyWeeksAll.length} empty != ${weekEntries.length} week pages`,
    );
  }

  // 2. Row accounting across all weeks.
  const accountedRows =
    rowAudit.parsedDeals + rowAudit.ignoredBlankRows + rowAudit.duplicates + rowAudit.droppedRows;
  if (accountedRows !== rowAudit.notionRows) {
    hardErrors.push(
      `Row accounting mismatch: parsed ${rowAudit.parsedDeals} + ignored ${rowAudit.ignoredBlankRows} + dup ${rowAudit.duplicates} + dropped ${rowAudit.droppedRows} != Notion rows ${rowAudit.notionRows}`,
    );
  }
  if (rowAudit.parsedDeals !== deals.length) {
    hardErrors.push(`Parsed deal count ${rowAudit.parsedDeals} != deals written ${deals.length}`);
  }
  if (rowAudit.droppedRows > 0) {
    hardErrors.push(`${rowAudit.droppedRows} non-blank row(s) were dropped (missing company name or block)`);
  }
  for (const m of rowMismatches) hardErrors.push(`${m.week}: ${m.problem}`);

  // 3. Missing week numbers inside each quarter (e.g. a page that was never created).
  const byQuarter = new Map();
  for (const w of weekEntries) {
    const key = `${w.fyLabel} Q${w.quarterNum}`;
    if (!byQuarter.has(key)) byQuarter.set(key, []);
    byQuarter.get(key).push(w.weekNum);
  }
  const missingWeekNumbers = [];
  for (const [quarter, nums] of [...byQuarter.entries()].sort()) {
    const set = new Set(nums);
    const max = Math.max(...nums);
    const missing = [];
    for (let n = 1; n <= max; n++) if (!set.has(n)) missing.push(n);
    if (missing.length) missingWeekNumbers.push({ quarter, missing });
  }

  // 4. Timeline gaps: consecutive deal-bearing weeks more than 10 days apart.
  const gaps = [];
  for (let i = 1; i < weeks.length; i++) {
    const prev = weeks[i - 1];
    const next = weeks[i];
    const gapDays = Math.round(
      (Date.parse(`${next.startDate}T00:00:00Z`) - Date.parse(`${prev.endDate}T00:00:00Z`)) / 86_400_000,
    );
    if (gapDays > 10) {
      const afterKey = weekOrderKey(prev);
      const beforeKey = weekOrderKey(next);
      const emptyInGap = emptyWeeksAll.filter(
        (w) => weekOrderKey(w) > afterKey && weekOrderKey(w) < beforeKey,
      ).length;
      gaps.push({
        after: prev.label,
        before: next.label,
        fromDate: isoAddDays(prev.endDate, 1),
        toDate: isoAddDays(next.startDate, -1),
        gapDays,
        emptyWeeks: emptyInGap,
      });
    }
  }

  const rowAuditComplete = {
    ...rowAudit,
    companyUrlsPropagated,
    companyUrlCoverage: { withUrl: dealsWithCompanyUrl, total: deals.length },
    duplicateDetails: duplicateRows,
    mismatches: rowMismatches,
  };
  const coverage = {
    totalWeekPages: weekEntries.length,
    activeWeeks: weeks.length,
    emptyWeekPages: emptyWeeksAll.length,
    emptyWeeks: emptyWeeksAll.map((w) => ({ label: w.label, reason: w.reason })),
    missingWeekNumbers,
    gaps,
    rowAudit: rowAuditComplete,
  };

  // 5. Print the audit report.
  const blankPages = emptyNoTable.length;
  const emptyTables = emptyRows.length;
  console.log('\n================ DATA AUDIT ================');
  console.log(`Week pages in Notion root : ${weekEntries.length}`);
  console.log(`  ├─ Scraped with rows     : ${weeks.length}`);
  console.log(`  └─ Empty / placeholder   : ${emptyWeeksAll.length} (${blankPages} blank pages, ${emptyTables} empty table(s))`);
  console.log(
    `Row reconciliation        : ${rowAudit.notionRows} Notion rows -> ${rowAudit.parsedDeals} deals + ${rowAudit.ignoredBlankRows} ignored blank + ${rowAudit.duplicates} dup + ${rowAudit.droppedRows} dropped`,
  );
  for (const d of duplicateRows) {
    console.log(`  duplicate removed       : ${d.week} · ${d.company} · $${d.amountM}M · ${d.date || 'no date'}`);
  }
  console.log(
    `Notion sizeHint checks    : ${rowMismatches.length === 0 ? 'all weeks match' : `${rowMismatches.length} mismatch(es)`}`,
  );
  console.log(
    `Company website links     : ${dealsWithCompanyUrl}/${deals.length} deals linked (${companyUrlsPropagated} propagated from sibling rows; ${deals.length - dealsWithCompanyUrl} companies have no URL in Notion)`,
  );
  if (missingWeekNumbers.length) {
    console.log(
      `Missing week numbers      : ${missingWeekNumbers.map((q) => `${q.quarter} missing W${q.missing.join(', W')}`).join('; ')}`,
    );
  } else {
    console.log('Missing week numbers      : none');
  }
  if (gaps.length) {
    for (const g of gaps) {
      console.log(
        `Timeline gap (>10 days)   : ${g.after} -> ${g.before} (${g.fromDate} to ${g.toDate}, ${g.gapDays} days, ${g.emptyWeeks} empty week pages)`,
      );
    }
  } else {
    console.log('Timeline gaps (>10 days)  : none');
  }
  if (failures.length) {
    console.log(`Failed weeks              : ${failures.length}`);
    for (const f of failures) console.log(`  - ${f.week}: ${f.error}`);
  }
  console.log('============================================');

  // 6. Hard gate: never overwrite a good dataset when anything is unaccounted for.
  if (failures.length > 0) hardErrors.push(`${failures.length} week(s) failed to load`);
  if (weeks.length < 100 || deals.length < 1000) {
    hardErrors.push(`Scrape looks incomplete (${weeks.length} weeks, ${deals.length} deals)`);
  }
  if (hardErrors.length) {
    console.error('\nDATA AUDIT FAILED — refusing to overwrite the committed dataset:');
    for (const e of hardErrors) console.error(`  ✗ ${e}`);
    process.exitCode = 1;
    return;
  }

  // Recompute week totals in a canonical order (sorted by row id) so floating
  // point sums are deterministic across runs and merges.
  const dealsById = [...deals].sort((a, b) => a.id.localeCompare(b.id));
  for (const w of weeks) {
    const wd = dealsById.filter((d) => d.weekId === w.id);
    w.dealCount = wd.length;
    w.totalAmountM = Number(wd.reduce((sum, d) => sum + (d.amountM ?? 0), 0).toFixed(2));
  }
  deals.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return (b.amountM ?? 0) - (a.amountM ?? 0);
  });

  const dates = deals.map((d) => d.date).filter(Boolean).sort();
  const totalAmountM = Number(
    dealsById.reduce((sum, d) => sum + (d.amountM ?? 0), 0).toFixed(2),
  );

  const output = {
    meta: {
      title: 'Weekly Funding Updates',
      sourceUrl: SOURCE_URL,
      generatedAt: new Date().toISOString(),
      weekCount: weeks.length,
      dealCount: deals.length,
      totalAmountM,
      dateStart: dates[0] ?? '',
      dateEnd: dates[dates.length - 1] ?? '',
      emptyWeekCount: emptyWeeksAll.length,
      emptyWeeks: emptyWeeksAll.map((w) => w.label),
      otherPages: nonWeekPages,
      coverage,
    },
    weeks,
    deals,
  };

  // Skip rewriting when the Notion-sourced part is unchanged. The committed
  // file may also contain backfilled Entrackr rows merged by
  // scripts/fetch-entrackr-gap.mjs, so compare only the Notion view.
  const stable = (d) =>
    JSON.stringify({
      title: d.meta?.title,
      sourceUrl: d.meta?.sourceUrl,
      weekCount: d.meta?.weekCount,
      dealCount: d.meta?.dealCount,
      totalAmountM: d.meta?.totalAmountM,
      dateStart: d.meta?.dateStart,
      dateEnd: d.meta?.dateEnd,
      emptyWeekCount: d.meta?.emptyWeekCount,
      emptyWeeks: d.meta?.emptyWeeks,
      otherPages: d.meta?.otherPages,
      weeks: (d.weeks ?? []).map((w) => {
        const { source, entrackrMerged, ...rest } = w;
        return rest;
      }),
      deals: (d.deals ?? []).map((x) => {
        const { source, unnamedDeals, ...rest } = x;
        return rest;
      }),
    });

  const notionOnlyView = (d) => {
    const hasEntrackr =
      (d.deals ?? []).some((x) => x.source === 'entrackr') ||
      (d.weeks ?? []).some((w) => w.source === 'entrackr') ||
      (d.weeks ?? []).some((w) => w.entrackrMerged);
    if (!hasEntrackr) return d;
    const notionDeals = (d.deals ?? []).filter((x) => (x.source ?? 'notion') === 'notion');
    const notionWeeks = (d.weeks ?? [])
      .filter((w) => (w.source ?? 'notion') === 'notion')
      .map((w) => {
        const wd = notionDeals
          .filter((x) => x.weekId === w.id)
          .sort((a, b) => a.id.localeCompare(b.id));
        return {
          ...w,
          entrackrMerged: undefined,
          dealCount: wd.length,
          totalAmountM: Number(wd.reduce((sum, x) => sum + (x.amountM ?? 0), 0).toFixed(2)),
        };
      });
    const notionDates = notionDeals.map((x) => x.date).filter(Boolean).sort();
    return {
      meta: {
        ...d.meta,
        weekCount: notionWeeks.length,
        dealCount: notionDeals.length,
        totalAmountM: Number(
          [...notionDeals]
            .sort((a, b) => a.id.localeCompare(b.id))
            .reduce((sum, x) => sum + (x.amountM ?? 0), 0)
            .toFixed(2),
        ),
        dateStart: notionDates[0] ?? '',
        dateEnd: notionDates[notionDates.length - 1] ?? '',
      },
      weeks: notionWeeks,
      deals: notionDeals,
    };
  };

  let previous = null;
  try {
    previous = JSON.parse(await readFile(OUT_FILE, 'utf8'));
  } catch {
    previous = null;
  }
  if (previous && stable(notionOnlyView(previous)) === stable(output)) {
    console.log(
      `DATA AUDIT PASSED — no Notion data changes since the last snapshot (${previous.meta?.generatedAt ?? 'unknown'}); keeping ${OUT_FILE} as is.`,
    );
    return;
  }

  await mkdir(dirname(OUT_FILE), { recursive: true });
  await writeFile(OUT_FILE, JSON.stringify(output, null, 2), 'utf8');

  console.log(
    `DATA AUDIT PASSED. ${weeks.length} weeks, ${deals.length} deals, $${totalAmountM.toFixed(
      1,
    )}M total. Wrote ${OUT_FILE}`,
  );
  if (gaps.length || emptyWeeksAll.length) {
    console.log(
      `Note: ${emptyWeeksAll.length} empty week page(s) and ${gaps.length} timeline gap(s) come from the Notion source itself; they are recorded in meta.coverage and surfaced in the dashboard.`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
