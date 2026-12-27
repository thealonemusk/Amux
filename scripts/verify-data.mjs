#!/usr/bin/env node
/**
 * Post-scrape test suite for the unified India funding dataset.
 *
 * Verifies src/data/funding.json (Notion + Entrackr weekly deals merged into
 * one dataset) and src/data/entrackr-gap.json (source-level audit reference for
 * the backfilled weeks). Guards against silent data loss: count/total
 * reconciliation, row integrity, week/date consistency, duplicate detection,
 * balancing-row checks and backfill reconciliation.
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
const units = (d) => (d.unnamedDeals ?? 1);
const isAgg = (d) => d.unnamedDeals != null;
const sumUnits = (rows) => rows.reduce((s, d) => s + units(d), 0);
const sumAmounts = (rows) => round2(rows.reduce((s, d) => s + (typeof d.amountM === 'number' ? d.amountM : 0), 0));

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
  const dealsUnits = sumUnits(deals);
  const dealsSum = sumAmounts(deals);
  const dates = deals.map((d) => d.date).filter(isIsoDate).sort();

  check('meta block present', !!meta && typeof meta === 'object');
  check('weeks array populated', weeks.length > 0, `${weeks.length} weeks`);
  check('deals array populated', deals.length > 0, `${deals.length} rows`);
  check('meta.weekCount matches weeks.length', meta.weekCount === weeks.length, `${meta.weekCount} vs ${weeks.length}`);
  check(
    'meta.dealCount matches weighted deal count (incl. unnamed rounds)',
    meta.dealCount === dealsUnits,
    `${meta.dealCount} vs ${dealsUnits} (rows ${deals.length})`,
  );
  check('meta.dealRows matches deals.length', meta.dealRows === deals.length, `${meta.dealRows} vs ${deals.length}`);
  check('meta.totalAmountM matches sum of deal amounts', Math.abs(dealsSum - (meta.totalAmountM ?? -1)) < 0.05, `${meta.totalAmountM} vs ${dealsSum}`);
  check('meta.dateStart matches earliest deal', meta.dateStart === dates[0], `${meta.dateStart} vs ${dates[0]}`);
  check('meta.dateEnd matches latest deal', meta.dateEnd === dates[dates.length - 1], `${meta.dateEnd} vs ${dates[dates.length - 1]}`);
  check('meta.emptyWeeks array present', Array.isArray(meta.emptyWeeks), `${(meta.emptyWeeks ?? []).length} empty Notion pages`);
  check('meta.emptyWeekCount matches emptyWeeks length', meta.emptyWeekCount === (meta.emptyWeeks ?? []).length, `${meta.emptyWeekCount} vs ${(meta.emptyWeeks ?? []).length}`);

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
    if (!['notion', 'entrackr'].includes(w.source ?? 'notion')) weekErrors++;
    weekById.set(w.id, w);
    weekLabels.add(w.label);
    if (i > 0 && weeks[i - 1].startDate > w.startDate) orderingErrors++;
  });

  check('every week has a unique id/label, valid dates and source', weekErrors === 0, weekErrors ? `${weekErrors} invalid week(s)` : `${weeks.length} weeks ok`);
  check('weeks are sorted chronologically', orderingErrors === 0, orderingErrors ? `${orderingErrors} out-of-order` : 'ok');

  // Notion-covered weeks and Entrackr backfilled weeks must not overlap in dates.
  const notionWeeks = weeks.filter((w) => (w.source ?? 'notion') === 'notion');
  const entrackrWeeks = weeks.filter((w) => w.source === 'entrackr');
  let crossOverlap = 0;
  for (const ew of entrackrWeeks) {
    for (const nw of notionWeeks) {
      if (ew.startDate <= nw.endDate && ew.endDate >= nw.startDate) crossOverlap++;
    }
  }
  check('Notion weeks and backfilled Entrackr weeks do not overlap', crossOverlap === 0, crossOverlap ? `${crossOverlap} overlap(s)` : `${notionWeeks.length} Notion + ${entrackrWeeks.length} backfilled`);

  // -------------------------------------------------------------------------
  // 3. Deal integrity
  // -------------------------------------------------------------------------
  const dealIds = new Set();
  const dealKeys = new Set();
  const dealsByWeek = new Map();
  let dupIds = 0;
  let dupDeals = 0;
  let badDeals = 0;
  let weekLinkErrors = 0;
  let dateOutsideWeek = 0;
  let badSource = 0;
  let badBalancing = 0;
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

    if (!['notion', 'entrackr'].includes(d.source ?? 'notion')) badSource++;
    if (d.unnamedDeals != null && !(Number.isInteger(d.unnamedDeals) && d.unnamedDeals >= 0)) badBalancing++;
    if (isAgg(d) && d.series !== 'Undisclosed') badBalancing++;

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

    if (!dealsByWeek.has(d.weekId)) dealsByWeek.set(d.weekId, []);
    dealsByWeek.get(d.weekId).push(d);
  }

  check('all deal rows have valid required fields', badDeals === 0, badDeals ? `${badDeals} invalid: ${badExamples.join(', ')}` : `${deals.length} rows ok`);
  check('deal ids are unique', dupIds === 0, dupIds ? `${dupIds} duplicate id(s)` : 'ok');
  check('no duplicate deals (same week + company + amount + date)', dupDeals === 0, dupDeals ? `${dupDeals} duplicate(s)` : 'ok');
  check('every deal links to a matching week', weekLinkErrors === 0, weekLinkErrors ? `${weekLinkErrors} mismatch(es)` : 'ok');
  check('every deal date falls inside its week range', dateOutsideWeek === 0, dateOutsideWeek ? `${dateOutsideWeek} outside` : 'ok');
  check('deal source is notion or entrackr', badSource === 0, badSource ? `${badSource} invalid` : 'ok');
  check('balancing rows (unnamedDeals) are well-formed', badBalancing === 0, badBalancing ? `${badBalancing} invalid` : `${deals.filter(isAgg).length} balancing rows`);

  // Per-week counts & totals must equal the deals attributed to that week.
  let weekCountMismatch = 0;
  let weekTotalMismatch = 0;
  for (const w of weeks) {
    const wd = dealsByWeek.get(w.id) ?? [];
    if (sumUnits(wd) !== w.dealCount) weekCountMismatch++;
    if (Math.abs(sumAmounts(wd) - w.totalAmountM) > 0.02) weekTotalMismatch++;
  }
  check('week.dealCount equals deals attributed to it (weighted)', weekCountMismatch === 0, weekCountMismatch ? `${weekCountMismatch} week(s) mismatch` : `${weeks.length} weeks ok`);
  check('week.totalAmountM equals sum of its deals', weekTotalMismatch === 0, weekTotalMismatch ? `${weekTotalMismatch} week(s) mismatch` : `${weeks.length} weeks ok`);

  const orphanWeeks = [...dealsByWeek.keys()].filter((id) => !weekById.has(id));
  check('no deals reference an unknown week', orphanWeeks.length === 0, orphanWeeks.length ? `${orphanWeeks.length} unknown week ids` : 'ok');

  // -------------------------------------------------------------------------
  // 4. Coverage / data-loss audit
  // -------------------------------------------------------------------------
  check('meta.coverage audit block present', !!coverage, coverage ? `generated for ${coverage.totalWeekPages} week pages` : 'missing');
  if (coverage) {
    const ra = coverage.rowAudit ?? {};
    check(
      'coverage: notionWeeks + backfilledWeeks = weeks.length',
      coverage.notionWeeks + coverage.backfilledWeeks === weeks.length && coverage.notionWeeks === notionWeeks.length && coverage.backfilledWeeks === entrackrWeeks.length,
      `${coverage.notionWeeks} + ${coverage.backfilledWeeks} vs ${weeks.length}`,
    );
    check(
      'coverage page accounting: notionWeeks + empty Notion pages = total week pages',
      coverage.notionWeeks + coverage.emptyWeekPages === coverage.totalWeekPages,
      `${coverage.notionWeeks} + ${coverage.emptyWeekPages} vs ${coverage.totalWeekPages}`,
    );
    check(
      'coverage.emptyWeekPages matches emptyWeeks list and meta.emptyWeekCount',
      coverage.emptyWeekPages === (coverage.emptyWeeks ?? []).length && coverage.emptyWeekPages === meta.emptyWeekCount,
      `${coverage.emptyWeekPages} / ${(coverage.emptyWeeks ?? []).length} / ${meta.emptyWeekCount}`,
    );
    check(
      'coverage row accounting: Notion rows = parsed + blank + dup + dropped',
      ra.notionRows === ra.parsedDeals + ra.ignoredBlankRows + ra.duplicates + ra.droppedRows,
      `${ra.notionRows} vs ${ra.parsedDeals} + ${ra.ignoredBlankRows} + ${ra.duplicates} + ${ra.droppedRows}`,
    );
    check('coverage row audit: zero dropped Notion rows', ra.droppedRows === 0, `${ra.droppedRows} dropped`);
    check(
      'coverage row audit: Notion parsed deals match Notion-sourced rows',
      ra.parsedDeals === deals.filter((d) => (d.source ?? 'notion') === 'notion').length,
      `${ra.parsedDeals} vs ${deals.filter((d) => (d.source ?? 'notion') === 'notion').length}`,
    );
    check(
      'coverage row audit: no Notion sizeHint / pagination mismatches',
      Array.isArray(ra.mismatches) && ra.mismatches.length === 0,
      Array.isArray(ra.mismatches) ? `${ra.mismatches.length} mismatch(es)` : 'mismatches missing',
    );

    // Timeline gaps in the merged dataset vs recorded gaps.
    const computedGaps = [];
    for (let i = 1; i < weeks.length; i++) {
      const prev = weeks[i - 1];
      const next = weeks[i];
      const gapDays = Math.round((Date.parse(`${next.startDate}T00:00:00Z`) - Date.parse(`${prev.endDate}T00:00:00Z`)) / 86_400_000);
      if (gapDays > 10) computedGaps.push(`${prev.label}|${next.label}`);
    }
    const recordedGaps = (coverage.gaps ?? []).map((g) => `${g.after}|${g.before}`);
    check(
      'every timeline gap (>10 days) in merged data is recorded in coverage.gaps',
      computedGaps.length === recordedGaps.length && computedGaps.every((g, i) => g === recordedGaps[i]),
      computedGaps.length ? computedGaps.join('; ') : 'none',
    );

    const bf = coverage.backfill ?? {};
    const entrackrDeals = deals.filter((d) => d.source === 'entrackr');
    check(
      'coverage.backfill: backfilled week count matches Entrackr-sourced weeks',
      bf.backfilledWeeks === entrackrWeeks.length,
      `${bf.backfilledWeeks} vs ${entrackrWeeks.length}`,
    );
    check(
      'coverage.backfill: deal count & total match Entrackr-sourced rows',
      bf.deals === sumUnits(entrackrDeals) && Math.abs((bf.totalAmountM ?? -1) - sumAmounts(entrackrDeals)) < 0.05,
      `${bf.deals} deals / $${bf.totalAmountM}M vs ${sumUnits(entrackrDeals)} / $${sumAmounts(entrackrDeals)}M`,
    );
    check(
      'coverage.backfill: named + balancing rows match Entrackr-sourced rows',
      bf.namedRows === entrackrDeals.filter((d) => !isAgg(d)).length && bf.balancingRows === entrackrDeals.filter(isAgg).length,
      `${bf.namedRows} named + ${bf.balancingRows} balancing`,
    );
    check(
      'coverage.backfill: merged-edition extras are accounted for',
      Array.isArray(bf.mergedEditions) && bf.mergedEditions.every((m) => Number.isInteger(m.added) && m.added >= 0),
      (bf.mergedEditions ?? []).map((m) => `${m.label}: +${m.added} (${m.matched} matched)`).join('; ') || 'none',
    );
    const articleRows = entrackrDeals.filter((d) => /:art-/.test(d.id));
    check(
      'coverage.backfill: daily-article deals match coverage stats',
      bf.articleDeals === articleRows.length && Math.abs((bf.articleAmountM ?? -1) - sumAmounts(articleRows)) < 0.05,
      `${bf.articleDeals} article rows / $${bf.articleAmountM}M`,
    );
    const articleOnly = bf.articleOnlyWeeks ?? [];
    const articleWeeks = entrackrWeeks.filter((w) => w.articleOnly);
    check(
      'coverage.backfill: article-only weeks are recorded and valid',
      Array.isArray(articleOnly) &&
        articleOnly.length === articleWeeks.length &&
        articleWeeks.every((w) => articleOnly.includes(w.label) && w.dealCount === (dealsByWeek.get(w.id) ?? []).filter((d) => !isAgg(d)).length) &&
        articleWeeks.every((w) => Math.abs(sumAmounts(dealsByWeek.get(w.id) ?? []) - w.totalAmountM) < 0.02),
      articleOnly.length ? articleOnly.join(', ') : 'none',
    );
  }

  // -------------------------------------------------------------------------
  // 5. Entrackr backfill audit reference (src/data/entrackr-gap.json)
  // -------------------------------------------------------------------------
  check('gap: entrackr-gap.json readable', !!gap, gapReadError ?? `${gap?.months?.length ?? 0} months`);
  if (gap) {
    const gm = gap.meta ?? {};
    const gmonths = Array.isArray(gap.months) ? gap.months : [];
    const gweeks = Array.isArray(gap.weeks) ? gap.weeks : [];

    check('gap: source is Entrackr with source index URL', gm.source === 'Entrackr' && /^https:\/\/entrackr\.com\//.test(gm.sourceIndexUrl ?? ''), gm.sourceIndexUrl ?? '');
    check('gap: fetchedAt is a valid timestamp', !Number.isNaN(Date.parse(gm.fetchedAt ?? '')), gm.fetchedAt ?? '');
    check(
      'gap: 5 monthly reports present (Jul–Nov 2026, sorted)',
      gmonths.length === 5 && gmonths.every((m, i) => m.month === `2026-${String(i + 7).padStart(2, '0')}`),
      gmonths.map((m) => m.month).join(', '),
    );
    let mErr = 0;
    for (const m of gmonths) {
      if (!(m.totalM > 0) || !(m.deals > 0) || !m.label || !/^https:\/\/entrackr\.com\//.test(m.sourceUrl ?? '')) mErr++;
    }
    check('gap: every month has total, deal count and source URL', mErr === 0, mErr ? `${mErr} invalid` : 'ok');
    const mSum = round2(gmonths.reduce((s, m) => s + m.totalM, 0));
    const mDeals = gmonths.reduce((s, m) => s + m.deals, 0);
    check('gap: monthly totals match meta', Math.abs(mSum - (gm.monthsTotalM ?? -1)) < 0.05 && mDeals === gm.monthsDeals, `$${mSum}M · ${mDeals} deals`);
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

    // Weekly backfill reconciliation (gap file ↔ funding.json).
    check('gap: backfill reference has 23 weekly editions', gweeks.length === 23 && gm.weeks === 23, `${gweeks.length} weeks`);
    let wErr = 0;
    let overlapErr = 0;
    let reconcileErr = 0;
    let fundingWeekErr = 0;
    const tolOf = (w) => Math.max(0.75, w.reportedTotalM * 0.01);
    gweeks.forEach((w, i) => {
      if (
        !isIsoDate(w.startDate) || !isIsoDate(w.endDate) || w.startDate > w.endDate ||
        !(w.reportedDeals > 0) || !(w.reportedTotalM > 0) || !/^https:\/\/entrackr\.com\//.test(w.sourceUrl ?? '')
      ) wErr++;
      if (w.startDate < (gm.gapFrom ?? '') || w.endDate > (gm.gapTo ?? '')) wErr++;
      if (i > 0 && w.startDate <= gweeks[i - 1].endDate) overlapErr++;
      const needsRow = w.balancingUnnamedDeals > 0 || w.balancingAmountM > 0;
      if (
        w.weekDealCount !== w.reportedDeals ||
        Math.abs(w.weekTotalM - w.reportedTotalM) > tolOf(w) + 0.01 ||
        w.balancingUnnamedDeals !== Math.max(0, w.reportedDeals - w.extractedNamedDeals) ||
        w.extractedNamedDeals + (needsRow ? 1 : 0) < 1
      ) {
        reconcileErr++;
      }
      const fw = weeks.find((x) => x.source === 'entrackr' && x.label === w.label);
      if (
        !fw || fw.startDate !== w.startDate || fw.endDate !== w.endDate ||
        fw.dealCount !== w.reportedDeals || Math.abs(fw.totalAmountM - w.reportedTotalM) > tolOf(w) + 0.01
      ) {
        fundingWeekErr++;
      } else {
        const rows = dealsByWeek.get(fw.id) ?? [];
        const named = rows.filter((d) => !isAgg(d));
        const bal = rows.filter(isAgg);
        if (named.length !== w.extractedNamedDeals) fundingWeekErr++;
        if (bal.length !== (needsRow ? 1 : 0)) fundingWeekErr++;
        if (bal.length === 1 && bal[0].unnamedDeals !== w.balancingUnnamedDeals) fundingWeekErr++;
      }
    });
    check('gap: weekly reference rows valid, sorted, non-overlapping, inside gap window', wErr === 0 && overlapErr === 0, `${gweeks.length} weeks${wErr ? ` · ${wErr} invalid` : ''}${overlapErr ? ` · ${overlapErr} overlaps` : ''}`);
    check(
      'gap: every backfilled week reconciles to Entrackr reported deals & capital',
      reconcileErr === 0,
      reconcileErr ? `${reconcileErr} week(s) mismatch` : gweeks.map((w) => `${w.label} ${w.weekDealCount}/$${w.weekTotalM}M`).slice(0, 3).join(', ') + ' …',
    );
    check(
      'gap: funding.json backfilled weeks match the audit reference',
      fundingWeekErr === 0,
      fundingWeekErr ? `${fundingWeekErr} week(s) mismatch` : `${gweeks.length} weeks ok`,
    );
    const repSum = round2(gweeks.reduce((s, w) => s + w.reportedTotalM, 0));
    const repDeals = gweeks.reduce((s, w) => s + w.reportedDeals, 0);
    check('gap: weekly reported totals match meta', Math.abs(repSum - (gm.reportedTotalM ?? -1)) < 0.05 && repDeals === gm.reportedDeals, `$${repSum}M · ${repDeals} deals`);
    check(
      'gap: named-deal extraction is within reported counts',
      gweeks.every((w) => w.extractedNamedDeals <= w.reportedDeals && w.extractedNamedDeals >= 0),
      `${gweeks.reduce((s, w) => s + w.extractedNamedDeals, 0)} named deals of ${repDeals} reported`,
    );

    const notionGap = coverage?.notionSourceGap;
    check('gap: window matches the original Notion gap', !!notionGap && notionGap.fromDate === gm.gapFrom && notionGap.toDate === gm.gapTo, notionGap ? `${notionGap.fromDate} – ${notionGap.toDate}` : 'no Notion gap recorded');
    const missing = gm.missingWeeklyEditions ?? [];
    check('gap: unpublished weekly editions are recorded', Array.isArray(missing) && missing.length === 1 && missing[0] === '2026-10-19..2026-10-24', missing.join(', ') || 'none');
    const uncovered = coverage?.uncoveredEmptyWeeks ?? [];
    const articleOnlyList = coverage?.backfill?.articleOnlyWeeks ?? [];
    check(
      'gap: every empty Notion week is covered (reported or article-only)',
      Array.isArray(uncovered) && uncovered.length === 0 && articleOnlyList.includes('W4 Q3 FY27'),
      `uncovered: ${uncovered.join(', ') || 'none'} · article-only: ${articleOnlyList.join(', ') || 'none'}`,
    );
    check(
      'gap: article deals used are within the parsed reference',
      gweeks.every((w) => (w.articleAdded ?? 0) <= w.extractedNamedDeals) && gweeks.some((w) => (w.articleAdded ?? 0) > 0),
      `${gweeks.reduce((sum, w) => sum + (w.articleAdded ?? 0), 0)} article rows added to reported weeks`,
    );
  }

  // -------------------------------------------------------------------------
  // Report
  // -------------------------------------------------------------------------
  const pad = Math.max(...results.map((r) => r.name.length)) + 2;
  console.log('\nDATA TEST REPORT — src/data/funding.json + src/data/entrackr-gap.json');
  console.log('─'.repeat(Math.min(112, pad + 62)));
  for (const r of results) {
    console.log(`${r.pass ? '✓' : '✗'} ${r.name.padEnd(pad)} ${r.detail}`);
  }
  console.log('─'.repeat(Math.min(112, pad + 62)));

  const informational = [];
  if (coverage?.notionSourceGap) {
    const g = coverage.notionSourceGap;
    informational.push(`Original Notion gap: ${g.after} → ${g.before} (${g.fromDate} to ${g.toDate}, ${g.gapDays} days) — backfilled with ${coverage.backfill?.backfilledWeeks ?? 0} Entrackr-backed weeks (${coverage.backfill?.articleOnlyWeeks?.length ?? 0} article-only)`);
  }
  if (coverage?.backfill?.articleOnlyWeeks?.length) {
    informational.push(`Article-only week(s) (no weekly roundup published): ${coverage.backfill.articleOnlyWeeks.join(', ')} — covered by Entrackr daily funding articles`);
  }
  if (coverage?.backfill?.articleDeals) {
    informational.push(`Entrackr daily-article deals merged into gap weeks: ${coverage.backfill.articleDeals} rows · $${coverage.backfill.articleAmountM}M`);
  }
  if (coverage?.rowAudit?.duplicates) {
    informational.push(`Duplicate Notion rows removed: ${coverage.rowAudit.duplicates}`);
  }
  if (gap?.meta) {
    informational.push(
      `Entrackr reference: ${gap.months?.length ?? 0} months ($${((gap.meta.monthsTotalM ?? 0) / 1000).toFixed(2)}B · ${gap.meta.monthsDeals} deals) · ${gap.weeks?.length ?? 0} weekly editions ($${(gap.meta.reportedTotalM ?? 0).toFixed(2)}M · ${gap.meta.reportedDeals} deals reported; ${gap.meta.namedDeals} named deals + balancing rows)`,
    );
  }
  for (const line of informational) console.log(`ℹ ${line}`);
  const backfilled = deals.filter((d) => d.source === 'entrackr');
  console.log(
    `\n${failed === 0 ? 'PASS' : 'FAIL'} — ${results.length - failed}/${results.length} checks passed · ` +
      `${weeks.length} weeks (${weeks.length - entrackrWeeks.length} Notion + ${entrackrWeeks.length} backfilled) · ` +
      `${dealsUnits} deals (${deals.length} rows: ${deals.length - backfilled.length} Notion + ${backfilled.length} Entrackr) · ` +
      `$${dealsSum.toFixed(1)}M`,
  );
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
