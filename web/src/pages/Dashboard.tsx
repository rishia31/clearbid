import { Empty, Icon, Loading, Metric, NumericText, PlatformTag } from '../components/ui.tsx';
import { WindowCard } from '../components/WindowCard.tsx';
import { useApi } from '../lib/api.ts';
import { ago, dollars, pct, signedDollars } from '../lib/format.ts';
import { useServerNow } from '../lib/live.ts';
import type { DashboardData } from '../lib/types.ts';

export function Dashboard() {
  const { data, error } = useApi<DashboardData>('/dashboard');
  const now = useServerNow();
  if (error) return <div className="callout bad">{error}</div>;
  if (!data) return <Loading />;
  const m = data.metrics;
  const live = (data.counts.active ?? 0) + (data.counts.in_window ?? 0) + (data.counts.pending_payment ?? 0);
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

  return (
    <div className="stack loose">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <div className="small strong faint" style={{ textTransform: 'uppercase', letterSpacing: '0.01em' }}>
            {new Date(now).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
          </div>
          <h1 style={{ marginTop: 2 }}>Summary</h1>
        </div>
      </div>

      {data.pendingOffers > 0 && (
        <a className="banner" href="#/offers">
          <span className="glyph">
            <Icon name="tray" size={20} weight={2} />
          </span>
          <span className="grow">
            <span className="strong" style={{ display: 'block', fontSize: 16 }}>
              {plural(data.pendingOffers, 'offer')} waiting
            </span>
            <span className="small muted">Sorted by what you'd take home. Shop one around or decide before it expires.</span>
          </span>
          <Icon name="chevron" size={16} weight={2} />
        </a>
      )}

      <section>
        <div className="section-title">
          <h2>Bidding windows</h2>
          <span className="small faint">{m.windowsClosed ? `${plural(m.windowsClosed, 'window')} closed` : 'None closed yet'}</span>
        </div>
        <div className="card hero">
          <Metric label="Extra earned" value={m.totalLiftCents ? signedDollars(m.totalLiftCents) : dollars(0)} hint="Net above the offers you shopped" tone={m.totalLiftCents > 0 ? 'good' : undefined} />
          <Metric label="Beat rate" value={pct(m.beatRate)} hint="Windows where a better buyer came" />
          <Metric label="Average lift" value={m.avgLiftCents === null ? '—' : signedDollars(m.avgLiftCents)} hint="Per closed window" />
          <Metric label="Profit" value={dollars(m.profitCents)} hint={`${plural(m.salesCount, 'sale')} · ${dollars(m.netCents)} net`} />
        </div>
      </section>

      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <section>
          <div className="section-title">
            <h2>Health</h2>
          </div>
          <div className="list">
            <Row label="Double-sells" value={String(m.doubleSells)} tone={m.doubleSells ? 'bad' : 'good'} />
            <Row label="Delist speed" value={m.avgDelistLatencyMs === null ? '—' : `${Math.round(m.avgDelistLatencyMs)} ms`} />
            <Row label="Offers lost in a window" value={pct(m.lostOfferRate)} tone={m.lostOfferRate ? 'bad' : undefined} />
            <Row label="Offers you shopped around" value={pct(m.tapRate)} />
          </div>
        </section>
        <section>
          <div className="section-title">
            <h2>Inventory</h2>
            <a href="#/inventory">Show all</a>
          </div>
          <div className="list">
            <Row label="Live" value={String(live)} href="#/inventory" />
            <Row label="In a window" value={String(data.counts.in_window ?? 0)} href="#/windows" />
            <Row label="Awaiting payment" value={String(data.counts.pending_payment ?? 0)} href="#/inventory" />
            <Row label="Sold" value={String(data.counts.sold ?? 0)} href="#/inventory" />
          </div>
        </section>
      </div>

      <section>
        <div className="section-title">
          <h2>Open windows</h2>
          <a href="#/windows">Show all</a>
        </div>
        {data.openWindows.length === 0 ? (
          <div className="card">
            <Empty>No windows open. When an offer clears your floor, tap Shop it to see if another platform can beat it.</Empty>
          </div>
        ) : (
          <div className="grid cols-2">
            {data.openWindows.map((w) => (
              <WindowCard key={w.id} w={w} now={now} />
            ))}
          </div>
        )}
      </section>

      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <section>
          <div className="section-title">
            <h2>Recent sales</h2>
          </div>
          <div className="list">
            {data.recentSales.length === 0 && <Empty>No sales yet.</Empty>}
            {data.recentSales.map((s) => (
              <a key={s.id} className="list-row" href={`#/items/${s.itemId}`}>
                <span className="label">
                  <span className="strong ellipsis" style={{ display: 'block' }}>
                    {s.item?.title}
                  </span>
                  <span className="small muted row" style={{ gap: 6 }}>
                    <PlatformTag p={s.platform} /> · {ago(s.soldAt, now)}
                    {s.status === 'conflict' && <span className="bad strong"> · Double-sell</span>}
                  </span>
                </span>
                <span className="right num">
                  <span className="strong" style={{ display: 'block' }}>
                    {dollars(s.netCents)}
                  </span>
                  <span className="tiny faint">of {dollars(s.grossCents)}</span>
                </span>
                <span className="chev">
                  <Icon name="chevron" size={14} weight={2} />
                </span>
              </a>
            ))}
          </div>
        </section>
        <section>
          <div className="section-title">
            <h2>Activity</h2>
            <a href="#/activity">Show all</a>
          </div>
          <div className="card" style={{ padding: '4px 20px' }}>
            {data.events.length === 0 && <Empty>Quiet so far.</Empty>}
            {data.events.map((e) => (
              <div key={e.id} className="feed-item">
                <span className="when">{ago(e.ts, now)}</span>
                <span>{e.itemId ? <a href={`#/items/${e.itemId}`}>{e.message}</a> : e.message}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function Row({ label, value, tone, href }: { label: string; value: string; tone?: 'good' | 'bad'; href?: string }) {
  const inner = (
    <>
      <span className="label">{label}</span>
      <span className={`value ${tone ?? ''}`}>
        <NumericText value={value} />
      </span>
      {href && (
        <span className="chev">
          <Icon name="chevron" size={14} weight={2} />
        </span>
      )}
    </>
  );
  return href ? (
    <a className="list-row" href={href}>
      {inner}
    </a>
  ) : (
    <div className="list-row">{inner}</div>
  );
}
