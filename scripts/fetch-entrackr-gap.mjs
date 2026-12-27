#!/usr/bin/env node
/**
 * Backfills the Notion coverage gap (4 Jul – 20 Dec 2026) with Entrackr's
 * published funding aggregates:
 *   - monthly totals from Entrackr's monthly funding reports
 *     (Jul, Aug, Oct, Nov 2026; Sep derived from the Q3 2026 report);
 *   - weekly headline totals from Entrackr's weekly funding roundups
 *     (23 editions between 6 Jul and 19 Dec 2026).
 *
 * Entrackr does not publish deal-level rows for these weeks, so this file
 * contains aggregates only and is kept separate from src/data/funding.json.
 *
 * Output: src/data/entrackr-gap.json
 * Usage:  node scripts/fetch-entrackr-gap.mjs
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_FILE = resolve(__dirname, '../src/data/entrackr-gap.json');

const BASE = 'https://entrackr.com';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const GAP_FROM = '2026-07-04';
const GAP_TO = '2026-12-20';

const MONTH_URLS = {
  jul: '/report/indian-startup-funding-drops-to-662-mn-in-july-after-june-spike-12218904',
  aug: '/report/indian-startup-funding-nears-1-bn-in-august-after-july-slowdown-12479185',
  oct: '/report/festive-boost-d2c-startups-bag-every-third-funding-deal-in-october-12797327',
  nov: '/report/indian-startup-funding-rebounds-26-to-857-mn-in-november-12855566',
  q3: '/report/quarterly-funding-report/indian-startups-raise-29-bn-in-q3-2026-as-ev-ai-drive-funding-12612860',
};

// Weekly editions covering the gap (Mon–Sat weeks). Entrackr did not publish
// an edition for the week of 19–24 Oct 2026.
const WEEK_URLS = [
  ['2026-07-06', '2026-07-11', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-july-06-july-11-12155105'],
  // Entrackr titled this edition "July 06 - July 11", but it was published on
  // 18 Jul 2026 and its previous-week line points to the 18-startup / $70.4M
  // edition above, so it is the week of 13–18 Jul.
  ['2026-07-13', '2026-07-18', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-july-06-july-11-12176124', 'Entrackr titled this edition "July 06 - July 11" but published it on 18 Jul 2026; its previous-week figure matches the 6–11 Jul edition ($70.4M), so it is dated 13–18 Jul.'],
  ['2026-07-20', '2026-07-25', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-july-20-july-25-12196344'],
  ['2026-07-27', '2026-08-01', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-july-27-aug-01-12217797'],
  ['2026-08-03', '2026-08-08', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-aug-03-aug-08-12241402'],
  ['2026-08-10', '2026-08-15', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-aug-10-aug-15-12262059'],
  ['2026-08-17', '2026-08-22', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-aug-17-aug-22-12412429'],
  ['2026-08-24', '2026-08-29', '/report/weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-aug-24-aug-29-12451075'],
  ['2026-08-31', '2026-09-05', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-aug-31-sep-05-12495074'],
  ['2026-09-07', '2026-09-12', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-sep-07-sep-12-12523070'],
  ['2026-09-14', '2026-09-19', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-sep-14-sep-19-12551215'],
  ['2026-09-21', '2026-09-26', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-sep-21-sep-26-12577542'],
  ['2026-09-28', '2026-10-03', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-sep-28-oct-3-12618694'],
  ['2026-10-05', '2026-10-10', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-oct-5-oct-10-12662210'],
  ['2026-10-12', '2026-10-17', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-oct-12-oct-17-12683867'],
  ['2026-10-26', '2026-10-31', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-oct-26-oct-31-12770310'],
  ['2026-11-02', '2026-11-07', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-nov-02-nov-07-12791269'],
  ['2026-11-09', '2026-11-14', '/report/funding-and-acquisitions-in-indian-startups-this-week-nov-09-nov-14-12808553'],
  ['2026-11-16', '2026-11-21', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-nov-16-nov-21-12829487'],
  ['2026-11-23', '2026-11-28', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-nov-23-nov-28-12848137'],
  ['2026-11-30', '2026-12-05', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-nov-30-dec-05-12868261'],
  ['2026-12-07', '2026-12-12', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-dec-07-dec-12-12901403'],
  ['2026-12-14', '2026-12-19', '/report/weekly-funding-report-weekly-funding-report/funding-and-acquisitions-in-indian-startups-this-week-dec-14-dec-19-12927593'],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const NUMBER_WORDS = {
  a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
};

function toInt(s) {
  const k = String(s).trim().toLowerCase();
  if (k in NUMBER_WORDS) return NUMBER_WORDS[k];
  return /^\d+$/.test(k) ? Number(k) : null;
}

function toFloat(s) {
  return Number.parseFloat(String(s).replace(/,/g, ''));
}

async function fetchArticle(path) {
  const url = path.startsWith('http') ? path : BASE + path;
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1]?.trim() ?? '';
      const published = (html.match(/"datePublished":"([^"]+)"/) || [])[1] ?? '';
      let text = html
        .replace(/<script[\s\S]*?<\/script>/g, ' ')
        .replace(/<style[\s\S]*?<\/style>/g, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&rsquo;|&#8217;|&#8216;|&lsquo;/g, "'")
        .replace(/&ldquo;|&rdquo;/g, '"')
        .replace(/&#8211;|&#8212;/g, '-')
        .replace(/\s+/g, ' ')
        .trim();
      // Fix Entrackr's occasional spaced decimals ("$208. 2 million").
      const norm = text.replace(/(\d)\.\s+(\d)/g, '$1.$2');
      return { url, title, published, text, norm };
    } catch (err) {
      lastErr = err;
      await sleep(800 * attempt);
    }
  }
  throw new Error(`Failed to fetch ${url}: ${lastErr?.message ?? lastErr}`);
}

function mustMatch(norm, regex, label) {
  const m = regex.exec(norm);
  if (!m) throw new Error(`Could not parse ${label} (pattern ${regex})`);
  return m;
}

function parseMonths(articles) {
  const errors = [];
  const months = [];

  // --- July 2026 -----------------------------------------------------------
  try {
    const a = articles.jul.norm;
    const totalM = toFloat(mustMatch(a, /to \$([\d.]+) million in July/i, 'July total')[1]);
    const deals = toInt(mustMatch(a, /across (\d+) deals in July/i, 'July deal count')[1]);
    const g = mustMatch(a, /(\d+) growth and late stage deals worth \$(\d+) million/i, 'July growth split');
    const e = mustMatch(a, /(\d+) early stage deals worth \$(\d+) million/i, 'July early split');
    const undisclosedDeals = toInt(
      mustMatch(a, /(\w+) deals were disclosed without their funding amounts/i, 'July undisclosed count')[1],
    );
    months.push({
      month: '2026-07',
      label: 'Jul 2026',
      totalM,
      deals,
      growthDeals: toInt(g[1]),
      growthM: toFloat(g[2]),
      earlyDeals: toInt(e[1]),
      earlyM: toFloat(e[2]),
      undisclosedDeals,
      derived: false,
      sourceUrl: articles.jul.url,
      sourceTitle: articles.jul.title,
      note: null,
    });
  } catch (err) {
    errors.push(String(err.message));
  }

  // --- August 2026 ---------------------------------------------------------
  try {
    const a = articles.aug.norm;
    const totalM = toFloat(mustMatch(a, /to \$([\d.]+) million in August/i, 'August total')[1]);
    const deals = toInt(mustMatch(a, /across (\d+) deals in August/i, 'August deal count')[1]);
    const g = mustMatch(a, /(\d+) growth and late-stage deals worth \$(\d+) million/i, 'August growth split');
    const e = mustMatch(a, /(\d+) early-stage deals worth \$(\d+) million/i, 'August early split');
    const undisclosedDeals = toInt(
      mustMatch(a, /(\w+) were disclosed without funding amounts/i, 'August undisclosed count')[1],
    );
    months.push({
      month: '2026-08',
      label: 'Aug 2026',
      totalM,
      deals,
      growthDeals: toInt(g[1]),
      growthM: toFloat(g[2]),
      earlyDeals: toInt(e[1]),
      earlyM: toFloat(e[2]),
      undisclosedDeals,
      derived: false,
      sourceUrl: articles.aug.url,
      sourceTitle: articles.aug.title,
      note: null,
    });
  } catch (err) {
    errors.push(String(err.message));
  }

  // --- November 2026 (+ October figures reported in the same article) ------
  try {
    const a = articles.nov.norm;
    const novTotal = toFloat(mustMatch(a, /to \$([\d.]+) million from \$[\d.]+ million in October/i, 'November total')[1]);
    const octTotal = toFloat(mustMatch(a, /from \$([\d.]+) million in October/i, 'October total (via November report)')[1]);
    const novDeals = toInt(mustMatch(a, /across (\d+) disclosed deals in November/i, 'November deal count')[1]);
    const octDeals = toInt(mustMatch(a, /falling to \d+ from (\d+) in the previous month/i, 'October deal count (via November report)')[1]);
    const g = mustMatch(a, /(\d+) growth and late-stage deals worth \$([\d.]+) million/i, 'November growth split');
    const e = mustMatch(a, /(\d+) early-stage deals aggregating \$([\d.]+) million/i, 'November early split');
    const undisclosedDeals = toInt(
      mustMatch(a, /Another (\w+) deals had undisclosed funding amounts/i, 'November undisclosed count')[1],
    );
    months.push({
      month: '2026-10',
      label: 'Oct 2026',
      totalM: octTotal,
      deals: octDeals,
      growthDeals: null,
      growthM: null,
      earlyDeals: null,
      earlyM: null,
      undisclosedDeals: null,
      derived: false,
      sourceUrl: articles.oct.url,
      sourceTitle: articles.oct.title,
      note: 'October total and deal count are stated in Entrackr\'s November report; the October D2C report confirms ~$678M across 108 deals. Growth/early split was not published.',
      altSourceUrl: articles.nov.url,
    });
    months.push({
      month: '2026-11',
      label: 'Nov 2026',
      totalM: novTotal,
      deals: novDeals,
      growthDeals: toInt(g[1]),
      growthM: toFloat(g[2]),
      earlyDeals: toInt(e[1]),
      earlyM: toFloat(e[2]),
      undisclosedDeals,
      derived: false,
      sourceUrl: articles.nov.url,
      sourceTitle: articles.nov.title,
      note: null,
    });
  } catch (err) {
    errors.push(String(err.message));
  }

  // --- September 2026 (derived from the Q3 2026 report) ---------------------
  try {
    const a = articles.q3.norm;
    const q3TotalM = toFloat(mustMatch(a, /approximately \$([\d.]+) billion in funding during the third quarter/i, 'Q3 total')[1]) * 1000;
    const q3g = mustMatch(a, /(\d+) growth and late-stage deals totalling \$([\d.]+) billion/i, 'Q3 growth split');
    const q3e = mustMatch(a, /(\d+) early-stage deals worth \$([\d.]+) billion/i, 'Q3 early split');
    const q3u = toInt(mustMatch(a, /there were (\d+) undisclosed deals/i, 'Q3 undisclosed')[1]);
    const q3GrowthDeals = toInt(q3g[1]);
    const q3GrowthM = toFloat(q3g[2]) * 1000;
    const q3EarlyDeals = toInt(q3e[1]);
    const q3EarlyM = toFloat(q3e[2]) * 1000;
    const q3Deals = q3GrowthDeals + q3EarlyDeals + q3u;

    const jul = months.find((m) => m.month === '2026-07');
    const aug = months.find((m) => m.month === '2026-08');
    if (!jul || !aug) throw new Error('July/August must parse before deriving September');
    const sepTotal = Math.round((q3TotalM - jul.totalM - aug.totalM) * 100) / 100;
    const sepDeals = q3Deals - jul.deals - aug.deals;
    months.push({
      month: '2026-09',
      label: 'Sep 2026',
      totalM: sepTotal,
      deals: sepDeals,
      growthDeals: null,
      growthM: null,
      earlyDeals: null,
      earlyM: null,
      undisclosedDeals: null,
      derived: true,
      sourceUrl: articles.q3.url,
      sourceTitle: articles.q3.title,
      note: `Derived from Entrackr's Q3 2026 report (Q3 ≈ $${(q3TotalM / 1000).toFixed(1)}B across ${q3Deals} deals, minus July $${jul.totalM}M/${jul.deals} and August $${aug.totalM}M/${aug.deals}). Entrackr did not publish a standalone September monthly report.`,
      q3: { totalM: q3TotalM, deals: q3Deals, growthDeals: q3GrowthDeals, growthM: q3GrowthM, earlyDeals: q3EarlyDeals, earlyM: q3EarlyM, undisclosedDeals: q3u },
    });
  } catch (err) {
    errors.push(String(err.message));
  }

  months.sort((a, b) => a.month.localeCompare(b.month));
  return { months, errors };
}

function parseWeeks(articles) {
  const weeks = [];
  const errors = [];
  for (const [startDate, endDate, path, dateNote] of WEEK_URLS) {
    const key = path.split('/').pop();
    const art = articles.weeks[key];
    try {
      if (!art) throw new Error('article missing');
      const n = art.norm;
      const lead = mustMatch(n, /This week,\s*(\d+)\s+Indian startups?\s+raised[^$]{0,40}\$([\d.,]+)\s*(million|billion)/i, `week lead (${startDate})`);
      const deals = toInt(lead[1]);
      const totalM = toFloat(lead[2]) * (lead[3].toLowerCase() === 'billion' ? 1000 : 1);
      weeks.push({
        id: `entrackr:${startDate}`,
        startDate,
        endDate,
        label: formatWeekLabel(startDate, endDate),
        totalM,
        deals,
        sourceUrl: art.url,
        sourceTitle: art.title,
        publishedAt: art.published || null,
        dateNote: dateNote ?? null,
      });
    } catch (err) {
      errors.push(String(err.message));
    }
  }
  weeks.sort((a, b) => a.startDate.localeCompare(b.startDate));
  return { weeks, errors };
}

function isoAddDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function formatWeekLabel(start, end) {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const [sy, sm, sd] = start.split('-').map(Number);
  const [ey, em, ed] = end.split('-').map(Number);
  return sm === em ? `${sd}–${ed} ${months[sm - 1]} ${sy}` : `${sd} ${months[sm - 1]} – ${ed} ${months[em - 1]} ${sy}`;
}

function runChecks(months, weeks) {
  const hard = [];
  const warnings = [];
  if (months.length !== 5) hard.push(`expected 5 months, parsed ${months.length}`);
  for (const m of months) {
    if (!(m.totalM > 0)) hard.push(`${m.label}: invalid totalM ${m.totalM}`);
    if (!(m.deals > 0)) hard.push(`${m.label}: invalid deals ${m.deals}`);
    if (!/^https:\/\/entrackr\.com\//.test(m.sourceUrl)) hard.push(`${m.label}: missing source URL`);
    if (m.growthM != null && m.earlyM != null) {
      if (Math.abs(m.growthM + m.earlyM - m.totalM) > 0.5) {
        hard.push(`${m.label}: growth ($${m.growthM}M) + early ($${m.earlyM}M) != total ($${m.totalM}M)`);
      }
      if (m.growthDeals + m.earlyDeals + (m.undisclosedDeals ?? 0) !== m.deals) {
        warnings.push(`${m.label}: Entrackr's own split (${m.growthDeals}+${m.earlyDeals}+${m.undisclosedDeals ?? '?'}) differs from stated ${m.deals} deals`);
      }
    }
  }
  const sep = months.find((m) => m.month === '2026-09');
  if (!sep?.derived) hard.push('September derived month missing');

  // Expected weekly cadence is every Monday from 6 Jul to 14 Dec 2026.
  const expected = [];
  for (let d = '2026-07-06'; d <= '2026-12-14'; d = isoAddDays(d, 7)) expected.push(d);
  const got = new Set(weeks.map((w) => w.startDate));
  const missing = expected.filter((d) => !got.has(d));
  for (const d of missing) {
    warnings.push(`no Entrackr weekly edition published for week of ${d}`);
  }
  const unexpected = weeks.filter((w) => !expected.includes(w.startDate));
  if (unexpected.length) hard.push(`unexpected week start date(s): ${unexpected.map((w) => w.startDate).join(', ')}`);

  weeks.forEach((w, i) => {
    if (!(w.totalM > 0)) hard.push(`${w.label}: invalid totalM`);
    if (!(w.deals > 0)) hard.push(`${w.label}: invalid deals`);
    if (w.startDate < GAP_FROM || w.endDate > GAP_TO) hard.push(`${w.label}: outside gap window`);
    if (w.startDate > w.endDate) hard.push(`${w.label}: start after end`);
    if (i > 0 && w.startDate <= weeks[i - 1].endDate) hard.push(`${w.label}: overlaps previous week`);
    if (!/^https:\/\/entrackr\.com\//.test(w.sourceUrl)) hard.push(`${w.label}: missing source URL`);
  });

  return { hard, warnings, expectedWeekStarts: expected, missingWeekStarts: missing };
}

async function main() {
  console.log('Fetching Entrackr monthly & weekly reports for the Notion gap...');
  const paths = [...Object.values(MONTH_URLS), ...WEEK_URLS.map((w) => w[2])];
  const fetched = new Map();
  for (const path of paths) {
    fetched.set(path, await fetchArticle(path));
    await sleep(250);
  }
  const articles = {
    jul: fetched.get(MONTH_URLS.jul),
    aug: fetched.get(MONTH_URLS.aug),
    oct: fetched.get(MONTH_URLS.oct),
    nov: fetched.get(MONTH_URLS.nov),
    q3: fetched.get(MONTH_URLS.q3),
    weeks: Object.fromEntries(WEEK_URLS.map((w) => [w[2].split('/').pop(), fetched.get(w[2])])),
  };

  const { months, errors: monthErrors } = parseMonths(articles);
  const { weeks, errors: weekErrors } = parseWeeks(articles);
  const checks = runChecks(months, weeks);
  const errors = [...monthErrors, ...weekErrors, ...checks.hard];

  console.log('\n================ ENTRACKR GAP AUDIT ================');
  for (const m of months) {
    console.log(
      `Month ${m.label.padEnd(9)} $${String(m.totalM).padStart(8)}M · ${String(m.deals).padStart(3)} deals${m.derived ? ' · derived from Q3 report' : ''}${m.growthM != null ? ` · growth $${m.growthM}M / early $${m.earlyM}M` : ''}`,
    );
  }
  console.log(`Weekly editions parsed: ${weeks.length}/${WEEK_URLS.length} (expected cadence ${checks.expectedWeekStarts.length})`);
  if (checks.missingWeekStarts.length) console.log(`Missing weekly editions : ${checks.missingWeekStarts.join(', ')}`);
  for (const w of checks.warnings) console.log(`  ⚠ ${w}`);
  for (const e of errors) console.log(`  ✗ ${e}`);
  console.log('====================================================');

  if (errors.length) {
    console.error('ENTRACKR GAP AUDIT FAILED — not writing output.');
    process.exitCode = 1;
    return;
  }

  const monthsTotalM = Math.round(months.reduce((s, m) => s + m.totalM, 0) * 100) / 100;
  const monthsDeals = months.reduce((s, m) => s + m.deals, 0);
  const weeksTotalM = Math.round(weeks.reduce((s, w) => s + w.totalM, 0) * 100) / 100;
  const weeksDeals = weeks.reduce((s, w) => s + w.deals, 0);

  const output = {
    meta: {
      source: 'Entrackr',
      sourceIndexUrl: 'https://entrackr.com/monthly-funding-report',
      fetchedAt: new Date().toISOString(),
      gapFrom: GAP_FROM,
      gapTo: GAP_TO,
      granularity: 'monthly + weekly aggregates (no deal-level rows published by Entrackr)',
      monthsTotalM,
      monthsDeals,
      weeksTotalM,
      weeksDeals,
      weeklyEditions: weeks.length,
      missingWeeklyEditions: checks.missingWeekStarts.map((d) => `${d}..${isoAddDays(d, 5)}`),
      note: 'Backfills the Notion coverage gap (4 Jul – 20 Dec 2026). Entrackr publishes totals and deal counts, not the underlying deal rows, so this data is displayed as clearly-labelled external aggregates and never mixed into the Notion deal book.',
    },
    months,
    weeks,
  };

  // Avoid timestamp-only rewrites.
  const stable = (d) => JSON.stringify({ months: d.months, weeks: d.weeks, meta: { ...d.meta, fetchedAt: null } });
  let prev = null;
  try {
    prev = JSON.parse(await readFile(OUT_FILE, 'utf8'));
  } catch {
    prev = null;
  }
  if (prev && stable(prev) === stable(output)) {
    console.log(`ENTRACKR GAP AUDIT PASSED — no changes since ${prev.meta?.fetchedAt}; keeping ${OUT_FILE}`);
    return;
  }

  await mkdir(dirname(OUT_FILE), { recursive: true });
  await writeFile(OUT_FILE, JSON.stringify(output, null, 2), 'utf8');
  console.log(
    `ENTRACKR GAP AUDIT PASSED. Months: ${months.length} ($${(monthsTotalM / 1000).toFixed(2)}B · ${monthsDeals} deals); weeks: ${weeks.length} ($${weeksTotalM.toFixed(1)}M · ${weeksDeals} deals). Wrote ${OUT_FILE}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
