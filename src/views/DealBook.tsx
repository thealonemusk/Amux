import type { ViewProps } from '../lib/appTypes';
import { dealsToCsv, downloadCsv, fmtCapital, fmtDate, fmtInt } from '../lib/data';
import { DealTable } from '../components/DealTable';
import { IconDownload } from '../components/Icons';

export default function DealBook({ filters, period, scopeDeals, scopeSummary }: ViewProps) {
  const exportCsv = () => {
    const slug = filters.periodId.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    downloadCsv(`amux-india-deal-book-${slug}.csv`, dealsToCsv(scopeDeals));
  };

  return (
    <div className="view">
      <div className="page-head">
        <div>
          <h1>India Deal Book</h1>
          <p className="page-sub">
            Every Indian startup funding transaction in the current selection
            <span className="dot-sep">·</span>
            {fmtDate(period.startDate)} – {fmtDate(period.endDate)}
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={exportCsv} disabled={!scopeDeals.length}>
            <IconDownload size={15} />
            Export CSV
          </button>
        </div>
      </div>

      <section className="card">
        <div className="card-head">
          <div className="card-head-text">
            <h2 className="card-title">Indian startup transactions</h2>
            <p className="card-sub">
              {fmtInt(scopeSummary.count)} deals
              <span className="dot-sep">·</span>
              {fmtCapital(scopeSummary.totalM)} disclosed capital
              <span className="dot-sep">·</span>
              {fmtInt(scopeSummary.priced)} priced rounds
            </p>
          </div>
        </div>
        <div className="card-body flush">
          <DealTable deals={scopeDeals} pageSize={25} />
        </div>
      </section>
    </div>
  );
}
