#!/usr/bin/env node
/**
 * Extracts deal-level rows for the Notion gap window (6 Jul – 20 Dec 2026) from
 * Entrackr's daily funding articles (news / snippets / exclusive), discovered
 * through Entrackr's daily sitemaps.
 *
 * Output: scripts/entrackr-articles.json (read by fetch-entrackr-gap.mjs, which
 * merges the rows into src/data/funding.json and balances any remainder).
 *
 * Usage: node scripts/fetch-entrackr-articles.mjs   (incremental: cached URLs are not re-fetched)
 */

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_FILE = resolve(__dirname, 'entrackr-articles.json');
const CURATED_FILE = resolve(__dirname, 'entrackr-backfill.json');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const WINDOW_START = '2026-07-06';
const WINDOW_END = '2026-12-20';
const USD_M_PER_CRORE = 10 / 95; // ₹1 crore = ₹10 mn ≈ $0.105M at ~₹95/US$

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round2 = (n) => Math.round(n * 100) / 100;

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

function mondayOnOrBefore(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  return isoAddDays(iso, -back);
}

function weekLabelForStart(startDate) {
  const [y, m] = startDate.split('-').map(Number);
  const fyStartYear = m >= 4 ? y : y - 1;
  const quarterNum = m >= 4 && m <= 6 ? 1 : m >= 7 && m <= 9 ? 2 : m >= 10 ? 3 : 4;
  const qStartMonth = [4, 7, 10, 1][quarterNum - 1];
  const qStartYear = quarterNum === 4 ? fyStartYear + 1 : fyStartYear;
  const qStart = `${qStartYear}-${String(qStartMonth).padStart(2, '0')}-01`;
  const firstMonday = mondayOnOrBefore(qStart);
  const weekNum =
    Math.floor((Date.parse(`${startDate}T00:00:00Z`) - Date.parse(`${firstMonday}T00:00:00Z`)) / 86_400_000) / 7 + 1;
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

function weekRangeFor(startMonday) {
  return { startDate: startMonday, endDate: isoAddDays(startMonday, 5) };
}

async function get(url, attempts = 3) {
  let lastErr;
  for (let i = 1; i <= attempts; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xml' } });
      if (r.ok) return await r.text();
      lastErr = new Error(`HTTP ${r.status}`);
    } catch (err) {
      lastErr = err;
    }
    await sleep(500 * i);
  }
  throw new Error(`GET ${url} failed: ${lastErr?.message ?? lastErr}`);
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

// ---------------------------------------------------------------------------
// Slug filtering (find candidate funding-round articles)
// ---------------------------------------------------------------------------

const FUND_SLUG = /(raises|raised|raises-|secures|secured|bags|bagged|closes-.*-round|lands-|mops-|mints-|kicks-off|fetches|rakes|funding-round|round-in|led-|invests-|backs-)/i;
const NOISE_SLUG = /(revenue|profit|loss|losses|acquires|acquisition|stake|ipo|rhp|drhp|ofs|layoff|appoint|elevates|names-|survey|shares|demat|arbitration|claims|buyback|esop|q[1-4]-fy|fy2[5-7]|h1|annual|net-|posts-|crosses|dips|falls|slips|slides|files-|unicorn|plans|eyes|targets|hires|joins|quits|steps-down|fund-close|closes-.*fund|secondary|exit|returns|turns-|swings|widens|narrows|surges|splurges)/i;
const TITLE_NOISE = /\b(ipo|rhp|drhp|ofs|fresh issue|arbitration|claims|acquires|acquisition|merger|merges|stake|buyback|esop|revenue|profit|loss|layoff|layoffs|shut|shuts|first close|final close|fund of funds|venture capital|vc firm|corpus|emerging fund managers|fund managers|cat[- ]?ii|\baif\b|accelerator|incubator|grant|grants|fund[\s-]?[ivx]+|appoints|appointment|naming|valuation mark|delisting|stock|shares|news flash)\b/i;
const RAISE_VERB = /\b(raises|raised|secures|secured|bags|bagged|closes|closed|lands|mops|mints|fetches|rakes|kicks off)\b/i;
const LEAD_ROUND_IN = /\bleads?\b[^.]*?\bround\b[^.]*?\bin\s+(.+)$/i;

// ---------------------------------------------------------------------------
// Article parsing
// ---------------------------------------------------------------------------

const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

function cleanCompanyName(raw) {
  let c = String(raw || '')
    .replace(/^exclusive:\s*/i, '')
    .replace(/^report:\s*/i, '')
    .replace(/\s+/g, ' ')
    .replace(/[.,;:!?'"’]+$/g, '')
    .trim();
  // "Hero Electronix's Tessolve Semiconductor" -> "Tessolve Semiconductor"
  c = c.replace(/^.*[’']s\s+/, '');
  // Strip a leading descriptor phrase before the brand name, e.g.
  // "Enterprise AI CRM startup Superleap" -> "Superleap";
  // "The Pizza Bakery operator Popo Global" -> "Popo Global".
  const m = /^(.*)\b(?:startup|platform|brand|company|firm|operator|maker|chain|app|marketplace|lender|manufacturer|retailer|studio)\b\s+(.+)$/i.exec(c);
  if (m && m[2].trim().length >= 2) c = m[2].trim();
  // Drop residual leading all-lowercase descriptor words ("fintech X", "space-tech X").
  c = c.replace(/^(?:[a-z][a-z0-9&-]*\s+){1,5}(?=[A-Z0-9])/, '');
  c = c.replace(/\s*\(.*$/, '').trim();
  return c;
}

function parseAmountFromTitle(title) {
  // e.g. "$12.5 Mn", "Rs 532 Cr", "$31 million", "Rs 100 Cr ($10.5 million)"
  const usdFirst = /(?:\$|US\$)\s*([\d,.]+)\s*(Mn|M|million|Bn|B|billion|K|k)?/i.exec(title);
  const inrFirst = /(?:Rs\.?|INR)\s*([\d,.]+)\s*(Cr|crore|cr|lakh|million|Mn)/i.exec(title);
  const pick = (m, kind) => {
    const n = Number.parseFloat(String(m[1]).replace(/,/g, ''));
    if (!Number.isFinite(n) || n <= 0) return null;
    const unit = (m[2] || '').toLowerCase();
    if (kind === 'usd') return n * (unit.startsWith('b') ? 1000 : unit === 'k' ? 0.001 : 1);
    // INR
    if (unit === 'crore' || unit === 'cr') return round2(n * USD_M_PER_CRORE);
    if (unit === 'lakh') return round2((n / 100) * USD_M_PER_CRORE);
    if (unit === 'million' || unit === 'mn') return round2(n / 95);
    return null;
  };
  const u = usdFirst ? pick(usdFirst, 'usd') : null;
  const i = inrFirst ? pick(inrFirst, 'inr') : null;
  // If both appear, prefer the USD figure.
  const usdAll = [...title.matchAll(/(?:\$|US\$)\s*([\d,.]+)\s*(Mn|M|million|Bn|B|billion|K|k)/gi)];
  if (usdAll.length) {
    const m = usdAll[0];
    const n = Number.parseFloat(m[1].replace(/,/g, ''));
    const unit = m[2].toLowerCase();
    if (Number.isFinite(n) && n > 0) return n * (unit.startsWith('b') ? 1000 : unit === 'k' ? 0.001 : 1);
  }
  // "Rs X Cr" with no USD figure falls through to the INR branch below.
  return u ?? i;
}

function parseBodyUsd(body) {
  // "Rs 36 crore ($3.7 million)" / "Rs 532 crore (around $56 million)"
  const m = /Rs\.?\s*[\d,.]+\s*(?:crore|cr)\s*\(\s*(?:around|about|nearly|over|approx\.?|approximately|roughly)?\s*(?:US\$|\$)\s*([\d,.]+)\s*(million|mn|Mn|M|billion|bn)\b/i.exec(body);
  if (!m) return null;
  const n = Number.parseFloat(m[1].replace(/,/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  return m[2].toLowerCase().startsWith('b') ? n * 1000 : n;
}

function parseAmountFromBody(body) {
  const m = /(?:raised|raises|secures?|secured|bags?|bagged|closes?|lands?)\s+(?:over\s+|around\s+|about\s+|nearly\s+|a total of\s+|an?\s+)?(?:\$|US\$|Rs\.?|INR)\s*([\d,.]+)\s*(million|mn|Mn|M|billion|bn|Bn|crore|cr|Cr|lakh)/i.exec(body);
  if (!m) return null;
  const n = Number.parseFloat(m[1].replace(/,/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  const u = m[2].toLowerCase();
  if (u.startsWith('b')) return n * 1000;
  if (u === 'crore' || u === 'cr') return round2(n * USD_M_PER_CRORE);
  if (u === 'lakh') return round2((n / 100) * USD_M_PER_CRORE);
  return round2(n);
}

function isFundRaiseTitle(title) {
  // Reject fund/VC raises like "Accel raises $550 Mn India fund" without
  // rejecting deal titles whose investor names contain "Fund".
  return /\b(?:raises?|raised|secures?|secured|closes?|lands?|mops?|mints?|launches?)\b[^.]{0,35}\b(?:fund|corpus)\b/i.test(title);
}

function parseStage(text) {
  const m = /(pre[\s-]?seed|pre[\s-]?series[\s-]?[a-d]|series[\s-]?[a-h]|seed|angel|bridge|debt|pre[\s-]?ipo|strategic|growth|maiden)/i.exec(text);
  if (!m) return '';
  let s = m[1].toLowerCase().replace(/[\s-]+/g, ' ').trim();
  if (s === 'preseed' || s === 'pre seed') s = 'pre seed';
  s = s.replace(/^pre\s*seed$/, 'Pre-Seed');
  s = s.replace(/^pre\s*series\s*([a-d])$/, (_, l) => `Pre-Series ${l.toUpperCase()}`);
  s = s.replace(/^series\s*([a-h])$/, (_, l) => `Series ${l.toUpperCase()}`);
  s = s.replace(/^seed$/, 'Seed').replace(/^angel$/, 'Angel').replace(/^bridge$/, 'Bridge').replace(/^debt$/, 'Debt');
  s = s.replace(/^pre\s*ipo$/, 'Pre-IPO').replace(/^strategic$/, 'Strategic').replace(/^growth$/, 'Growth');
  if (s === 'Maiden') return '';
  return s;
}

function parseCity(text) {
  const m = /\b([A-Z][a-zA-Z]+(?:[- ][A-Z]?[a-zA-Z]+)*)-based\b/.exec(text);
  return m ? m[1].replace(/-/g, ' ').trim() : '';
}

function parseSector(descriptor) {
  let d = String(descriptor || '').trim();
  d = d.replace(/^.*?-based\s+/i, '');
  d = d.replace(/^(?:an?|the)\s+/i, '');
  d = d.replace(/\s*\b(?:startup|platform|company|firm|brand|operator|maker|chain|app|marketplace|lender|manufacturer)\b.*$/i, '');
  d = d.replace(/\s+/g, ' ').trim();
  if (d.length < 2 || d.length > 42) return '';
  return d.charAt(0).toUpperCase() + d.slice(1);
}

function parseArticle({ url, sitemapDate, html }) {
  const rawTitle = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
  const title = decodeHtml(rawTitle).replace(/\s*[|–-]\s*Entrackr.*$/i, '').trim();
  if (!title || TITLE_NOISE.test(title) || isFundRaiseTitle(title)) return null;

  const published = (html.match(/"datePublished":"(\d{4}-\d{2}-\d{2})/) || [])[1] || sitemapDate;
  const text = decodeHtml(html);
  const followIdx = text.indexOf('Follow Us');
  const body = (followIdx >= 0 ? text.slice(followIdx + 9) : text)
    .replace(/^\s*New Update\s+/i, '')
    .replace(/^\s*New Update\b/i, '')
    .slice(0, 900);

  // --- company --------------------------------------------------------------
  let companyRaw = '';
  let descriptorRaw = '';
  const leadM = LEAD_ROUND_IN.exec(title);
  if (leadM && /\bleads?\b/i.test(title)) {
    companyRaw = leadM[1];
  } else {
    const verbM = RAISE_VERB.exec(title);
    if (!verbM) return null;
    const before = title.slice(0, verbM.index).trim();
    // Descriptor phrase = text before the last descriptor keyword ("startup", "platform", ...)
    const descM = /^(.*?)\b(?:startup|platform|brand|company|firm|operator|maker|chain|app|marketplace|lender|manufacturer)\b\s+(.+)$/i.exec(before);
    if (descM) {
      descriptorRaw = descM[1];
      companyRaw = descM[2];
    } else {
      companyRaw = before;
    }
  }
  const company = cleanCompanyName(companyRaw);
  if (!company || company.length < 2 || company.length > 60 || !/[A-Za-z]/.test(company)) return null;

  // --- amount ---------------------------------------------------------------
  let amountM = parseAmountFromTitle(title);
  if (amountM == null) amountM = parseAmountFromBody(body);
  const bodyUsd = parseBodyUsd(body);
  if (bodyUsd != null && (amountM == null || /Rs\.?|INR/i.test(title))) amountM = round2(bodyUsd);
  if (amountM == null || !(amountM > 0) || amountM > 5000) return null;

  // Stage: title first, then body's opening sentence.
  const stage = parseStage(title) || parseStage(body.slice(0, 220));
  // City / sector from title descriptor + opening body.
  const city = parseCity(title) || parseCity(body.slice(0, 320));
  let sector = parseSector(descriptorRaw);
  if (!sector) {
    const opening = body.slice(0, 280);
    const bm =
      /\bbased\s+([A-Za-z][A-Za-z0-9 &/-]{2,40}?)\s+(?:startup|platform|company|firm|brand|operator|maker|lender)\b/i.exec(opening) ||
      /([A-Za-z][A-Za-z0-9 &/-]{2,40}?)\s+(?:startup|platform|company|firm|brand|operator|maker|lender)\b/i.exec(opening);
    if (bm) sector = parseSector(bm[1]);
  }

  return { title, published, company, amountM, series: stage, sector, hq: city, sourceUrl: url };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function curatedCompanies() {
  // Map week label -> list of normalized curated company keys (for dedupe).
  const map = new Map();
  return map;
}

async function main() {
  const curated = JSON.parse(await readFile(CURATED_FILE, 'utf8'));
  const curatedByWeek = curatedCompanies();
  for (const w of curated.weeks) {
    curatedByWeek.set(
      w.label,
      (w.deals || []).map((d) => normCompany(d.company)),
    );
  }
  for (const w of curated.overlapEditions ?? []) {
    // Overlap editions are for Notion-covered weeks; not part of the gap window.
  }

  // Existing cache (incremental). Bump PARSER_VERSION when parsing changes.
  const PARSER_VERSION = 3;
  let cache = { scanned: {}, deals: [] };
  try {
    cache = JSON.parse(await readFile(OUT_FILE, 'utf8'));
    if (!cache.scanned) cache.scanned = {};
    if (!Array.isArray(cache.deals)) cache.deals = [];
    if (!cache.parsed) cache.parsed = {};
    if (cache.meta?.parserVersion !== PARSER_VERSION) cache = { scanned: {}, parsed: {}, deals: [], meta: {} };
  } catch {
    cache = { scanned: {}, parsed: {}, deals: [] };
  }
  cache.scanned = cache.scanned ?? {};
  cache.parsed = cache.parsed ?? {};
  // If a previous run failed before storing parsed results, re-scan everything.
  if (Object.keys(cache.parsed).length === 0) cache.scanned = {};

  // 1. Daily sitemaps for the gap window.
  const dates = [];
  for (let d = WINDOW_START; d <= WINDOW_END; d = isoAddDays(d, 1)) dates.push(d);
  const urls = [];
  let idx = 0;
  const CONC = 6;
  async function sitemapWorker() {
    for (;;) {
      const i = idx++;
      if (i >= dates.length) return;
      const d = dates[i];
      try {
        const xml = await get(`https://entrackr.com/sitemap_${d}.xml`);
        for (const m of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
          const u = m[1].trim();
          if (!/\/(news|snippets|exclusive)\//.test(u)) continue;
          const slug = u.split('/').pop();
          if (!FUND_SLUG.test(slug) || NOISE_SLUG.test(slug)) continue;
          urls.push({ date: d, url: u, slug });
        }
      } catch (err) {
        console.warn(`  sitemap ${d} failed: ${err.message}`);
      }
    }
  }
  await Promise.all(Array.from({ length: CONC }, () => sitemapWorker()));
  // Dedupe sitemap URLs.
  const candidates = [...new Map(urls.map((u) => [u.url, u])).values()];
  console.log(`Sitemaps: ${dates.length} days · candidate funding articles: ${candidates.length}`);

  // 2. Fetch new candidate articles (skip URLs already scanned).
  const toFetch = candidates.filter((c) => !(c.url in cache.scanned));
  console.log(`Fetching ${toFetch.length} new articles (${candidates.length - toFetch.length} cached)...`);
  let fIdx = 0;
  let fetched = 0;
  let parsedCount = 0;
  async function fetchWorker() {
    for (;;) {
      const i = fIdx++;
      if (i >= toFetch.length) return;
      const c = toFetch[i];
      try {
        const html = await get(c.url);
        const parsed = parseArticle({ url: c.url, sitemapDate: c.date, html });
        cache.scanned[c.url] = { date: c.date, parsed: !!parsed };
        if (parsed) {
          const prev = cache.parsed[c.url];
          if (!prev) parsedCount++;
          cache.parsed[c.url] = parsed;
        }
        fetched++;
      } catch (err) {
        console.warn(`  article failed ${c.url}: ${err.message}`);
      }
      if (fetched % 40 === 0) console.log(`  ...${fetched}/${toFetch.length}`);
      await sleep(60);
    }
  }
  await Promise.all(Array.from({ length: 5 }, () => fetchWorker()));

  // 3. Turn all parsed articles (cache + new) into deals for the allowed gap weeks.
  // Allowed weeks: W2 Q2 FY27..W13 Q2 FY27 and W1 Q3 FY27..W12 Q3 FY27.
  const allowedRange = (label) => {
    const m = /^W(\d+) Q(\d) FY(\d+)$/.exec(label);
    if (!m) return false;
    const w = Number(m[1]);
    const q = Number(m[2]);
    const fy = Number(m[3]);
    if (fy !== 27) return false;
    if (q === 2) return w >= 2 && w <= 13;
    if (q === 3) return w >= 1 && w <= 12;
    return false;
  };

  const seenByWeek = new Map();
  const deals = [];
  const skippedCurated = [];
  const parseCache = new Map();

  // Re-parse from scanned entries by keeping parsed results in a separate cache section.
  // (For simplicity we persist parsed results in `cache.parsed`.)
  if (!cache.parsed) cache.parsed = {};
  // Collect parsed objects from new fetches is above only counts; refactor: parsed stored in cache.parsed inside worker.
  // NOTE: workers store into cache.parsed below (kept here for readability).
  const allParsed = Object.values(cache.parsed);

  // Re-fetch any scanned-without-parsed-result URLs is unnecessary; parsed objects are in cache.parsed.
  for (const p of allParsed) {
    const date = p.published || '2026-07-06';
    const monday = mondayOnOrBefore(date);
    const wk = weekLabelForStart(monday);
    if (!allowedRange(wk.label)) continue;
    // Restrict to Jul 6 – Dec 20 window.
    if (monday < '2026-07-06' || monday > '2026-12-14') continue;
    const key = normCompany(p.company);
    if (!seenByWeek.has(wk.label)) seenByWeek.set(wk.label, new Set());
    const seen = seenByWeek.get(wk.label);
    if (seen.has(key)) continue;
    // Skip if the curated weekly-roundup list already has this company for the week.
    const curatedKeys = curatedByWeek.get(wk.label) ?? [];
    const matchCurated = curatedKeys.some((ck) => ck === key || (ck.length >= 4 && key.endsWith(ck)) || (key.length >= 4 && ck.endsWith(key)));
    if (matchCurated) {
      skippedCurated.push(`${wk.label}: ${p.company}`);
      seen.add(key);
      continue;
    }
    seen.add(key);
    const range = weekRangeFor(monday);
    deals.push({
      id: `entrackr:${wk.label}:art-${slugify(p.company)}`,
      weekLabel: wk.label,
      ...wk,
      startDate: range.startDate,
      endDate: range.endDate,
      company: p.company,
      amountM: round2(p.amountM),
      series: p.series || '',
      sector: p.sector || '',
      hq: p.hq || '',
      date: range.startDate,
      sourceUrl: p.sourceUrl,
      sourceTitle: p.title,
      publishedAt: p.published,
    });
  }
  deals.sort((a, b) => a.weekLabel.localeCompare(b.weekLabel) || b.amountM - a.amountM);

  const byWeek = {};
  for (const d of deals) {
    byWeek[d.weekLabel] = byWeek[d.weekLabel] || { deals: 0, amountM: 0 };
    byWeek[d.weekLabel].deals++;
    byWeek[d.weekLabel].amountM = round2(byWeek[d.weekLabel].amountM + d.amountM);
  }

  const output = {
    meta: {
      source: 'Entrackr daily funding articles (news / snippets / exclusive)',
      parserVersion: PARSER_VERSION,
      generatedAt: new Date().toISOString(),
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      candidates: candidates.length,
      scanned: Object.keys(cache.scanned).length,
      parsedArticles: allParsed.length,
      deals: deals.length,
      dealsAmountM: round2(deals.reduce((s, d) => s + d.amountM, 0)),
      byWeek,
    },
    deals,
    scanned: cache.scanned,
    parsed: cache.parsed,
  };

  // Skip rewriting when nothing changed (ignoring generatedAt).
  const stable = (d) => JSON.stringify({ deals: d.deals, scanned: d.scanned, parsed: d.parsed, meta: { ...d.meta, generatedAt: null } });
  let prevOut = null;
  try { prevOut = JSON.parse(await readFile(OUT_FILE, 'utf8')); } catch { prevOut = null; }
  const unchanged = !!prevOut && stable(prevOut) === stable(output);
  if (!unchanged) await writeFile(OUT_FILE, JSON.stringify(output, null, 2), 'utf8');
  console.log('\n================ ENTRACKR ARTICLES AUDIT ================');
  console.log(`Candidates: ${candidates.length} · scanned: ${output.meta.scanned} · parsed deals: ${allParsed.length}`);
  for (const [label, v] of Object.entries(byWeek)) {
    console.log(`  ${label.padEnd(12)} ${String(v.deals).padStart(2)} article deals · $${v.amountM}M`);
  }
  console.log(`Article-derived deals for gap weeks: ${deals.length} · $${output.meta.dealsAmountM}M (${skippedCurated.length} already in curated weekly lists)`);
  console.log(unchanged ? 'No changes to ' + OUT_FILE : `Wrote ${OUT_FILE}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
