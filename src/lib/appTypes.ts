import type { Deal, Filters, PeriodPreset, Summary } from './data';

export type ViewId = 'overview' | 'deals' | 'weekly' | 'sectors' | 'companies';

export interface ViewProps {
  filters: Filters;
  setFilters: (f: Filters) => void;
  period: PeriodPreset;
  scopeDeals: Deal[];
  priorDeals: Deal[] | null;
  scopeSummary: Summary;
  priorSummary: Summary | null;
  goTo: (view: ViewId) => void;
  openWeek: (weekId: string) => void;
}

export const VIEW_META: Record<ViewId, { label: string; title: string }> = {
  overview: { label: 'Overview', title: 'Overview' },
  deals: { label: 'Deal book', title: 'Deal book' },
  weekly: { label: 'Weekly pulse', title: 'Weekly pulse' },
  sectors: { label: 'Sector intelligence', title: 'Sector intelligence' },
  companies: { label: 'Company tracker', title: 'Company tracker' },
};
