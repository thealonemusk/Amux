import { useEffect, useRef, useState } from 'react';
import type { Filters, PeriodGroup, PeriodPreset } from '../lib/data';
import {
  activeFilterCount,
  CITY_OPTIONS,
  fmtCapital,
  fmtDate,
  fmtInt,
  PERIODS,
  SECTOR_OPTIONS,
  STAGE_ORDER,
} from '../lib/data';
import { IconCalendar, IconCheck, IconChevronDown, IconClose, IconSearch } from './Icons';

interface FilterBarProps {
  filters: Filters;
  onChange: (f: Filters) => void;
  period: PeriodPreset;
  resultCount: number;
  resultCapitalM: number;
}

const GROUPS: PeriodGroup[] = ['Recent', 'Fiscal year', 'Quarter'];

interface Option {
  value: string;
  label: string;
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Option[];
}) {
  return (
    <label className="ctl-select">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <IconChevronDown size={14} className="ctl-caret" />
    </label>
  );
}

export function FilterBar({ filters, onChange, period, resultCount, resultCapitalM }: FilterBarProps) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const activeCount = activeFilterCount(filters);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const stageOpts: Option[] = [
    { value: 'all', label: 'All stages' },
    ...STAGE_ORDER.map((s) => ({ value: s, label: s })),
  ];
  const sectorOpts: Option[] = [
    { value: 'all', label: 'All sectors' },
    ...SECTOR_OPTIONS.map((s) => ({ value: s, label: s })),
  ];
  const cityOpts: Option[] = [
    { value: 'all', label: 'All hubs' },
    ...CITY_OPTIONS.map((c) => ({ value: c, label: c === 'Other cities' ? 'Other cities' : c })),
  ];

  return (
    <div className="filter-bar" role="search" aria-label="Dashboard filters">
      <div className="period-wrap" ref={menuRef}>
        <button
          type="button"
          className={`ctl period-btn${filters.periodId !== 'all' ? ' ctl-active' : ''}`}
          onClick={() => setOpen((o) => !o)}
          aria-haspopup="menu"
          aria-expanded={open}
        >
          <IconCalendar size={15} />
          <span>{period.label}</span>
          <IconChevronDown size={14} className="ctl-caret" />
        </button>
        {open && (
          <div className="menu" role="menu" aria-label="Select time period">
            {GROUPS.map((group) => {
              const items = PERIODS.filter((p) => p.group === group);
              if (!items.length) return null;
              return (
                <div key={group} className="menu-group">
                  <div className="menu-group-label">{group}</div>
                  {items.map((p) => {
                    const selected = p.id === filters.periodId;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        className={`menu-item${selected ? ' selected' : ''}`}
                        onClick={() => {
                          onChange({ ...filters, periodId: p.id });
                          setOpen(false);
                        }}
                      >
                        <span className="menu-item-main">
                          <span className="menu-item-label">{p.label}</span>
                          <span className="menu-item-sub">
                            {fmtDate(p.startDate)} – {fmtDate(p.endDate)}
                          </span>
                        </span>
                        {selected && <IconCheck size={15} />}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <FilterSelect
        label="Filter by stage"
        value={filters.stage}
        onChange={(v) => onChange({ ...filters, stage: v })}
        options={stageOpts}
      />
      <FilterSelect
        label="Filter by sector"
        value={filters.sector}
        onChange={(v) => onChange({ ...filters, sector: v })}
        options={sectorOpts}
      />
      <FilterSelect
        label="Filter by headquarters hub"
        value={filters.city}
        onChange={(v) => onChange({ ...filters, city: v })}
        options={cityOpts}
      />

      <div className="ctl-search">
        <IconSearch size={15} className="search-icon" />
        <input
          type="text"
          value={filters.search}
          onChange={(e) => onChange({ ...filters, search: e.target.value })}
          placeholder="Search Indian companies"
          aria-label="Search Indian companies by name"
          spellCheck={false}
          autoComplete="off"
        />
        {filters.search && (
          <button
            type="button"
            className="search-clear"
            onClick={() => onChange({ ...filters, search: '' })}
            aria-label="Clear Indian company search"
          >
            <IconClose size={13} />
          </button>
        )}
      </div>

      {activeCount > 0 && (
        <button
          type="button"
          className="reset-btn"
          onClick={() =>
            onChange({ periodId: 'all', stage: 'all', sector: 'all', city: 'all', search: '' })
          }
        >
          <IconClose size={13} />
          Reset{activeCount > 1 ? ` (${activeCount})` : ''}
        </button>
      )}

      <div className="filter-summary" aria-live="polite">
        <strong>{fmtInt(resultCount)}</strong> Indian {resultCount === 1 ? 'deal' : 'deals'}
        <span className="dot-sep">·</span>
        <strong>{fmtCapital(resultCapitalM)}</strong> deployed
      </div>
    </div>
  );
}
