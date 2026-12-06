import { Empty, Loading, PlatformTag, StatusBadge } from '../components/ui.tsx';
import { WindowCard } from '../components/WindowCard.tsx';
import { useApi } from '../lib/api.ts';
import { bpsPct, dateTime, dollars, duration, signedDollars } from '../lib/format.ts';
import { useServerNow } from '../lib/live.ts';
import type { WindowWithDetail } from '../lib/types.ts';

export function Windows() {
  const { data } = useApi<WindowWithDetail[]>('/windows');
  const now = useServerNow();
  if (!data) return <Loading />;
  const open = data.filter((w) => w.status === 'open');
  const closed = data.filter((w) => w.status !== 'open');

  return (
    <div className="stack loose">
      <div className="page-head">
        <div>
          <h1>Bidding windows</h1>
          <p className="muted">Each window holds an offer as a reserve price while your other listings try to beat it.</p>
        </div>
      </div>

      <section>
        <div className="section-title">
          <h2>Open now</h2>
        </div>
        {open.length === 0 ? (
          <div className="card">
            <Empty>No windows open.</Empty>
          </div>
        ) : (
          <div className="grid cols-2">
            {open.map((w) => (
              <WindowCard key={w.id} w={w} now={now} />
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h2>History</h2>
          <span className="small muted">{closed.length} closed</span>
        </div>
        {closed.length === 0 ? (
          <Empty>Closed windows show up here with their outcome.</Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Original offer</th>
                  <th className="right">Reserve</th>
                  <th>Outcome</th>
                  <th className="right">Final net</th>
                  <th className="right">Lift</th>
                  <th>Opened</th>
                  <th className="right">Length</th>
                </tr>
              </thead>
              <tbody>
                {closed.map((w) => (
                  <tr key={w.id} className="click" onClick={() => (location.hash = `#/items/${w.itemId}`)} title={w.note}>
                    <td className="ellipsis" style={{ maxWidth: 240 }}>
                      {w.item?.title}
                    </td>
                    <td className="nowrap">
                      {w.offer && <PlatformTag p={w.offer.platform} />} <span className="num">{dollars(w.offerNetCents)}</span>
                    </td>
                    <td className="right num">
                      {dollars(w.reserveNetCents)} <span className="tiny faint">+{bpsPct(w.bumpBps)}</span>
                    </td>
                    <td>
                      <StatusBadge status={w.status} />
                    </td>
                    <td className="right num">{dollars(w.outcomeNetCents)}</td>
                    <td className={`right num strong ${(w.liftCents ?? 0) > 0 ? 'good' : ''}`}>{w.liftCents === null ? '—' : signedDollars(w.liftCents)}</td>
                    <td className="small muted nowrap">{dateTime(w.openedAt)}</td>
                    <td className="right small muted nowrap">{duration((w.closedAt ?? now) - w.openedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
