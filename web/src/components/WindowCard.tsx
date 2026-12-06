import { api, useAction } from '../lib/api.ts';
import { bpsPct, clockTime, dollars } from '../lib/format.ts';
import type { WindowWithDetail } from '../lib/types.ts';
import { Countdown, ErrorLine, PlatformTag } from './ui.tsx';

export function WindowCard({ w, now }: { w: WindowWithDetail; now: number }) {
  const { busy, error, run } = useAction();
  const total = w.closesAt - w.openedAt;
  const done = Math.min(1, Math.max(0, (now - w.openedAt) / total));
  const offer = w.offer;
  return (
    <div className="card window-card">
      <div className="row between top">
        <div className="grow">
          <a href={`#/items/${w.itemId}`} className="strong">
            {w.item?.title ?? `Item ${w.itemId}`}
          </a>
          {offer && (
            <div className="small muted" style={{ marginTop: 2 }}>
              Original: <PlatformTag p={offer.platform} /> {dollars(offer.amountCents)} from {offer.buyer} · nets {dollars(w.offerNetCents)}
            </div>
          )}
        </div>
        <div className="right">
          <div className="countdown">
            <Countdown to={w.closesAt} now={now} />
          </div>
          <div className="tiny faint">closes {clockTime(w.closesAt)}</div>
        </div>
      </div>
      <div className="progress" aria-label="Window progress">
        <div style={{ width: `${done * 100}%` }} />
      </div>
      <div className="row wrap" style={{ gap: 18 }}>
        <div>
          <div className="tiny muted">Reserve (net)</div>
          <div className="strong num" style={{ fontSize: 17 }}>
            {dollars(w.reserveNetCents)}
          </div>
        </div>
        <div>
          <div className="tiny muted">Bump</div>
          <div className="strong num" style={{ fontSize: 17 }}>
            +{bpsPct(w.bumpBps)}
          </div>
        </div>
        <div>
          <div className="tiny muted">Outreach</div>
          <div className="strong" style={{ fontSize: 17 }}>
            {w.outreach}
          </div>
        </div>
      </div>
      {w.prices.length > 0 && (
        <div className="price-ladder">
          <span className="head">Platform</span>
          <span className="head">How</span>
          <span className="head right">Price</span>
          <span className="head right">Reach</span>
          {w.prices.map((p) => (
            <Row key={p.listingId} p={p} />
          ))}
        </div>
      )}
      {w.originalWithdrawn && (
        <div className="callout warn">The original buyer withdrew. If nobody beats the reserve, prices go back to normal at the close.</div>
      )}
      <ErrorLine error={error} />
      <div className="row wrap">
        {!w.originalWithdrawn && (
          <button
            className="small"
            disabled={busy}
            onClick={() => run(() => api(`/windows/${w.id}/cancel`, { body: { acceptOriginal: true } }))}
          >
            Accept original now
          </button>
        )}
        <button className="small ghost" disabled={busy} onClick={() => run(() => api(`/windows/${w.id}/cancel`, { body: { acceptOriginal: false } }))}>
          Cancel window
        </button>
      </div>
    </div>
  );
}

function Row({ p }: { p: WindowWithDetail['prices'][number] }) {
  return (
    <>
      <PlatformTag p={p.platform} />
      <span className="small muted">
        {p.mode === 'private' ? 'Private offer to likers' : p.grossCents > p.previousPriceCents ? 'Price raised' : 'Public price drop'}
        {!p.ok && <span className="bad"> · failed</span>}
      </span>
      <span className="right num strong">{dollars(p.grossCents)}</span>
      <span className="right small muted num">{p.mode === 'private' ? `${p.sentCount} sent` : `was ${dollars(p.previousPriceCents)}`}</span>
    </>
  );
}
