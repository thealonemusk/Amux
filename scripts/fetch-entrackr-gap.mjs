#!/usr/bin/env node
/**
 * Entrackr weekly-report backfill + merge (runs after scripts/fetch-notion.mjs).
 *
 * 1. Merges curated deal-level rows for the Notion gap weeks (W2 Q2 FY27 –
 *    W12 Q3 FY27, except W4 Q3 FY27) from scripts/entrackr-backfill.json into
 *    src/data/funding.json as ordinary weeks/deals, so they are searchable,
 *    filterable and counted exactly like Notion rows.
 * 2. Adds one balancing row per backfilled week ("Undisclosed rounds") for the
 *    rounds the weekly roundup did not name, so each week's capital and deal
 *    count match Entrackr's published figures.
 * 3. Discovers newer Entrackr weekly editions and merges them too (deduped by
 *    company against Notion rows for the same week) so every refresh keeps
 *    data from both sources.
 * 4. Writes src/data/entrackr-gap.json — the source-level audit reference
 *    (monthly totals from Entrackr monthly reports + per-week reported vs
 *    extracted counts). This file is for verification only, not displayed.
 *
 * Usage: node scripts/fetch-entrackr-gap.mjs
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FUNDING_FILE = resolve(__dirname, '../src/data/funding.json');
const GAP_FILE = resolve(__dirname, '../src/data/entrackr-gap.json');
const CURATED_FILE = resolve(__dirname, 'entrackr-backfill.json');
const ARTICLES_FILE = resolve(__dirname, 'entrackr-articles.json');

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

const LISTING_URLS = [
  '/weekly-funding-report-weekly-funding-report',
  '/weekly-funding-report-weekly-funding-report?page=2',
  '/report',
];

const NUMBER_WORDS = {
  a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round2 = (n) => Math.round(n * 100) / 100;
const round1 = (n) => Math.round(n * 10) / 10;

function toInt(s) {
  const k = String(s).trim().toLowerCase();
  if (k in NUMBER_WORDS) return NUMBER_WORDS[k];
  return /^\d+$/.test(k) ? Number(k) : null;
}

function toFloat(s) {
  return Number.parseFloat(String(s).replace(/,/g, ''));
}

function isoAddDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function normCompany(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function slugify(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function normalizeHttpUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/[^\s]*)?$/i.test(s)) return `https://${s}`;
  return s;
}

function decodeHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&rsquo;|&#8217;|&#8216;|&lsquo;/g, "'")
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&#8211;|&#8212;/g, '-')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchText(path) {
  const url = path.startsWith('http') ? path : BASE + path;
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      lastErr = err;
      await sleep(700 * attempt);
    }
  }
  throw new Error(`Failed to fetch ${url}: ${lastErr?.message ?? lastErr}`);
}

async function fetchArticle(path) {
  const url = path.startsWith('http') ? path : BASE + path;
  const html = await fetchText(path);
  const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1]?.trim() ?? '';
  const published = (html.match(/"datePublished":"([^"]+)"/) || [])[1] ?? '';
  const text = decodeHtml(html);
  // Fix occasional spaced decimals ("$208. 2 million").
  const norm = text.replace(/(\d)\.\s+(\d)/g, '$1.$2');
  return { url, title, published, text, norm };
}

function mustMatch(norm, regex, label) {
  const m = regex.exec(norm);
  if (!m) throw new Error(`Could not parse ${label}`);
  return m;
}

/** Parse the weekly headline: "This week, N Indian startups raised (nearly) $X million ...". */
function parseHeadline(norm, label = 'headline') {
  const m = mustMatch(
    norm,
    /This week,\s*(\d+)\s+Indian startups?\s+raised[^$]{0,40}\$([\d.,]+)\s*(million|billion)/i,
    label,
  );
  const deals = toInt(m[1]);
  const totalM = toFloat(m[2]) * (m[3].toLowerCase() === 'billion' ? 1000 : 1);
  if (!(deals > 0) || !(totalM > 0)) throw new Error(`Invalid ${label}: ${deals} deals / $${totalM}M`);
  return { deals, totalM };
}

function mondayOnOrBefore(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  return isoAddDays(iso, -back);
}

/** Notion-style week label for a Monday start date: "W2 Q2 FY27". */
function weekLabelForStart(startDate) {
  const [y, m] = startDate.split('-').map(Number);
  const fyStartYear = m >= 4 ? y : y - 1;
  const quarterNum = m >= 4 && m <= 6 ? 1 : m >= 7 && m <= 9 ? 2 : m >= 10 ? 3 : 4;
  const qStartMonth = [4, 7, 10, 1][quarterNum - 1];
  const qStartYear = quarterNum === 4 ? fyStartYear + 1 : fyStartYear;
  const qStart = `${qStartYear}-${String(qStartMonth).padStart(2, '0')}-01`;
  const firstMonday = mondayOnOrBefore(qStart);
  const weekNum =
    Math.floor(
      (Date.parse(`${startDate}T00:00:00Z`) - Date.parse(`${firstMonday}T00:00:00Z`)) / 86_400_000,
    ) / 7 + 1;
  const fy = `FY${String((fyStartYear + 1) % 100).padStart(2, '0')}`;
  return {
    label: `W${weekNum} Q${quarterNum} ${fy}`,
    weekNum,
    quarterNum,
    fy,
    fyStartYear,
    quarter: `Q${quarterNum} ${fy}`,
  };
}

function formatRangeLabel(start, end) {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const [sy, sm, sd] = start.split('-').map(Number);
  const [ey, em, ed] = end.split('-').map(Number);
  return sm === em ? `${sd}–${ed} ${months[sm - 1]} ${sy}` : `${sd} ${months[sm - 1]} – ${ed} ${months[em - 1]} ${sy}`;
}

// ---------------------------------------------------------------------------
// Entrackr monthly reports (audit reference only)
// ---------------------------------------------------------------------------

