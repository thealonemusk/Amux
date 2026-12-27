import { useEffect, useMemo, useState } from 'react';
import {
  applyFilters,
  DATA_GAPS,
  DEALS,
  DEFAULT_FILTERS,
  fmtDateTime,
  fmtDate,
  fmtInt,
  getPeriod,
  META,
  summarize,
  WEEKS,
} from './lib/data';
import type { Filters } from './lib/data';
import { VIEW_META } from './lib/appTypes';
import type { ViewId, ViewProps } from './lib/appTypes';
import { FilterBar } from './components/FilterBar';
import { BrandMark, IconInfo, IconMoon, IconNotion, IconSun } from './components/Icons';
import Overview from './views/Overview';
import DealBook from './views/DealBook';
import WeeklyPulse from './views/WeeklyPulse';
import Sectors from './views/Sectors';
import Companies from './views/Companies';

const NAV: ViewId[] = ['overview', 'deals', 'weekly', 'sectors', 'companies'];

type Theme = 'light' | 'dark';

function initialTheme(): Theme {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

export default function App() {
  const [view, setView] = useState<ViewId>('overview');
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [selectedWeekId, setSelectedWeekId] = useState<string | null>(
    () => WEEKS[WEEKS.length - 1]?.id ?? null,
  );
  const [theme, setTheme] = useState<Theme>(initialTheme);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('amux-theme', theme);
    } catch {
      /* storage unavailable — theme still applies for the session */
    }
  }, [theme]);

  const period = useMemo(() => getPeriod(filters.periodId), [filters.periodId]);
  const scopeDeals = useMemo(() => applyFilters(DEALS, filters, period.weekIds), [filters, period]);
  const priorDeals = useMemo(
    () => (period.priorWeekIds ? applyFilters(DEALS, filters, period.priorWeekIds) : null),
    [filters, period],
  );
  const scopeSummary = useMemo(() => summarize(scopeDeals), [scopeDeals]);
  const priorSummary = useMemo(() => (priorDeals ? summarize(priorDeals) : null), [priorDeals]);

  const selectView = (next: ViewId) => {
    setView(next);
    window.scrollTo({ top: 0 });
  };

  const openWeek = (weekId: string) => {
    setSelectedWeekId(weekId);
    setView('weekly');
    window.scrollTo({ top: 0 });
  };

  const viewProps: ViewProps = {
    filters,
    setFilters,
    period,
    scopeDeals,
    priorDeals,
    scopeSummary,
    priorSummary,
    goTo: selectView,
    openWeek,
  };

  const snapshotDate = fmtDateTime(META.generatedAt);
  // Show the source-coverage note whenever the selected period touches a gap.
  const activeGaps = DATA_GAPS.filter(
    (g) => period.startDate <= g.toDate && period.endDate >= g.fromDate,
  );

  return (
    <div className="plane">
      <div className="shell">
        <header className="app-header">
          <button
            type="button"
            className="brand-pill"
            onClick={() => selectView('overview')}
            aria-label="Amux — India Venture Funding Monitor, go to overview"
          >
            <BrandMark size={32} />
            <span className="brand-word">Amux</span>
            <span className="brand-india">India</span>
          </button>

          <nav className="nav-pills" aria-label="Primary">
            {NAV.map((id) => (
              <button
                key={id}
                type="button"
                className={`nav-pill${view === id ? ' active' : ''}`}
                aria-current={view === id ? 'page' : undefined}
                onClick={() => selectView(id)}
              >
                {VIEW_META[id].label}
              </button>
            ))}
          </nav>

          <div className="header-actions">
            <span
              className="sync-pill"
              title={`Static snapshot generated ${snapshotDate}. India startup funding data refreshes automatically twice a week from the Notion source.`}
            >
              <span className="sync-dot" aria-hidden="true" />
              Snapshot {snapshotDate}
            </span>
            <a
              className="round-btn"
              href={META.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open Notion data source"
              title="Open Notion data source"
            >
              <IconNotion size={17} />
            </a>
            <button
              type="button"
              className="round-btn"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
              title="Toggle light / dark theme"
            >
              {theme === 'light' ? <IconMoon size={17} /> : <IconSun size={17} />}
            </button>
          </div>
        </header>

        <FilterBar
          filters={filters}
          onChange={setFilters}
          period={period}
          resultCount={scopeSummary.count}
          resultCapitalM={scopeSummary.totalM}
        />

        {activeGaps.length > 0 && (
          <div className="data-note" role="note">
            <IconInfo size={15} />
            <span>
              <strong>Source coverage gap:</strong>{' '}
              {activeGaps.map((g, i) => (
                <span key={g.fromDate}>
                  {i > 0 ? ' ' : ''}
                  {g.emptyWeeks} weekly pages in the Notion source are empty ({fmtDate(g.fromDate)} –{' '}
                  {fmtDate(g.toDate)}). Monthly totals for Jul–Nov 2026 are backfilled from
                  Entrackr reports (see the coverage card); deal-level rows for the gap are not
                  published.
                </span>
              ))}
            </span>
          </div>
        )}

        <main className="content" id="main">
          {view === 'overview' && <Overview {...viewProps} />}
          {view === 'deals' && <DealBook {...viewProps} />}
          {view === 'weekly' && (
            <WeeklyPulse
              {...viewProps}
              selectedWeekId={selectedWeekId}
              onSelectWeek={setSelectedWeekId}
            />
          )}
          {view === 'sectors' && <Sectors {...viewProps} />}
          {view === 'companies' && <Companies {...viewProps} />}
        </main>

        <footer className="page-footer">
          <span>
            <strong>Amux</strong> — India&apos;s venture funding monitor · Source:{' '}
            <a href={META.sourceUrl} target="_blank" rel="noopener noreferrer">
              Weekly Funding Updates
            </a>{' '}
            (Notion) · {fmtInt(META.dealCount)} Indian startup deals across {fmtInt(META.weekCount)}{' '}
            active weeks · {META.emptyWeekCount} empty/incomplete weeks in source excluded
          </span>
        </footer>
      </div>
    </div>
  );
}
