import { api, useAction } from '../lib/api.ts';
import { PLATFORM_LABEL, bpsPct, clockTime, dollars } from '../lib/format.ts';
import type { WindowWithDetail } from '../lib/types.ts';
import { Countdown, ErrorLine, PlatformTag } from './ui.tsx';

export function WindowCard({ w, now }: { w: WindowWithDetail; now: number }) {
  const { busy, error, run } = useAction();
  const total = w.closesAt - w.openedAt;
  const done = Math.min(1, Math.max(0, (now - w.openedAt) / total));
  const offer = w.offer;
  return (
    <div className="card window-card">
      <div className="row between top" style={{ gap: 16 }}>
        <div className="grow">
          <a href={`#/items/${w.itemId}`} className="strong" style={{ color: 'var(--text)', fontSize: 16, letterSpacing: '-0.015em' }}>
            {w.item?.title ?? `Item ${w.itemId}`}
          </a>
          {offer && (
            <div className="small muted" style={{ marginTop: 4 }}>
              Holding the {PLATFORM_LABEL[offer.platform]} offer of {dollars(offer.amountCents)} from {offer.buyer}
            </div>
          )}
        </div>
        <div className="right">
          <div className="countdown">
            <Countdown to={w.closesAt} now={now} />
          </div>
          <div className="tiny faint">until {clockTime(w.closesAt)}</div>
        </div>
      </div>
      <div className="progress" aria-label="Time elapsed in window">
        <div style={{ width: `${done * 100}%` }} />
      </div>
      <div className="facts">
        <div>
          <div className="k">Offer nets</div>
          <div className="v">{dollars(w.offerNetCents)}</div>
        </div>
        <div>
          <div className="k">To beat it</div>
          <div className="v">{dollars(w.reserveNetCents)}</div>
        </div>
        <div>
          <div className="k">Bump</div>
          <div className="v">+{bpsPct(w.bumpBps)}</div>
        </div>
        <div>
          <div className="k">Outreach</div>
          <div className="v">{w.outreach}</div>
        </div>
      </div>
      {w.prices.length > 0 && (
        <div className="price-ladder">
          {w.prices.map((p) => (
            <Row key={p.listingId} p={p} />
          ))}
        </div>
      )}
      {w.originalWithdrawn && (
        <div className="callout warn">The original buyer withdrew. If nobody beats the reserve, prices go back to normal when the window closes.</div>
      )}
      <ErrorLine error={error} />
      <div className="row wrap">
        {!w.originalWithdrawn && (
          <button className="small" disabled={busy} onClick={() => run(() => api(`/windows/${w.id}/cancel`, { body: { acceptOriginal: true } }))}>
            Accept offer now
          </button>
        )}
        <button className="small ghost danger" disabled={busy} onClick={() => run(() => api(`/windows/${w.id}/cancel`, { body: { acceptOriginal: false } }))}>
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
        {p.mode === 'private' ? `Private offer · ${p.sentCount} sent` : p.grossCents > p.previousPriceCents ? 'Price raised' : `Price drop from ${dollars(p.previousPriceCents)}`}
        {!p.ok && <span className="bad"> · Failed</span>}
      </span>
      <span className="right num strong">{dollars(p.grossCents)}</span>
    </>
  );
}