function parseMonths(articles) {
  const errors = [];
  const months = [];

  try {
    const a = articles.jul.norm;
    const totalM = toFloat(mustMatch(a, /to \$([\d.]+) million in July/i, 'July total')[1]);
    const deals = toInt(mustMatch(a, /across (\d+) deals in July/i, 'July deal count')[1]);
    const g = mustMatch(a, /(\d+) growth and late stage deals worth \$(\d+) million/i, 'July growth split');
    const e = mustMatch(a, /(\d+) early stage deals worth \$(\d+) million/i, 'July early split');
    const undisclosedDeals = toInt(mustMatch(a, /(\w+) deals were disclosed without their funding amounts/i, 'July undisclosed')[1]);
    months.push({
      month: '2026-07', label: 'Jul 2026', totalM, deals,
      growthDeals: toInt(g[1]), growthM: toFloat(g[2]), earlyDeals: toInt(e[1]), earlyM: toFloat(e[2]),
      undisclosedDeals, derived: false, sourceUrl: articles.jul.url, sourceTitle: articles.jul.title, note: null,
    });
  } catch (err) {
    errors.push(String(err.message));
  }

  try {
    const a = articles.aug.norm;
    const totalM = toFloat(mustMatch(a, /to \$([\d.]+) million in August/i, 'August total')[1]);
    const deals = toInt(mustMatch(a, /across (\d+) deals in August/i, 'August deal count')[1]);
    const g = mustMatch(a, /(\d+) growth and late-stage deals worth \$(\d+) million/i, 'August growth split');
    const e = mustMatch(a, /(\d+) early-stage deals worth \$(\d+) million/i, 'August early split');
    const undisclosedDeals = toInt(mustMatch(a, /(\w+) were disclosed without funding amounts/i, 'August undisclosed')[1]);
    months.push({
      month: '2026-08', label: 'Aug 2026', totalM, deals,
      growthDeals: toInt(g[1]), growthM: toFloat(g[2]), earlyDeals: toInt(e[1]), earlyM: toFloat(e[2]),
      undisclosedDeals, derived: false, sourceUrl: articles.aug.url, sourceTitle: articles.aug.title, note: null,
    });
  } catch (err) {
    errors.push(String(err.message));
  }

  try {
    const a = articles.nov.norm;
    const novTotal = toFloat(mustMatch(a, /to \$([\d.]+) million from \$[\d.]+ million in October/i, 'November total')[1]);
    const octTotal = toFloat(mustMatch(a, /from \$([\d.]+) million in October/i, 'October total')[1]);
    const novDeals = toInt(mustMatch(a, /across (\d+) disclosed deals in November/i, 'November deals')[1]);
    const octDeals = toInt(mustMatch(a, /falling to \d+ from (\d+) in the previous month/i, 'October deals')[1]);
    const g = mustMatch(a, /(\d+) growth and late-stage deals worth \$([\d.]+) million/i, 'November growth split');
    const e = mustMatch(a, /(\d+) early-stage deals aggregating \$([\d.]+) million/i, 'November early split');
    const undisclosedDeals = toInt(mustMatch(a, /Another (\w+) deals had undisclosed funding amounts/i, 'November undisclosed')[1]);
    months.push({
      month: '2026-10', label: 'Oct 2026', totalM: octTotal, deals: octDeals,
      growthDeals: null, growthM: null, earlyDeals: null, earlyM: null, undisclosedDeals: null, derived: false,
      sourceUrl: articles.oct.url, sourceTitle: articles.oct.title,
      note: "October total and deal count are stated in Entrackr's November report; the October D2C report confirms ~$678M across 108 deals. Growth/early split was not published.",
      altSourceUrl: articles.nov.url,
    });
    months.push({
      month: '2026-11', label: 'Nov 2026', totalM: novTotal, deals: novDeals,
      growthDeals: toInt(g[1]), growthM: toFloat(g[2]), earlyDeals: toInt(e[1]), earlyM: toFloat(e[2]),
      undisclosedDeals, derived: false, sourceUrl: articles.nov.url, sourceTitle: articles.nov.title, note: null,
    });
  } catch (err) {
    errors.push(String(err.message));
  }

  try {
    const a = articles.q3.norm;
    const q3TotalM = toFloat(mustMatch(a, /approximately \$([\d.]+) billion in funding during the third quarter/i, 'Q3 total')[1]) * 1000;
    const q3g = mustMatch(a, /(\d+) growth and late-stage deals totalling \$([\d.]+) billion/i, 'Q3 growth')[1] ? mustMatch(a, /(\d+) growth and late-stage deals totalling \$([\d.]+) billion/i, 'Q3 growth') : null;
    const q3e = mustMatch(a, /(\d+) early-stage deals worth \$([\d.]+) billion/i, 'Q3 early');
    const q3u = toInt(mustMatch(a, /there were (\d+) undisclosed deals/i, 'Q3 undisclosed')[1]);
    const q3GrowthDeals = toInt(q3g[1]);
    const q3GrowthM = toFloat(q3g[2]) * 1000;
    const q3EarlyDeals = toInt(q3e[1]);
    const q3EarlyM = toFloat(q3e[2]) * 1000;
    const q3Deals = q3GrowthDeals + q3EarlyDeals + q3u;
    const jul = months.find((m) => m.month === '2026-07');
    const aug = months.find((m) => m.month === '2026-08');
    if (!jul || !aug) throw new Error('July/August must parse before deriving September');
    months.push({
      month: '2026-09', label: 'Sep 2026',
      totalM: round2(q3TotalM - jul.totalM - aug.totalM),
      deals: q3Deals - jul.deals - aug.deals,
      growthDeals: null, growthM: null, earlyDeals: null, earlyM: null, undisclosedDeals: null,
      derived: true, sourceUrl: articles.q3.url, sourceTitle: articles.q3.title,
      note: `Derived from Entrackr's Q3 2026 report (Q3 ≈ $${(q3TotalM / 1000).toFixed(1)}B across ${q3Deals} deals, minus July $${jul.totalM}M/${jul.deals} and August $${aug.totalM}M/${aug.deals}).`,
      q3: { totalM: q3TotalM, deals: q3Deals, growthDeals: q3GrowthDeals, growthM: q3GrowthM, earlyDeals: q3EarlyDeals, earlyM: q3EarlyM, undisclosedDeals: q3u },
    });
  } catch (err) {
    errors.push(String(err.message));
  }

  months.sort((a, b) => a.month.localeCompare(b.month));
  return { months, errors };
}

// ---------------------------------------------------------------------------
// Curated backfill → edition objects (named deals + balancing row)
// ---------------------------------------------------------------------------

function buildEditionFromCurated(week, curatedUsdPerCrore) {
  const namedDeals = (week.deals || []).map((d) => ({
    company: d.company,
    companyUrl: '',
    amountM: d.amountM == null ? null : round2(d.amountM),
    series: d.series || '',
    sector: d.sector || '',
    hq: d.hq || '',
    note: d.note || null,
  }));
  return {
    label: week.label,
    weekNum: week.weekNum,
    quarterNum: week.quarterNum,
    fy: week.fy,
    fyStartYear: week.fyStartYear,
    quarter: week.quarter,
    startDate: week.startDate,
    endDate: week.endDate,
    sourceUrl: week.sourceUrl,
    sourceTitle: week.sourceTitle,
    reportedDeals: week.reportedDeals,
    reportedTotalM: week.reportedTotalM,
    namedDeals,
    curated: true,
    usdPerCrore: curatedUsdPerCrore,
  };
}

