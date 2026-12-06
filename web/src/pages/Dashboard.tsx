import { Empty, Loading, PlatformTag, Stat } from '../components/ui.tsx';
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

  return (
    <div className="stack loose">
      <div className="page-head">
        <div>
          <h1>Every offer becomes a floor</h1>
          <p className="muted">
            {live} live item{live === 1 ? '' : 's'} · {data.pendingOffers} offer{data.pendingOffers === 1 ? '' : 's'} waiting · {data.openWindows.length} window
            {data.openWindows.length === 1 ? '' : 's'} open
          </p>
        </div>
        {data.pendingOffers > 0 && (
          <a className="btn primary" href="#/offers" style={{ textDecoration: 'none', color: undefined }}>
            Review {data.pendingOffers} offer{data.pendingOffers === 1 ? '' : 's'} →
          </a>
        )}
      </div>

      <section>
        <div className="section-title">
          <h2>Is the bidding window paying off?</h2>
          <span className="small faint">{m.windowsClosed} closed window{m.windowsClosed === 1 ? '' : 's'}</span>
        </div>
        <div className="grid stats">
          <Stat label="Beat rate" value={pct(m.beatRate)} hint="Windows where a better buyer appeared" />
          <Stat label="Net lift per window" value={m.avgLiftCents === null ? '—' : signedDollars(m.avgLiftCents)} hint="Average gain over the original offer" tone={m.avgLiftCents && m.avgLiftCents > 0 ? 'good' : undefined} />
          <Stat label="Extra net earned" value={signedDollars(m.totalLiftCents)} hint="Sum of lift across windows" tone={m.totalLiftCents > 0 ? 'good' : undefined} />
          <Stat label="Lost-offer rate" value={pct(m.lostOfferRate)} hint="Original buyer walked, nobody beat it" tone={m.lostOfferRate ? 'bad' : undefined} />
          <Stat label="Tap rate" value={pct(m.tapRate)} hint="Eligible offers you shopped around" />
          <Stat label="Double-sells" value={m.doubleSells} hint="Target: 0" tone={m.doubleSells ? 'bad' : 'good'} />
          <Stat label="Delist speed" value={m.avgDelistLatencyMs === null ? '—' : `${Math.round(m.avgDelistLatencyMs)} ms`} hint="Sale to delisted everywhere" />
          <Stat label="Profit" value={dollars(m.profitCents)} hint={`${m.salesCount} sale${m.salesCount === 1 ? '' : 's'}, ${dollars(m.netCents)} net`} />
        </div>
      </section>

      <section>
        <div className="section-title">
          <h2>Open windows</h2>
          <a href="#/windows" className="small">
            All windows
          </a>
        </div>
        {data.openWindows.length === 0 ? (
          <div className="card">
            <Empty>No windows open. When an offer meets your floor, tap “Shop it” to see if another platform can beat it.</Empty>
          </div>
        ) : (
          <div className="grid cols-2">
            {data.openWindows.map((w) => (
              <WindowCard key={w.id} w={w} now={now} />
            ))}
          </div>
        )}
      </section>

      <div className="grid cols-2">
        <section className="card">
          <div className="card-head">
            <h2>Recent sales</h2>
          </div>
          {data.recentSales.length === 0 ? (
            <Empty>No sales yet.</Empty>
          ) : (
            <div className="table-wrap">
              <table>
                <tbody>
                  {data.recentSales.map((s) => (
                    <tr key={s.id} className="click" onClick={() => (location.hash = `#/items/${s.itemId}`)}>
                      <td>
                        <div className="ellipsis strong" style={{ maxWidth: 260 }}>
                          {s.item?.title}
                        </div>
                        <div className="tiny muted">
                          <PlatformTag p={s.platform} /> · {ago(s.soldAt, now)}
                          {s.status === 'conflict' && <span className="bad strong"> · double-sell</span>}
                        </div>
                      </td>
                      <td className="right num">
                        <div className="strong">{dollars(s.netCents)}</div>
                        <div className="tiny muted">of {dollars(s.grossCents)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="card">
          <div className="card-head">
            <h2>Activity</h2>
            <a href="#/activity" className="small">
              Everything
            </a>
          </div>
          <div className="card-body">
            {data.events.length === 0 && <Empty>Quiet so far.</Empty>}
            {data.events.map((e) => (
              <div key={e.id} className="feed-item">
                <span className="tiny faint">{ago(e.ts, now)}</span>
                <span>
                  {e.itemId ? (
                    <a href={`#/items/${e.itemId}`} style={{ color: 'inherit' }}>
                      {e.message}
                    </a>
                  ) : (
                    e.message
                  )}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
