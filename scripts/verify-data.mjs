#!/usr/bin/env node
/**
 * Post-scrape test suite for src/data/funding.json.
 *
 * Guards against silent data loss in the India funding dataset: count
 * reconciliation, row-level schema integrity, week/date consistency, duplicate
 * detection and source-coverage audit checks.
 *
 * Usage: node scripts/verify-data.mjs   (or: npm run test:data)
 * Exit code 0 = all checks passed, 1 = at least one failed.
 */

import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_FILE = resolve(__dirname, '../src/data/funding.json');
const GAP_FILE = resolve(__dirname, '../src/data/entrackr-gap.json');

const results = [];
let failed = 0;

function check(name, condition, detail = '') {
  const pass = Boolean(condition);
  results.push({ name, pass, detail });
  if (!pass) failed += 1;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isIsoDate = (s) => typeof s === 'string' && ISO_DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const round2 = (n) => Number(n.toFixed(2));

async function main() {
  let data;
  try {
    data = JSON.parse(await readFile(DATA_FILE, 'utf8'));
  } catch (err) {
    console.error(`✗ Could not read/parse ${DATA_FILE}: ${err.message}`);
    process.exit(1);
  }

  const meta = data.meta ?? {};
  const weeks = Array.isArray(data.weeks) ? data.weeks : [];
  const deals = Array.isArray(data.deals) ? data.deals : [];
  const coverage = meta.coverage ?? null;

  let gap = null;
  let gapReadError = null;
  try {
    gap = JSON.parse(await readFile(GAP_FILE, 'utf8'));
  } catch (err) {
    gapReadError = err.message;
  }

  // -------------------------------------------------------------------------
  // 1. Meta & top-level reconciliation
  // -------------------------------------------------------------------------
  check('meta block present', !!meta && typeof meta === 'object');
  check('weeks array populated', weeks.length > 0, `${weeks.length} weeks`);
  check('deals array populated', deals.length > 0, `${deals.length} deals`);
  check('meta.weekCount matches weeks.length', meta.weekCount === weeks.length, `${meta.weekCount} vs ${weeks.length}`);
  check('meta.dealCount matches deals.length', meta.dealCount === deals.length, `${meta.dealCount} vs ${deals.length}`);

  const dealSum = round2(deals.reduce((s, d) => s + (typeof d.amountM === 'number' ? d.amountM : 0), 0));
  check(
    'meta.totalAmountM matches sum of deal amounts',
    Math.abs(dealSum - (meta.totalAmountM ?? -1)) < 0.05,
    `${meta.totalAmountM} vs ${dealSum}`,
  );
  const dates = deals.map((d) => d.date).filter(isIsoDate).sort();
  check('meta.dateStart matches earliest deal', meta.dateStart === dates[0], `${meta.dateStart} vs ${dates[0]}`);
  check('meta.dateEnd matches latest deal', meta.dateEnd === dates[dates.length - 1], `${meta.dateEnd} vs ${dates[dates.length - 1]}`);

  check('meta.emptyWeeks array present', Array.isArray(meta.emptyWeeks), `${(meta.emptyWeeks ?? []).length} empty weeks`);
  check(
    'meta.emptyWeekCount matches emptyWeeks length',
    meta.emptyWeekCount === (meta.emptyWeeks ?? []).length,
    `${meta.emptyWeekCount} vs ${(meta.emptyWeeks ?? []).length}`,
  );

  // -------------------------------------------------------------------------
  // 2. Week integrity
  // -------------------------------------------------------------------------
  const weekById = new Map();
  const weekLabels = new Set();
  let weekErrors = 0;
  let orderingErrors = 0;

  weeks.forEach((w, i) => {
    if (!w.id || weekById.has(w.id)) weekErrors++;
    if (!w.label || weekLabels.has(w.label)) weekErrors++;
    if (!isIsoDate(w.startDate) || !isIsoDate(w.endDate) || w.startDate > w.endDate) weekErrors++;
    if (!Number.isInteger(w.dealCount) || w.dealCount <= 0) weekErrors++;
    if (!Number.isFinite(w.totalAmountM) || w.totalAmountM < 0) weekErrors++;
    weekById.set(w.id, w);
    weekLabels.add(w.label);
    if (i > 0 && weeks[i - 1].startDate > w.startDate) orderingErrors++;
  });

  check('every week has a unique id/label and valid dates', weekErrors === 0, weekErrors ? `${weekErrors} invalid week(s)` : `${weeks.length} weeks ok`);
  check('weeks are sorted chronologically', orderingErrors === 0, orderingErrors ? `${orderingErrors} out-of-order` : 'ok');

  // -------------------------------------------------------------------------
  // 3. Deal integrity
  // -------------------------------------------------------------------------
  const dealIds = new Set();
  const dealKeys = new Set();
  const weekCounts = new Map();
  const weekTotals = new Map();
  let dupIds = 0;
  let dupDeals = 0;
  let badDeals = 0;
  let weekLinkErrors = 0;
  let dateOutsideWeek = 0;
  const badExamples = [];

  for (const d of deals) {
    let ok = true;
    if (!d.id || typeof d.id !== 'string') ok = false;
    else if (dealIds.has(d.id)) dupIds++;
    else dealIds.add(d.id);

    if (!d.company || typeof d.company !== 'string') ok = false;
    if (!isIsoDate(d.date)) ok = false;
    if (!(d.amountM == null || (typeof d.amountM === 'number' && Number.isFinite(d.amountM) && d.amountM > 0))) ok = false;
    if (typeof d.week !== 'string' || typeof d.weekId !== 'string') ok = false;
    if (!ok) {
      badDeals++;
      if (badExamples.length < 5) badExamples.push(d.id || d.company || '(unknown)');
      continue;
    }

    const w = weekById.get(d.weekId);
    if (!w || w.label !== d.week || w.quarter !== d.quarter || w.fy !== d.fy || w.weekNum !== d.weekNum) {
      weekLinkErrors++;
      if (badExamples.length < 5) badExamples.push(`${d.company}: week link mismatch`);
    } else if (d.date < w.startDate || d.date > w.endDate) {
      dateOutsideWeek++;
    }

    const key = `${d.weekId}|${d.company.toLowerCase()}|${d.amountM}|${d.date}`;
    if (dealKeys.has(key)) dupDeals++;
    else dealKeys.add(key);

    weekCounts.set(d.weekId, (weekCounts.get(d.weekId) ?? 0) + 1);
    weekTotals.set(d.weekId, (weekTotals.get(d.weekId) ?? 0) + (d.amountM ?? 0));
  }

  check('all deals have valid required fields', badDeals === 0, badDeals ? `${badDeals} invalid: ${badExamples.join(', ')}` : `${deals.length} deals ok`);
  check('deal ids are unique', dupIds === 0, dupIds ? `${dupIds} duplicate id(s)` : 'ok');
  check('no duplicate deals (same week + company + amount + date)', dupDeals === 0, dupDeals ? `${dupDeals} duplicate(s)` : 'ok');
  check('every deal links to a matching week', weekLinkErrors === 0, weekLinkErrors ? `${weekLinkErrors} mismatch(es)` : 'ok');
  check('every deal date falls inside its week range', dateOutsideWeek === 0, dateOutsideWeek ? `${dateOutsideWeek} outside` : 'ok');

  // Per-week totals must equal the deals attributed to that week.
  let weekCountMismatch = 0;
  let weekTotalMismatch = 0;
  for (const w of weeks) {
    const c = weekCounts.get(w.id) ?? 0;
    if (c !== w.dealCount) weekCountMismatch++;
    const total = round2(weekTotals.get(w.id) ?? 0);
    if (Math.abs(total - w.totalAmountM) > 0.02) weekTotalMismatch++;
  }
  check('week.dealCount equals deals attributed to it', weekCountMismatch === 0, weekCountMismatch ? `${weekCountMismatch} week(s) mismatch` : `${weeks.length} weeks ok`);
  check('week.totalAmountM equals sum of its deals', weekTotalMismatch === 0, weekTotalMismatch ? `${weekTotalMismatch} week(s) mismatch` : `${weeks.length} weeks ok`);

  const orphanWeeks = [...weekCounts.keys()].filter((id) => !weekById.has(id));
  check('no deals reference an unknown week', orphanWeeks.length === 0, orphanWeeks.length ? `${orphanWeeks.length} unknown week ids` : 'ok');

  // Company hyperlinks (from the hyperlink on Notion's "Company" cell)
  const badUrls = deals.filter((d) => d.companyUrl && !/^https?:\/\//i.test(d.companyUrl)).length;
  const withUrl = deals.filter((d) => d.companyUrl).length;
  const urlCoverage = withUrl / Math.max(1, deals.length);
  check('company URLs are valid http(s) links', badUrls === 0, badUrls ? `${badUrls} invalid` : `${withUrl}/${deals.length} deals linked`);
  check('company website link coverage >= 98%', urlCoverage >= 0.98, `${(urlCoverage * 100).toFixed(1)}%`);
  // Normalise for comparison: ignore scheme, www., query/hash and trailing slash.
  const normUrl = (u) =>
    u
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .replace(/[?#].*$/, '')
      .replace(/\/+$/, '');
  const urlsByCompany = new Map();
  for (const d of deals) {
    const k = d.company.toLowerCase();
    if (!urlsByCompany.has(k)) urlsByCompany.set(k, new Set());
    if (d.companyUrl) urlsByCompany.get(k).add(normUrl(d.companyUrl));
  }
  let missingSiblingLinks = 0;
  for (const d of deals) {
    const set = urlsByCompany.get(d.company.toLowerCase());
    if (set.size >= 1 && !d.companyUrl) missingSiblingLinks++;
  }
  const urlVariantCompanies = [...urlsByCompany.entries()].filter(([, set]) => set.size > 1).length;
  check(
    'company links propagated to every row of the same company',
    missingSiblingLinks === 0,
    missingSiblingLinks ? `${missingSiblingLinks} rows missing a sibling link` : `${urlVariantCompanies} companies link differently across Notion weeks (kept as authored)`,
  );

  // -------------------------------------------------------------------------
  // 4. Coverage / data-loss audit
  // -------------------------------------------------------------------------
  check('meta.coverage audit block present', !!coverage, coverage ? `generated for ${coverage.totalWeekPages} week pages` : 'missing');
  if (coverage) {
    const ra = coverage.rowAudit ?? {};
    check(
      'coverage page accounting: active + empty = total week pages',
      coverage.activeWeeks + coverage.emptyWeekPages === coverage.totalWeekPages,
      `${coverage.activeWeeks} + ${coverage.emptyWeekPages} vs ${coverage.totalWeekPages}`,
    );
    check(
      'coverage.emptyWeekPages matches emptyWeeks list',
      coverage.emptyWeekPages === (coverage.emptyWeeks ?? []).length && coverage.emptyWeekPages === meta.emptyWeekCount,
      `${coverage.emptyWeekPages} / ${(coverage.emptyWeeks ?? []).length} / ${meta.emptyWeekCount}`,
    );
    check(
      'coverage row accounting: Notion rows = parsed + blank + dup + dropped',
      ra.notionRows === ra.parsedDeals + ra.ignoredBlankRows + ra.duplicates + ra.droppedRows,
      `${ra.notionRows} vs ${ra.parsedDeals} + ${ra.ignoredBlankRows} + ${ra.duplicates} + ${ra.droppedRows}`,
    );
    check('coverage row audit: zero dropped rows', ra.droppedRows === 0, `${ra.droppedRows} dropped`);
    check('coverage row audit: parsed deals equals deals written', ra.parsedDeals === deals.length, `${ra.parsedDeals} vs ${deals.length}`);
    check(
      'coverage row audit: no Notion sizeHint / pagination mismatches',
      Array.isArray(ra.mismatches) && ra.mismatches.length === 0,
      Array.isArray(ra.mismatches) ? `${ra.mismatches.length} mismatch(es)` : 'mismatches missing',
    );
    check(
      'coverage row audit: duplicate removals are documented',
      ra.duplicates === (ra.duplicateDetails ?? []).length || ra.duplicates === 0,
      `${ra.duplicates} duplicate(s) removed`,
    );

    // Gaps between consecutive deal-bearing weeks must be fully recorded.
    const computedGaps = [];
    for (let i = 1; i < weeks.length; i++) {
      const prev = weeks[i - 1];
      const next = weeks[i];
      const gapDays = Math.round(
        (Date.parse(`${next.startDate}T00:00:00Z`) - Date.parse(`${prev.endDate}T00:00:00Z`)) / 86_400_000,
      );
      if (gapDays > 10) computedGaps.push(`${prev.label}|${next.label}`);
    }
    const recordedGaps = (coverage.gaps ?? []).map((g) => `${g.after}|${g.before}`);
    check(
      'every timeline gap (>10 days) is recorded in coverage.gaps',
      computedGaps.length === recordedGaps.length && computedGaps.every((g, i) => g === recordedGaps[i]),
      computedGaps.length ? computedGaps.join('; ') : 'none',
    );
    for (const g of coverage.gaps ?? []) {
      check(
        `gap ${g.after} → ${g.before} dates are coherent`,
        isIsoDate(g.fromDate) && isIsoDate(g.toDate) && g.fromDate <= g.toDate && g.gapDays > 10,
        `${g.fromDate} – ${g.toDate}, ${g.gapDays} days, ${g.emptyWeeks} empty week(s)`,
      );
    }
  }

  // -------------------------------------------------------------------------
  // 5. Entrackr gap backfill (src/data/entrackr-gap.json)
  // -------------------------------------------------------------------------
  check('gap: entrackr-gap.json readable', !!gap, gapReadError ?? `${gap?.months?.length ?? 0} months`);
  if (gap) {
    const gm = gap.meta ?? {};
    const gmonths = Array.isArray(gap.months) ? gap.months : [];
    const gweeks = Array.isArray(gap.weeks) ? gap.weeks : [];
    check('gap: source is Entrackr with source index URL', gm.source === 'Entrackr' && /^https:\/\/entrackr\.com\//.test(gm.sourceIndexUrl ?? ''), gm.sourceIndexUrl ?? '');
    check('gap: fetchedAt is a valid timestamp', !Number.isNaN(Date.parse(gm.fetchedAt ?? '')), gm.fetchedAt ?? '');
    check(
      'gap: 5 months present (Jul–Nov 2026, sorted)',
      gmonths.length === 5 && gmonths.every((m, i) => m.month === `2026-${String(i + 7).padStart(2, '0')}`),
      gmonths.map((m) => m.month).join(', '),
    );
    let mErr = 0;
    for (const m of gmonths) {
      if (!(m.totalM > 0) || !(m.deals > 0) || !m.label || !/^https:\/\/entrackr\.com\//.test(m.sourceUrl ?? '')) mErr++;
    }
    check('gap: every month has total, deal count and Entrackr source URL', mErr === 0, mErr ? `${mErr} invalid` : 'ok');
    const mSum = round2(gmonths.reduce((s, m) => s + m.totalM, 0));
    const mDeals = gmonths.reduce((s, m) => s + m.deals, 0);
    check('gap: month totals match meta', Math.abs(mSum - (gm.monthsTotalM ?? -1)) < 0.05 && mDeals === gm.monthsDeals, `$${mSum}M · ${mDeals} deals`);
    let splitErr = 0;
    for (const m of gmonths) {
      if (m.growthM != null && m.earlyM != null && Math.abs(m.growthM + m.earlyM - m.totalM) > 0.5) splitErr++;
    }
    check('gap: growth + early splits reconcile to month totals where published', splitErr === 0, splitErr ? `${splitErr} mismatch(es)` : 'ok');
    const sep = gmonths.find((m) => m.month === '2026-09');
    const jul = gmonths.find((m) => m.month === '2026-07');
    const aug = gmonths.find((m) => m.month === '2026-08');
    const q3 = sep?.q3;
    check(
      'gap: September is derived from the Q3 report and reconciles',
      !!sep?.derived && !!jul && !!aug && !!q3 &&
        Math.abs(q3.totalM - jul.totalM - aug.totalM - sep.totalM) < 0.05 &&
        q3.deals - jul.deals - aug.deals === sep.deals,
      sep ? `Sep $${sep.totalM}M · ${sep.deals} deals (Q3 − Jul − Aug)` : 'missing',
    );
    let wErr = 0;
    let overlapErr = 0;
    gweeks.forEach((w, i) => {
      if (
        !isIsoDate(w.startDate) || !isIsoDate(w.endDate) || w.startDate > w.endDate ||
        !(w.totalM > 0) || !(w.deals > 0) || !/^https:\/\/entrackr\.com\//.test(w.sourceUrl ?? '')
      ) wErr++;
      if (w.startDate < (gm.gapFrom ?? '') || w.endDate > (gm.gapTo ?? '')) wErr++;
      if (i > 0 && w.startDate <= gweeks[i - 1].endDate) overlapErr++;
    });
    check(
      'gap: weekly editions valid, sorted, non-overlapping and inside the gap window',
      wErr === 0 && overlapErr === 0 && gweeks.length === gm.weeklyEditions,
      `${gweeks.length} weeks${wErr ? ` · ${wErr} invalid` : ''}${overlapErr ? ` · ${overlapErr} overlaps` : ''}`,
    );
    const wSum = round2(gweeks.reduce((s, w) => s + w.totalM, 0));
    const wDeals = gweeks.reduce((s, w) => s + w.deals, 0);
    check('gap: weekly totals match meta', Math.abs(wSum - (gm.weeksTotalM ?? -1)) < 0.05 && wDeals === gm.weeksDeals, `$${wSum}M · ${wDeals} deals`);
    const notionOverlaps = gweeks.filter((g) => weeks.some((w) => g.startDate <= w.endDate && g.endDate >= w.startDate));
    check('gap: Entrackr weeks do not overlap Notion weeks (no double counting)', notionOverlaps.length === 0, notionOverlaps.length ? `${notionOverlaps.length} overlap(s)` : 'ok');
    const notionGap = coverage?.gaps?.[0];
    check('gap: window matches the Notion coverage gap', !!notionGap && notionGap.fromDate === gm.gapFrom && notionGap.toDate === gm.gapTo, notionGap ? `${notionGap.fromDate} – ${notionGap.toDate}` : 'no Notion gap');
    const missing = gm.missingWeeklyEditions ?? [];
    check('gap: unpublished weekly editions are recorded', Array.isArray(missing) && missing.length >= 1 && missing.every((x) => /^\d{4}-\d{2}-\d{2}\.\.\d{4}-\d{2}-\d{2}$/.test(x)), missing.join(', ') || 'none');
  }

  // -------------------------------------------------------------------------
  // Report
  // -------------------------------------------------------------------------
  const pad = Math.max(...results.map((r) => r.name.length)) + 2;
  console.log('\nDATA TEST REPORT — src/data/funding.json + src/data/entrackr-gap.json');
  console.log('─'.repeat(Math.min(100, pad + 58)));
  for (const r of results) {
    console.log(`${r.pass ? '✓' : '✗'} ${r.name.padEnd(pad)} ${r.detail}`);
  }
  console.log('─'.repeat(Math.min(100, pad + 58)));

  const informational = [];
  if (coverage) {
    if (coverage.gaps?.length) {
      for (const g of coverage.gaps) {
        informational.push(`Source gap: ${g.after} → ${g.before} (${g.fromDate} to ${g.toDate}, ${g.gapDays} days; ${g.emptyWeeks} empty week pages in Notion)`);
      }
    }
    if (coverage.missingWeekNumbers?.length) {
      informational.push(
        `Missing week numbers in source: ${coverage.missingWeekNumbers.map((q) => `${q.quarter} W${q.missing.join(', W')}`).join('; ')}`,
      );
    }
    if (coverage.rowAudit?.duplicates) {
      informational.push(`Duplicate Notion rows removed: ${coverage.rowAudit.duplicates}`);
    }
  }
  if (gap?.meta) {
    informational.push(
      `Entrackr gap backfill: ${gap.months?.length ?? 0} months ($${(gap.meta.monthsTotalM / 1000).toFixed(2)}B · ${gap.meta.monthsDeals} deals) + ${gap.weeks?.length ?? 0} weekly editions (no edition ${gap.meta.missingWeeklyEditions?.join(', ') || 'missing'})`,
    );
  }
  for (const line of informational) console.log(`ℹ ${line}`);
  console.log(
    `\n${failed === 0 ? 'PASS' : 'FAIL'} — ${results.length - failed}/${results.length} checks passed · ` +
      `${weeks.length} weeks · ${deals.length} deals · $${(meta.totalAmountM ?? 0).toFixed(1)}M`,
  );
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