function sameCompanyName(a, b) {
  const ka = normCompany(a);
  const kb = normCompany(b);
  if (!ka || !kb) return false;
  return ka === kb || (ka.length >= 4 && kb.endsWith(ka)) || (kb.length >= 4 && ka.endsWith(kb));
}

/**
 * Add deal-level rows extracted from Entrackr's daily funding articles to a
 * curated weekly edition: enrich curated rows that lacked an amount, then add
 * the remaining articles (smallest first) only while the week stays within
 * Entrackr's published deal count and capital.
 */
function augmentEditionWithArticles(ed, articles) {
  if (!articles || !articles.length) return;
  let enriched = 0;
  for (const cd of ed.namedDeals) {
    if (cd.amountM != null) continue;
    const match = articles.find((a) => sameCompanyName(a.company, cd.company));
    if (match && match.amountM > 0) {
      cd.amountM = round2(match.amountM);
      if (!cd.series && match.series) cd.series = match.series;
      enriched++;
    }
  }
  const extras = articles
    .filter((a) => !ed.namedDeals.some((d) => sameCompanyName(d.company, a.company)))
    .filter((a) => a.amountM > 0)
    .sort((a, b) => a.amountM - b.amountM);
  let count = ed.namedDeals.length;
  let sum = ed.namedDeals.reduce((acc, d) => acc + (d.amountM ?? 0), 0);
  let added = 0;
  for (const a of extras) {
    if (count >= ed.reportedDeals) break;
    if (sum + a.amountM > ed.reportedTotalM + 0.05) continue;
    ed.namedDeals.push({
      company: a.company,
      companyUrl: '',
      amountM: round2(a.amountM),
      series: a.series || '',
      sector: a.sector || '',
      hq: a.hq || '',
      sourceUrl: a.sourceUrl,
      articleId: true,
    });
    count++;
    sum += a.amountM;
    added++;
  }
  ed.articleStats = { enriched, added, candidates: articles.length };
}

const RECONCILE_TOLERANCE_M = 0.75; // rounding/FX tolerance when comparing against reported weekly totals

function balanceEdition(ed) {
  const sumNamed = round2(ed.namedDeals.reduce((s, d) => s + (d.amountM ?? 0), 0));
  const namedCount = ed.namedDeals.length;
  let residualDeals = Math.max(0, ed.reportedDeals - namedCount);
  let residualM = round2(ed.reportedTotalM - sumNamed);
  const tolerance = Math.max(RECONCILE_TOLERANCE_M, ed.reportedTotalM * 0.01);
  let overBy = 0;
  if (residualM < 0) {
    if (Math.abs(residualM) <= tolerance) {
      residualM = 0; // rounding only
    } else {
      overBy = Math.abs(residualM);
      residualM = 0;
    }
  }
  const needsRow = residualDeals > 0 || residualM > RECONCILE_TOLERANCE_M;
  return {
    sumNamed,
    namedCount,
    residualDeals,
    residualM: residualM > RECONCILE_TOLERANCE_M ? residualM : 0,
    balancingAmountM: residualM > RECONCILE_TOLERANCE_M ? residualM : 0,
    needsRow,
    overBy,
    tolerance,
  };
}

function editionToRows(ed, balance) {
  const b = balanceEdition(ed);
  const weekId = `entrackr:${ed.label}`;
  const base = {
    weekId,
    week: ed.label,
    weekNum: ed.weekNum,
    quarter: ed.quarter,
    quarterNum: ed.quarterNum,
    fy: ed.fy,
    fyStartYear: ed.fyStartYear,
  };
  const rows = ed.namedDeals.map((d, i) => ({
    id: `${weekId}:${d.articleId ? `art-${slugify(d.company)}` : slugify(d.company) || `deal-${i + 1}`}`,
    company: d.company,
    companyUrl: normalizeHttpUrl(d.companyUrl),
    amountM: d.amountM,
    series: d.series || '',
    sector: d.sector || '',
    hq: d.hq || '',
    date: ed.startDate,
    sourceUrl: d.sourceUrl || ed.sourceUrl,
    ...base,
    source: 'entrackr',
  }));
  if (balance && b.needsRow) {
    rows.push({
      id: `${weekId}:residual`,
      company: 'Undisclosed rounds',
      companyUrl: '',
      amountM: b.balancingAmountM > 0 ? b.balancingAmountM : null,
      series: 'Undisclosed',
      sector: '',
      hq: '',
      date: ed.startDate,
      sourceUrl: ed.sourceUrl,
      ...base,
      source: 'entrackr',
      unnamedDeals: b.residualDeals,
    });
  }
  return { rows, balance: b };
}

// ---------------------------------------------------------------------------
// Heuristic extractor for *new* Entrackr weekly editions (post-curation)
// ---------------------------------------------------------------------------

