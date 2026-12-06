import { useState } from 'react';
import { Empty, ErrorLine, Icon, Loading, Modal, PlatformTag, StatusBadge, statusLabel } from '../components/ui.tsx';
import { api, useAction, useApi } from '../lib/api.ts';
import { PLATFORMS, PLATFORM_LABEL, dollars } from '../lib/format.ts';
import { go } from '../lib/router.ts';
import type { ItemRow, Platform } from '../lib/types.ts';

const FILTERS = ['all', 'active', 'in_window', 'pending_payment', 'sold', 'draft', 'archived'] as const;

export function Inventory() {
  const { data } = useApi<ItemRow[]>('/items');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [importing, setImporting] = useState(false);

  const rows = (data ?? []).filter(
    (i) =>
      (filter === 'all' || i.status === filter) &&
      (!q || `${i.title} ${i.sku} ${i.brand}`.toLowerCase().includes(q.toLowerCase())),
  );

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Inventory</h1>
          <p>One record per item, listed everywhere. Floors and targets are what you take home, after fees.</p>
        </div>
        <div className="row">
          <button onClick={() => setImporting(true)}>Import CSV</button>
          <a className="btn primary" href="#/inventory/new">
            <Icon name="plus" size={16} weight={2.2} />
            New item
          </a>
        </div>
      </div>
      <div className="row wrap" style={{ gap: 10 }}>
        <div className="search" style={{ width: 300, maxWidth: '100%' }}>
          <Icon name="search" size={16} />
          <input placeholder="Search" aria-label="Search title, SKU or brand" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: '100%' }} />
        </div>
        <select value={filter} onChange={(e) => setFilter(e.target.value as (typeof FILTERS)[number])} aria-label="Filter by status">
          {FILTERS.map((f) => (
            <option key={f} value={f}>
              {f === 'all' ? 'All items' : statusLabel(f)}
            </option>
          ))}
        </select>
        <span className="small faint" style={{ marginLeft: 'auto' }}>
          {rows.length} {rows.length === 1 ? 'item' : 'items'}
        </span>
      </div>
      <div className="card table-wrap">
        {!data && <Loading />}
        {data && rows.length === 0 && <Empty>No items match.</Empty>}
        {rows.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>Item</th>
                <th>Status</th>
                <th className="right">Floor</th>
                <th className="right">Target</th>
                <th>Listed on</th>
                <th className="right hide-sm">Offers</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => (
                <tr key={i.id} className="click" onClick={() => go(`/items/${i.id}`)}>
                  <td style={{ maxWidth: 320 }}>
                    <div className="strong ellipsis" style={{ letterSpacing: '-0.012em' }}>
                      {i.title}
                    </div>
                    <div className="tiny faint">{i.sku}</div>
                  </td>
                  <td>
                    <StatusBadge status={i.status} />
                  </td>
                  <td className="right num nowrap muted">{dollars(i.floorNetCents)}</td>
                  <td className="right num nowrap">{dollars(i.targetNetCents)}</td>
                  <td>
                    <div className="row wrap" style={{ gap: '4px 14px' }}>
                      {i.listings.map((l) => (
                        <span key={l.id} className="small nowrap" style={{ opacity: l.status === 'active' ? 1 : 0.45 }} title={l.status}>
                          <PlatformTag p={l.platform} /> <span className="num">{dollars(l.listPriceCents)}</span>
                        </span>
                      ))}
                      {i.listings.length === 0 && <span className="small faint">Not listed</span>}
                    </div>
                  </td>
                  <td className="right hide-sm num">
                    {i.pendingOffers ? <span className="strong" style={{ color: 'var(--accent)' }}>{i.pendingOffers}</span> : <span className="faint">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {importing && <ImportModal onClose={() => setImporting(false)} />}
    </div>
  );
}

interface ImportReport {
  created: number;
  published: number;
  skipped: Array<{ row: number; sku: string; reason: string }>;
  errors: Array<{ row: number; reason: string }>;
}

function ImportModal({ onClose }: { onClose: () => void }) {
  const [csv, setCsv] = useState('');
  const [publishTo, setPublishTo] = useState<Platform[]>([]);
  const [report, setReport] = useState<ImportReport | null>(null);
  const { busy, error, run } = useAction();

  return (
    <Modal title="Import from CSV" onClose={onClose}>
      <div className="stack">
        <p className="small muted">
          Export from Vendoo, List Perfectly or a spreadsheet. Needed columns: <code>sku, title, floor, target</code>. Optional: <code>cogs, brand, size,
          condition, category, description, photo_url, shipping_subsidy, platforms</code> (like <code>ebay|poshmark</code>) and <code>ebay_price</code>-style
          price columns.
        </p>
        <div className="row">
          <button className="small" onClick={async () => setCsv(await (await fetch('/api/import/sample')).text())}>
            Load a sample
          </button>
          <label className="small">
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) setCsv(await f.text());
              }}
            />
          </label>
        </div>
        <textarea rows={8} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder="sku,title,floor,target,..." />
        <div className="row wrap small">
          <span className="muted" style={{ width: '100%' }}>For rows without a platforms column, list on:</span>
          {PLATFORMS.map((p) => (
            <label key={p} className="row" style={{ gap: 8, marginRight: 12 }}>
              <input
                type="checkbox"
                checked={publishTo.includes(p)}
                onChange={(e) => setPublishTo((s) => (e.target.checked ? [...s, p] : s.filter((x) => x !== p)))}
              />
              {PLATFORM_LABEL[p]}
            </label>
          ))}
        </div>
        <ErrorLine error={error} />
        {report && (
          <div className={`callout ${report.errors.length ? 'warn' : 'good'}`}>
            Created {report.created} item{report.created === 1 ? '' : 's'}, {report.published} listing{report.published === 1 ? '' : 's'}.
            {report.skipped.length > 0 && <> Skipped {report.skipped.length} (SKU already exists).</>}
            {report.errors.map((e, i) => (
              <div key={i} className="small">
                Row {e.row}: {e.reason}
              </div>
            ))}
          </div>
        )}
        <div className="row">
          <button className="primary" disabled={busy || !csv.trim()} onClick={() => run(async () => setReport(await api<ImportReport>('/import', { body: { csv, publishTo } })))}>
            {busy ? 'Importing…' : 'Import'}
          </button>
          <button className="ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}