function autoExtractDeals(norm) {
  const deals = [];
  const seen = new Set();
  const stop = new Set(['the', 'a', 'an', 'this', 'it', 'its', 'also', 'other', 'meanwhile', 'among', 'in', 'and', 'while', 'followed', 'led']);
  const add = (company, amountM, series, sector) => {
    let c = String(company || '').replace(/[’']s$/i, '').trim().replace(/^the\s+/i, '');
    // Strip leading descriptor phrases ("Mumbai-based healthtech startup Traya" -> "Traya").
    c = c.replace(/^(?:[A-Za-z]+(?:-[A-Za-z]+)?\s+)?(?:[a-z][a-z0-9&-]*\s+)+/, '');
    c = c.replace(/\s+(?:also|has|have|is|was|raised|secured|bagged)$/i, '');
    c = c.replace(/\s+/g, ' ').replace(/[.,;:]$/, '');
    if (!c || c.length < 2 || c.length > 48 || stop.has(c.toLowerCase())) return;
    const key = normCompany(c);
    if (!key || seen.has(key)) return;
    seen.add(key);
    deals.push({
      company: c,
      companyUrl: '',
      amountM: amountM == null ? null : round2(amountM),
      series: series || '',
      sector: sector || '',
      hq: '',
    });
  };
  const parseAmount = (numStr, unit, usd) => {
    if (usd != null) return toFloat(usd);
    if (!numStr) return null;
    const n = toFloat(numStr);
    return unit && unit.toLowerCase().startsWith('b') ? n * 1000 : n;
  };
  const stageOf = (s) => {
    const m = /(pre[- ]?series\s+[a-d]|series\s+[a-h]|pre[- ]?seed|seed|pre[- ]?ipo|angel|bridge|debt|growth|strategic)/i.exec(s || '');
    return m ? m[1].replace(/\s+/g, ' ').replace(/^pre[- ]?series/i, 'Pre-Series').replace(/^series/i, 'Series').replace(/^pre[- ]?seed$/i, 'Pre-Seed').replace(/^pre[- ]?ipo$/i, 'Pre-IPO').replace(/^seed$/i, 'Seed').replace(/^debt$/i, 'Debt').replace(/^growth$/i, 'Growth').replace(/^strategic$/i, 'Strategic') : '';
  };
  const sentences = norm.split(/(?<=[.!?])\s+(?=[A-Z])/);
  const amountRe = /(?:\$([\d.,]+)\s*(million|billion|mn|bn)?|Rs\.?\s*([\d.,]+)\s*(crore|cr|lakh|million))/i;

  for (const sentence of sentences) {
    if (/\[|\]/.test(sentence) && !/(raised|secured|bagged|funding)/i.test(sentence)) continue;
    // "Company X secured/raised/bagged ... amount ... in (a|its) [Stage] round/funding"
    let m = /^(?:.*?led by\s+)?([A-Z][A-Za-z0-9.&'\- ]{1,40}?)\s+(?:has\s+)?(?:raised|secured|bagged|garnered|collected|received)\s+(.{0,80}?)(?:[.,;]|\s+(?:in|from|led|at|with|while|followed)\b)/i.exec(sentence);
    let amountM = null;
    if (m) {
      const am = amountRe.exec(m[2]);
      if (am) {
        if (am[1] != null) amountM = parseAmount(am[1], am[2], null);
        else if (am[3] != null) amountM = am[4].toLowerCase() === 'crore' || am[4].toLowerCase() === 'cr' ? round2(toFloat(am[3]) / 9.5) : round2(toFloat(am[3]) * 10 / 95);
      }
      // pre-Series/lead wording may precede the company: "led by edtech platform Elevate Education, which secured ..."
      let company = m[1];
      const whichM = /^(.{0,40}?),\s*(?:which|that|who)\s+(?:secured|raised|bagged)/i.exec(sentence);
      if (whichM) {
        company = whichM[1]
          .replace(/^(?:this week,?\s*)?(?:.*?\bled by\s+)?/i, '')
          .replace(/^(?:[a-z][a-z-]*\s+){0,5}(?=[A-Z])/, (pre) => (/\b(?:platform|startup|brand|firm|company|maker|provider)\s*$/i.test(pre) ? '' : pre));
      }
      if (amountM != null) add(company, amountM, stageOf(sentence), '');
    }
    // "Company followed with a $X million Series A round"
    m = /^([A-Z][A-Za-z0-9.&'\- ]{1,40}?)\s+followed with\s+(?:a\s+|over\s+)?(?:\$|\()?([\d.,]+)?/i.exec(sentence);
    if (m) {
      const am = amountRe.exec(sentence);
      if (am) {
        const val = am[1] != null ? parseAmount(am[1], am[2], null) : round2(toFloat(am[3]) / 9.5);
        add(m[1].replace(/\s*\(.*$/, ''), val, stageOf(sentence), '');
      }
    }
    // "A and B raised $X million and $Y million, respectively"
    m = /^(?:.*?)(?:startups?|companies|firms)\s+([A-Z][A-Za-z0-9.&'\-]+(?:\s+[A-Z][A-Za-z0-9.&'\-]+){0,2})\s+and\s+([A-Z][A-Za-z0-9.&'\-]+(?:\s+[A-Z][A-Za-z0-9.&'\-]+){0,2})\s+raised\s+\$([\d.,]+)\s*million\s+and\s+\$([\d.,]+)\s*million/i.exec(sentence);
    if (m) {
      add(m[1], toFloat(m[3]), stageOf(sentence), '');
      add(m[2], toFloat(m[4]), stageOf(sentence), '');
    }
  }
  return deals;
}

// ---------------------------------------------------------------------------
// Discovery of newer Entrackr weekly editions
// ---------------------------------------------------------------------------

function parseEditionRange(title) {
  const m = /\[?\s*([A-Z][a-z]{2})\s+(\d{1,2})\s*[-–]\s*([A-Z][a-z]{2})?\s*(\d{1,2})\s*\]?/.exec(title);
  if (!m) return null;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const sm = months.indexOf(m[1]);
  const em = m[3] ? months.indexOf(m[3]) : sm;
  if (sm < 0 || em < 0) return null;
  const sd = Number(m[2]);
  const ed = Number(m[4]);
  // Year is attached to the article id/time; derive from published date if callers pass it.
  return { sm, sd, em, ed };
}

async function discoverNewEditions(curatedRanges) {
  const links = new Map();
  for (const path of LISTING_URLS) {
    try {
      const html = await fetchText(path);
      for (const m of html.matchAll(/href="(\/report\/[^"]*this-week[^"]*?(\d{7,}))"/gi)) {
        links.set(m[2], m[1]);
      }
    } catch (err) {
      console.warn(`  listing ${path} failed: ${err.message}`);
    }
    await sleep(150);
  }
  const curatedEndDates = new Set(curatedRanges.map((r) => `${r.startDate}|${r.endDate}`));
  const editions = [];
  for (const [id, path] of links) {
    try {
      const art = await fetchArticle(path);
      const range = parseEditionRange(art.title);
      if (!range) continue;
      const yearMatch = /"datePublished":"(\d{4})-/.exec((await fetchText(path)).slice(0, 0)) ? null : null; // no-op; published handled below
      const pub = art.published ? new Date(art.published) : null;
      const year = pub && !Number.isNaN(pub.getTime()) ? pub.getUTCFullYear() : 2026;
      // Edition weeks run Mon–Sat; publication is normally the Saturday (or Sunday).
      let startYear = year;
      let startMonth = range.sm;
      if (pub) {
        // Walk back from published date to the Monday of that week (or the previous Monday if published Sun/Mon).
        const p = new Date(Date.UTC(pub.getUTCFullYear(), pub.getUTCMonth(), pub.getUTCDate()));
        const dow = p.getUTCDay(); // 0 Sun ... 6 Sat
        const back = dow === 0 ? 6 : dow - 1;
        const monday = isoAddDays(p.toISOString().slice(0, 10), -back);
        const matchesRange =
          Number(monday.slice(5, 7)) - 1 === range.sm || Number(isoAddDays(monday, 5).slice(5, 7)) - 1 === range.em;
        if (matchesRange) {
          startYear = Number(monday.slice(0, 4));
          startMonth = range.sm;
        }
      }
      const startDate = `${startYear}-${String(range.sm + 1).padStart(2, '0')}-${String(range.sd).padStart(2, '0')}`;
      const endDate = `${startYear + (range.em < range.sm ? 1 : 0)}-${String(range.em + 1).padStart(2, '0')}-${String(range.ed).padStart(2, '0')}`;
      const key = `${startDate}|${endDate}`;
      if (curatedEndDates.has(key)) continue;
      if (endDate < '2026-12-20') continue; // curated window covers everything up to 19 Dec
      if (startDate > new Date().toISOString().slice(0, 10)) continue;
      editions.push({ path, url: art.url, title: art.title, startDate, endDate, published: art.published, text: art.text, norm: art.norm });
    } catch (err) {
      console.warn(`  edition ${id} failed: ${err.message}`);
    }
  }
  // Dedupe by date range (keep first)
  const seen = new Set();
  return editions.filter((e) => {
    const k = `${e.startDate}|${e.endDate}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Merge into funding.json
// ---------------------------------------------------------------------------

function sumDealUnits(rows) {
  return rows.reduce((s, d) => s + (d.unnamedDeals ?? 1), 0);
}

function sumDealAmounts(rows) {
  // Sum in canonical id order so floating-point rounding is deterministic.
  return round2(
    [...rows]
      .sort((a, b) => String(a.id).localeCompare(String(b.id)))
      .reduce((s, d) => s + (typeof d.amountM === 'number' ? d.amountM : 0), 0),
  );
}

async function main() {
  const curated = JSON.parse(await readFile(CURATED_FILE, 'utf8'));
  const funding = JSON.parse(await readFile(FUNDING_FILE, 'utf8'));
  const errors = [];
  const warnings = [];
  let articleDeals = [];
  try {
    const art = JSON.parse(await readFile(ARTICLES_FILE, 'utf8'));
    articleDeals = Array.isArray(art.deals) ? art.deals : [];
  } catch {
    warnings.push('entrackr-articles.json not found — run fetch-entrackr-articles.mjs first (continuing without article rows)');
  }

  const curatedUsdPerCrore = curated.defaultUsdPerCrore ?? 9.5;

  // 1. Verify curated editions against the live Entrackr pages (best effort).
  console.log('Verifying curated Entrackr editions & fetching monthly reports...');
  const curatedEditions = [];
  for (const week of curated.weeks) {
    let art = null;
    try {
      art = await fetchArticle(week.sourceUrl);
    } catch (err) {
      warnings.push(`${week.label}: could not re-fetch source article (${err.message}); using curated figures`);
    }
    if (art) {
      try {
        const h = parseHeadline(art.norm, `${week.label} headline`);
        if (h.deals !== week.reportedDeals) {
          errors.push(`${week.label}: headline deal count changed (${h.deals} vs curated ${week.reportedDeals})`);
        }
        if (Math.abs(h.totalM - week.reportedTotalM) > 0.6) {
          errors.push(`${week.label}: headline total changed ($${h.totalM}M vs curated $${week.reportedTotalM}M)`);
        }
      } catch (err) {
        warnings.push(`${week.label}: ${err.message}`);
      }
    }
    curatedEditions.push(buildEditionFromCurated(week, curatedUsdPerCrore));
    await sleep(120);
  }

  // Group article-derived deals by week label.
  const articlesByWeek = new Map();
  for (const a of articleDeals) {
    if (!articlesByWeek.has(a.weekLabel)) articlesByWeek.set(a.weekLabel, []);
    articlesByWeek.get(a.weekLabel).push(a);
  }
  for (const ed of curatedEditions) {
    augmentEditionWithArticles(ed, articlesByWeek.get(ed.label) ?? []);
  }

  // 2. Monthly reports for the audit reference file.
  const monthArticles = {};
  for (const [k, p] of Object.entries(MONTH_URLS)) {
    try {
      monthArticles[k] = await fetchArticle(p);
    } catch (err) {
      warnings.push(`monthly report ${k} failed: ${err.message}`);
    }
    await sleep(120);
  }
  let months = [];
  if (Object.keys(monthArticles).length === 5) {
    const parsed = parseMonths(monthArticles);
    months = parsed.months;
    errors.push(...parsed.errors);
  } else {
    warnings.push('monthly report audit reference not refreshed (some reports failed to load)');
  }

  // 3. Start from Notion-only data (strip any prior Entrackr merge).
  const notionDeals = funding.deals
    .filter((d) => d.source !== 'entrackr')
    .map((d) => ({ ...d, source: d.source ?? 'notion' }));
  const notionWeeks = funding.weeks
    .filter((w) => w.source !== 'entrackr')
    .map((w) => {
      const wd = notionDeals.filter((d) => d.weekId === w.id);
      return {
        ...w,
        source: 'notion',
        dealCount: sumDealUnits(wd),
        totalAmountM: sumDealAmounts(wd),
      };
    });

  const weeks = [...notionWeeks];
  const deals = [...notionDeals];
  const backfillWeekAudit = [];

  const mergeEdition = (ed, { balancing }) => {
    // Article-only week (no Entrackr weekly edition published): every row is a
    // named deal from Entrackr's daily articles, with no balancing row.
    if (ed.articleOnly) {
      const rows = ed.namedDeals.map((d, i) => ({
        id: `${ed.id}:art-${slugify(d.company) || i + 1}`,
        company: d.company,
        companyUrl: '',
        amountM: round2(d.amountM),
        series: d.series || '',
        sector: d.sector || '',
        hq: d.hq || '',
        date: ed.startDate,
        sourceUrl: d.sourceUrl || 'https://entrackr.com/news',
        weekId: ed.id,
        week: ed.label,
        weekNum: ed.weekNum,
        quarter: ed.quarter,
        quarterNum: ed.quarterNum,
        fy: ed.fy,
        fyStartYear: ed.fyStartYear,
        source: 'entrackr',
      }));
      for (const r of rows) deals.push(r);
      weeks.push({
        id: ed.id,
        label: ed.label,
        rawTitle: ed.label,
        weekNum: ed.weekNum,
        quarter: ed.quarter,
        quarterNum: ed.quarterNum,
        fy: ed.fy,
        fyStartYear: ed.fyStartYear,
        startDate: ed.startDate,
        endDate: ed.endDate,
        dealCount: rows.length,
        totalAmountM: sumDealAmounts(rows),
        notionUrl: 'https://entrackr.com/news',
        source: 'entrackr',
        sourceUrl: 'https://entrackr.com/news',
        sourceTitle: 'Entrackr funding articles (no weekly roundup published for this week)',
        articleOnly: true,
      });
      backfillWeekAudit.push({
        label: ed.label,
        mode: 'article-only-week',
        startDate: ed.startDate,
        endDate: ed.endDate,
        sourceUrl: 'https://entrackr.com/news',
        sourceTitle: 'Entrackr funding articles',
        reportedDeals: null,
        reportedTotalM: null,
        namedDeals: rows.length,
        namedWithAmount: rows.length,
        namedAmountM: sumDealAmounts(rows),
        balancingUnnamedDeals: 0,
        balancingAmountM: 0,
        weekTotalM: sumDealAmounts(rows),
        weekDealCount: rows.length,
        overReportedByM: 0,
        curated: false,
      });
      return;
    }
    const rowsInfo = editionToRows(ed, balancing);
    const existing = weeks.find((w) => w.label === ed.label && w.source === 'notion');
    if (existing) {
      // Merge into the Notion-owned week: add only companies Notion doesn't have.
      const existingKeys = deals
        .filter((d) => d.weekId === existing.id)
        .map((d) => normCompany(d.company))
        .filter((k) => k.length >= 3);
      const isSameCompany = (name) => {
        const k = normCompany(name);
        if (!k) return true;
        return existingKeys.some(
          (ek) =>
            ek === k ||
            (ek.length >= 4 && k.endsWith(ek)) ||
            (k.length >= 4 && ek.endsWith(k)) ||
            (ek.length >= 5 && k.includes(ek)) ||
            (k.length >= 5 && ek.includes(k)),
        );
      };
      let added = 0;
      let matched = 0;
      for (const r of rowsInfo.rows) {
        if (r.unnamedDeals != null) continue; // no balancing row when merging into Notion weeks
        if (isSameCompany(r.company)) {
          matched++;
          continue;
        }
        const dateInWeek = ed.startDate >= existing.startDate && ed.startDate <= existing.endDate ? ed.startDate : existing.startDate;
        deals.push({
          ...r,
          date: dateInWeek,
          weekId: existing.id,
          week: existing.label,
          weekNum: existing.weekNum,
          quarter: existing.quarter,
          quarterNum: existing.quarterNum,
          fy: existing.fy,
          fyStartYear: existing.fyStartYear,
        });
        added++;
      }
      if (added > 0) {
        const wd = deals.filter((d) => d.weekId === existing.id);
        existing.dealCount = sumDealUnits(wd);
        existing.totalAmountM = sumDealAmounts(wd);
        existing.entrackrMerged = { edition: ed.sourceUrl, added, matched };
      }
      backfillWeekAudit.push({ label: ed.label, mode: 'merged-into-notion-week', added, matched });
      return;
    }
    // Otherwise create the week from the Entrackr edition.
    for (const r of rowsInfo.rows) deals.push(r);
    weeks.push({
      id: `entrackr:${ed.label}`,
      label: ed.label,
      rawTitle: ed.label,
      weekNum: ed.weekNum,
      quarter: ed.quarter,
      quarterNum: ed.quarterNum,
      fy: ed.fy,
      fyStartYear: ed.fyStartYear,
      startDate: ed.startDate,
      endDate: ed.endDate,
      dealCount: sumDealUnits(rowsInfo.rows),
      totalAmountM: sumDealAmounts(rowsInfo.rows),
      notionUrl: ed.sourceUrl,
      source: 'entrackr',
      sourceUrl: ed.sourceUrl,
      sourceTitle: ed.sourceTitle,
      reportedDeals: ed.reportedDeals,
      reportedTotalM: ed.reportedTotalM,
    });
    backfillWeekAudit.push({
      label: ed.label,
      mode: 'backfilled-week',
      startDate: ed.startDate,
      endDate: ed.endDate,
      sourceUrl: ed.sourceUrl,
      sourceTitle: ed.sourceTitle,
      reportedDeals: ed.reportedDeals,
      reportedTotalM: ed.reportedTotalM,
      namedDeals: rowsInfo.balance.namedCount,
      namedWithAmount: ed.namedDeals.filter((d) => d.amountM != null).length,
      namedAmountM: rowsInfo.balance.sumNamed,
      balancingUnnamedDeals: rowsInfo.balance.residualDeals,
      balancingAmountM: rowsInfo.balance.balancingAmountM,
      weekTotalM: sumDealAmounts(rowsInfo.rows),
      weekDealCount: sumDealUnits(rowsInfo.rows),
      overReportedByM: rowsInfo.balance.overBy,
      curated: !!ed.curated,
      articleEnriched: ed.articleStats?.enriched ?? 0,
      articleAdded: ed.articleStats?.added ?? 0,
    });
    if (rowsInfo.balance.overBy > 0) {
      warnings.push(
        `${ed.label}: extracted disclosed amounts exceed the reported weekly total by $${rowsInfo.balance.overBy}M (Entrackr's own figures); left as extracted.`,
      );
    }
  };

  // 4. Merge curated gap editions (augmented with Entrackr daily articles).
  for (const ed of curatedEditions) mergeEdition(ed, { balancing: true });

  // 4a. Weeks covered only by daily articles (no weekly roundup edition, e.g. W4 Q3 FY27).
  const curatedLabels = new Set([
    ...curatedEditions.map((e) => e.label),
    ...(curated.overlapEditions ?? []).map((e) => e.label),
  ]);
  for (const [label, arts] of articlesByWeek) {
    if (curatedLabels.has(label)) continue;
    const m = /^W(\d+) Q(\d) FY(\d+)$/.exec(label);
    if (!m) continue;
    const weekNum = Number(m[1]);
    const quarterNum = Number(m[2]);
    const fy = `FY${m[3]}`;
    const fyStartYear = 2000 + Number(m[3]) - 1;
    const startDate = arts.reduce((min, a) => (a.startDate < min ? a.startDate : min), arts[0].startDate);
    const endDate = arts[0].endDate;
    mergeEdition(
      {
        id: `entrackr:${label}`,
        label,
        weekNum,
        quarterNum,
        fy,
        fyStartYear,
        quarter: `Q${quarterNum} ${fy}`,
        startDate,
        endDate,
        sourceUrl: 'https://entrackr.com/news',
        sourceTitle: 'Entrackr funding articles',
        reportedDeals: null,
        reportedTotalM: null,
        namedDeals: arts.map((a) => ({
          company: a.company, companyUrl: '', amountM: a.amountM, series: a.series, sector: a.sector, hq: a.hq, sourceUrl: a.sourceUrl,
        })),
        curated: false,
        articleOnly: true,
      },
      { balancing: false },
    );
  }

  // 4b. Curated editions that overlap a Notion-covered week (e.g. W13 Q3 FY27):
  // dedupe companies against Notion and add only the extra Entrackr deals.
  const curatedOverlaps = curated.overlapEditions ?? [];
  for (const ov of curatedOverlaps) {
    try {
      const art = await fetchArticle(ov.sourceUrl);
      if (art) {
        const h = parseHeadline(art.norm, `${ov.label} overlap headline`);
        if (h.deals !== ov.reportedDeals || Math.abs(h.totalM - ov.reportedTotalM) > 0.6) {
          warnings.push(`${ov.label} overlap edition headline changed (${h.deals}/$${h.totalM}M vs curated ${ov.reportedDeals}/$${ov.reportedTotalM}M)`);
        }
      }
    } catch (err) {
      warnings.push(`${ov.label} overlap edition could not be re-fetched: ${err.message}`);
    }
    mergeEdition(
      {
        label: ov.label, weekNum: ov.weekNum, quarterNum: ov.quarterNum, fy: ov.fy, fyStartYear: ov.fyStartYear, quarter: ov.quarter,
        startDate: ov.startDate, endDate: ov.endDate, sourceUrl: ov.sourceUrl, sourceTitle: ov.sourceTitle,
        reportedDeals: ov.reportedDeals, reportedTotalM: ov.reportedTotalM,
        namedDeals: ov.deals.map((d) => ({ company: d.company, companyUrl: '', amountM: d.amountM, series: d.series || '', sector: d.sector || '', hq: d.hq || '' })),
        curated: true,
      },
      { balancing: false },
    );
    await sleep(120);
  }

  // 5. Discover & merge newer Entrackr weekly editions (both sources for a week).
  const curatedRanges = [...curated.weeks, ...curatedOverlaps].map((w) => ({ startDate: w.startDate, endDate: w.endDate }));
  let newEditions = [];
  try {
    newEditions = await discoverNewEditions(curatedRanges);
  } catch (err) {
    warnings.push(`discovery of newer Entrackr editions failed: ${err.message}`);
  }
  for (const e of newEditions) {
    try {
      const h = parseHeadline(e.norm, `${e.startDate} headline`);
      const auto = autoExtractDeals(e.norm);
      const meta = weekLabelForStart(e.startDate);
      if (auto.length === 0) {
        warnings.push(`new edition ${e.startDate}..${e.endDate}: auto-extraction found no named deals; skipped`);
        continue;
      }
      mergeEdition(
        {
          ...meta,
          startDate: e.startDate,
          endDate: e.endDate,
          sourceUrl: e.url,
          sourceTitle: e.title,
          reportedDeals: h.deals,
          reportedTotalM: h.totalM,
          namedDeals: auto,
          curated: false,
        },
        { balancing: true },
      );
    } catch (err) {
      warnings.push(`new edition ${e.startDate}..${e.endDate}: ${err.message}; skipped`);
    }
  }

  // 6. Recompute dataset metadata & coverage.
  weeks.sort(
    (a, b) =>
      new Date(a.startDate).getTime() - new Date(b.startDate).getTime() ||
      a.weekNum - b.weekNum,
  );
  deals.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return (b.amountM ?? 0) - (a.amountM ?? 0);
  });

  const allDates = deals.map((d) => d.date).filter(Boolean).sort();
  const backfilledWeeks = weeks.filter((w) => w.source === 'entrackr');
  const backfilledDeals = deals.filter((d) => d.source === 'entrackr');
  const backfillWeighted = sumDealUnits(backfilledDeals);
  const backfillTotalM = sumDealAmounts(backfilledDeals);
  const prevCoverage = funding.meta?.coverage ?? {};
  const coverageGaps = [];
  for (let i = 1; i < weeks.length; i++) {
    const prev = weeks[i - 1];
    const next = weeks[i];
    const gapDays = Math.round(
      (Date.parse(`${next.startDate}T00:00:00Z`) - Date.parse(`${prev.endDate}T00:00:00Z`)) / 86_400_000,
    );
    if (gapDays > 10) {
      coverageGaps.push({
        after: prev.label,
        before: next.label,
        fromDate: isoAddDays(prev.endDate, 1),
        toDate: isoAddDays(next.startDate, -1),
        gapDays,
      });
    }
  }
  const emptyLabels = funding.meta?.emptyWeeks ?? [];
  const backfilledLabels = new Set(backfilledWeeks.map((w) => w.label));
  const uncoveredEmpty = emptyLabels.filter((l) => !backfilledLabels.has(l));

  const notionSourceGap = prevCoverage.notionSourceGap ?? prevCoverage.gaps?.[0] ?? null;
  const articleOnlyWeeks = backfilledWeeks.filter((w) => w.articleOnly).map((w) => w.label);
  const coverage = {
    ...prevCoverage,
    notionWeeks: notionWeeks.length,
    backfilledWeeks: backfilledWeeks.length,
    activeWeeks: weeks.length,
    gaps: coverageGaps,
    notionSourceGap,
    uncoveredEmptyWeeks: uncoveredEmpty,
    backfill: {
      source: 'Entrackr weekly funding reports',
      dealLevel: true,
      backfilledWeeks: backfilledWeeks.length,
      missingEditions: uncoveredEmpty,
      articleOnlyWeeks,
      articleDeals: backfilledDeals.filter((d) => String(d.id).includes(':art-')).length,
      articleAmountM: sumDealAmounts(backfilledDeals.filter((d) => String(d.id).includes(':art-'))),
      namedRows: backfilledDeals.filter((d) => d.unnamedDeals == null).length,
      balancingRows: backfilledDeals.filter((d) => d.unnamedDeals != null).length,
      deals: backfillWeighted,
      totalAmountM: backfillTotalM,
      reportedDeals: backfilledWeeks.reduce((s, w) => s + (w.reportedDeals ?? w.dealCount), 0),
      reportedTotalM: round2(backfilledWeeks.reduce((s, w) => s + (w.reportedTotalM ?? w.totalAmountM), 0)),
      mergedEditions: backfillWeekAudit.filter((x) => x.mode === 'merged-into-notion-week'),
      weeks: backfillWeekAudit.filter((x) => x.mode === 'backfilled-week'),
    },
  };

  const output = {
    meta: {
      ...funding.meta,
      generatedAt: funding.meta.generatedAt,
      weekCount: weeks.length,
      dealCount: sumDealUnits(deals),
      dealRows: deals.length,
      totalAmountM: sumDealAmounts(deals),
      dateStart: allDates[0] ?? '',
      dateEnd: allDates[allDates.length - 1] ?? '',
      coverage,
    },
    weeks,
    deals,
  };

  // 7. Source-level audit reference file.
  const weeksGapRef = backfillWeekAudit
    .filter((x) => x.mode === 'backfilled-week')
    .map((x) => ({
      id: `entrackr:${x.label}`,
      label: x.label,
      startDate: x.startDate,
      endDate: x.endDate,
      rangeLabel: formatRangeLabel(x.startDate, x.endDate),
      reportedDeals: x.reportedDeals,
      reportedTotalM: x.reportedTotalM,
      extractedNamedDeals: x.namedDeals,
      extractedWithAmount: x.namedWithAmount,
      extractedAmountM: x.namedAmountM,
      balancingUnnamedDeals: x.balancingUnnamedDeals,
      balancingAmountM: x.balancingAmountM,
      weekDealCount: x.weekDealCount,
      weekTotalM: x.weekTotalM,
      articleEnriched: x.articleEnriched ?? 0,
      articleAdded: x.articleAdded ?? 0,
      overReportedByM: x.overReportedByM,
      sourceUrl: x.sourceUrl,
      sourceTitle: x.sourceTitle,
      curated: x.curated,
    }));

  const gapOutput = {
    meta: {
      source: 'Entrackr',
      sourceIndexUrl: 'https://entrackr.com/monthly-funding-report',
      fetchedAt: new Date().toISOString(),
      gapFrom: GAP_FROM,
      gapTo: GAP_TO,
      granularity: 'audit reference only — deal rows are merged into src/data/funding.json',
      monthsTotalM: round2(months.reduce((s, m) => s + m.totalM, 0)),
      monthsDeals: months.reduce((s, m) => s + m.deals, 0),
      weeks: weeksGapRef.length,
      reportedDeals: weeksGapRef.reduce((s, w) => s + w.reportedDeals, 0),
      reportedTotalM: round2(weeksGapRef.reduce((s, w) => s + w.reportedTotalM, 0)),
      namedDeals: weeksGapRef.reduce((s, w) => s + w.extractedNamedDeals, 0),
      missingWeeklyEditions: articleOnlyWeeks.includes('W4 Q3 FY27') ? ['2026-10-19..2026-10-24'] : [],
      articleDealsUsed: articleDeals.length,
      articleOnlyWeeks,
    },
    months,
    weeks: weeksGapRef,
  };

  // 8. Audit report.
  console.log('\n================ ENTRACKR MERGE AUDIT ================');
  for (const x of backfillWeekAudit) {
    if (x.mode === 'article-only-week') {
      console.log(`  ${x.label.padEnd(12)} article-only week: ${x.weekDealCount} deals / $${x.weekTotalM}M (no weekly roundup published)`);
    } else if (x.mode === 'backfilled-week') {
      const delta = round2(x.weekTotalM - x.reportedTotalM);
      console.log(
        `  ${x.label.padEnd(12)} reported ${String(x.reportedDeals).padStart(2)} / $${String(x.reportedTotalM).padStart(7)}M` +
          (x.articleAdded || x.articleEnriched ? ` [+${x.articleAdded} art, ${x.articleEnriched} enriched]` : '') +
          ` → rows ${String(x.weekDealCount).padStart(2)} / $${String(x.weekTotalM).padStart(7)}M` +
          ` (named ${String(x.namedDeals).padStart(2)}, unnamed ${String(x.balancingUnnamedDeals).padStart(2)}; Δ $${delta}M)`,
      );
    } else {
      console.log(`  ${x.label.padEnd(12)} merged into Notion week: +${x.added} Entrackr deal(s), ${x.matched} already in Notion`);
    }
  }
  for (const m of months) console.log(`  Month ${m.label.padEnd(9)} $${String(m.totalM).padStart(8)}M · ${String(m.deals).padStart(3)} deals${m.derived ? ' (derived from Q3)' : ''}`);
  console.log(`  Backfilled: ${backfilledWeeks.length} weeks · ${backfillWeighted} deals · $${backfillTotalM}M (${backfilledDeals.filter((d) => d.unnamedDeals == null).length} named rows + ${backfilledDeals.filter((d) => d.unnamedDeals != null).length} balancing rows)`);
  console.log(`  Uncovered empty Notion week(s): ${uncoveredEmpty.join(', ') || 'none'}`);
  for (const w of warnings) console.log(`  ⚠ ${w}`);
  for (const e of errors) console.log(`  ✗ ${e}`);
  console.log('=======================================================');

  if (errors.length) {
    console.error('ENTRACKR MERGE AUDIT FAILED — not writing output.');
    process.exitCode = 1;
    return;
  }

  // 9. Stable write (skip timestamp-only rewrites).
  const stableFunding = (d) => JSON.stringify({ meta: { ...d.meta, generatedAt: null }, weeks: d.weeks, deals: d.deals });
  let changed = true;
  try {
    const prev = JSON.parse(await readFile(FUNDING_FILE, 'utf8'));
    changed = stableFunding(prev) !== stableFunding(output);
  } catch {
    changed = true;
  }
  if (changed) {
    output.meta.generatedAt = new Date().toISOString();
    await writeFile(FUNDING_FILE, JSON.stringify(output, null, 2), 'utf8');
  } else {
    console.log('No changes to funding.json (Entrackr merge identical).');
  }

  const stableGap = (d) => JSON.stringify({ months: d.months, weeks: d.weeks, meta: { ...d.meta, fetchedAt: null } });
  let gapChanged = true;
  try {
    const prev = JSON.parse(await readFile(GAP_FILE, 'utf8'));
    gapChanged = stableGap(prev) !== stableGap(gapOutput);
  } catch {
    gapChanged = true;
  }
  if (gapChanged) {
    await mkdir(dirname(GAP_FILE), { recursive: true });
    await writeFile(GAP_FILE, JSON.stringify(gapOutput, null, 2), 'utf8');
  }

  console.log(
    `ENTRACKR MERGE AUDIT PASSED${changed ? '' : ' (no file change)'}. Wrote ${FUNDING_FILE} · ${gapOutput.weeks.length} backfilled weeks, ${months.length} months reference.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
