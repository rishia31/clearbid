import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { Badge, Countdown, Drawer, Empty, ErrorLine, Field, Icon, Loading, MoneyInput, NetBar, NumericText, PlatformTag, Segmented, StatusBadge } from '../components/ui.tsx';
import { api, useAction, useApi } from '../lib/api.ts';
import { bpsPct, clockTime, dollars, minutesLabel, signedDollars } from '../lib/format.ts';
import { useServerNow } from '../lib/live.ts';
import { go } from '../lib/router.ts';
import type { Breakdown, InboxOffer, Item, Offer, OfferDetail, OutreachMode, SettingsData, WindowPlan } from '../lib/types.ts';

type Tab = 'inbox' | 'all';

export function Offers({ selectedId }: { selectedId: number | null }) {
  const [tab, setTab] = useState<Tab>('inbox');
  const inbox = useApi<InboxOffer[]>('/offers');
  const all = useApi<Array<Offer & { item: Item }>>(tab === 'all' ? '/offers?view=all' : null, [tab]);
  const now = useServerNow();

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Offers</h1>
          <p>Sorted by what you'd actually take home, then by how soon they expire.</p>
        </div>
        <Segmented
          label="Show"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'inbox', label: `Waiting${inbox.data?.length ? ` · ${inbox.data.length}` : ''}` },
            { value: 'all', label: 'All' },
          ]}
        />
      </div>

      {tab === 'inbox' && (
        <div className="list">
          {!inbox.data && <Loading />}
          {inbox.data?.length === 0 && <Empty>No offers waiting. You can send some from the Simulator.</Empty>}
          {inbox.data?.map((o) => (
            <InboxRow key={o.id} o={o} now={now} selected={o.id === selectedId} />
          ))}
        </div>
      )}

      {tab === 'all' && (
        <div className="card table-wrap">
          {!all.data && <Loading />}
          {all.data && (
            <table>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Platform</th>
                  <th className="right">Offer</th>
                  <th className="right">Net</th>
                  <th>Buyer</th>
                  <th>Status</th>
                  <th>Received</th>
                </tr>
              </thead>
              <tbody>
                {all.data.map((o) => (
                  <tr key={o.id} className="click" onClick={() => go(`/offers/${o.id}`)}>
                    <td className="ellipsis" style={{ maxWidth: 280 }}>
                      {o.item?.title}
                    </td>
                    <td>
                      <PlatformTag p={o.platform} />
                    </td>
                    <td className="right num">{dollars(o.amountCents)}</td>
                    <td className="right num strong">{dollars(o.netCents)}</td>
                    <td className="small">{o.buyer}</td>
                    <td>
                      <StatusBadge status={o.status} />
                    </td>
                    <td className="small muted nowrap">{clockTime(o.receivedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {selectedId !== null && <OfferDrawer id={selectedId} onClose={() => go('/offers')} />}
    </div>
  );
}

function InboxRow({ o, now, selected }: { o: InboxOffer; now: number; selected: boolean }) {
  const p = o.plan;
  let verdict: { tone: 'good' | 'warn' | 'bad' | 'accent' | 'info'; text: string };
  if (o.item.status === 'in_window') verdict = { tone: 'accent', text: 'Window open' };
  else if (o.netCents < o.item.floorNetCents) verdict = { tone: 'bad', text: 'Below your floor' };
  else if (o.netCents >= o.item.targetNetCents) verdict = { tone: 'good', text: 'Meets your target' };
  else if (p.eligible) verdict = { tone: 'accent', text: `Shop it: others must net ${dollars(p.reserveNetCents)} within ${minutesLabel(p.windowMinutes)}` };
  else verdict = { tone: 'warn', text: 'Above your floor' };
  return (
    <div className={`offer-row ${selected ? 'selected' : ''}`} onClick={() => go(`/offers/${o.id}`)}>
      <div className="stack tight" style={{ minWidth: 0, gap: 3 }}>
        <div className="title ellipsis">{o.item.title}</div>
        <div className="small muted">
          <PlatformTag p={o.platform} />
          <span style={{ margin: '0 6px' }}>·</span>
          {o.buyer}, expires in <Countdown to={o.expiresAt} now={now} />
          {o.round > 1 && <>, round {o.round}</>}
        </div>
        <div style={{ marginTop: 3 }}>
          <Badge tone={verdict.tone}>{verdict.text}</Badge>
        </div>
      </div>
      <div className="right">
        <div className="offer-amount">{dollars(o.netCents)}</div>
        <div className="tiny faint">from {dollars(o.amountCents)}</div>
      </div>
      <span className="faint">
        <Icon name="chevron" size={14} weight={2} />
      </span>
    </div>
  );
}

function OfferDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const { data, error } = useApi<OfferDetail>(`/offers/${id}`, [id]);
  return (
    <Drawer
      onClose={onClose}
      title={
        data ? (
          <div className="row wrap" style={{ gap: 10 }}>
            <strong style={{ fontSize: 16, letterSpacing: '-0.01em' }}>
              {dollars(data.offer.amountCents)} offer on <PlatformTag p={data.offer.platform} />
            </strong>
            <StatusBadge status={data.offer.status} />
          </div>
        ) : (
          'Offer'
        )
      }
    >
      {error && <div className="callout bad">{error}</div>}
      {!data && !error && <Loading />}
      {data && <OfferPanel d={data} />}
    </Drawer>
  );
}

function OfferPanel({ d }: { d: OfferDetail }) {
  const { offer, item, breakdown } = d;
  const now = useServerNow();
  const pending = offer.status === 'pending';

  return (
    <>
      <div>
        <a href={`#/items/${item.id}`} style={{ color: 'var(--text)', fontSize: 22, fontWeight: 700, letterSpacing: '0.009em', lineHeight: 1.2, display: 'block' }}>
          {item.title}
        </a>
        <div className="small muted" style={{ marginTop: 4 }}>
          From {offer.buyer}
          {offer.round > 1 ? ` (round ${offer.round})` : ''} · received {clockTime(offer.receivedAt)}
          {pending && (
            <>
              {' '}
              · expires in <Countdown to={offer.expiresAt} now={now} />
            </>
          )}
        </div>
      </div>

      <section className="card">
        <div className="card-pad stack" style={{ gap: 16 }}>
          <div>
            <div className="small muted">You'd take home</div>
            <div className="num" style={{ fontSize: 40, fontWeight: 700, letterSpacing: '0.004em', lineHeight: 1.1, fontFamily: 'var(--font-display)' }}>
              <NumericText value={dollars(breakdown.netCents)} />
            </div>
          </div>
          <NetBar gross={breakdown.grossCents} fees={breakdown.totalFeesCents} shipping={breakdown.shippingSubsidyCents} />
        </div>
        <div style={{ borderTop: '1px solid var(--sep)' }}>
          <div className="list-row">
            <span className="label">Your floor</span>
            <span className="value">{dollars(item.floorNetCents)}</span>
            <span className={`num small ${breakdown.netCents >= item.floorNetCents ? 'good' : 'bad'}`} style={{ width: 70, textAlign: 'right' }}>
              {signedDollars(breakdown.netCents - item.floorNetCents)}
            </span>
          </div>
          <div className="list-row">
            <span className="label">Your target</span>
            <span className="value">{dollars(item.targetNetCents)}</span>
            <span className={`num small ${breakdown.netCents >= item.targetNetCents ? 'good' : 'faint'}`} style={{ width: 70, textAlign: 'right' }}>
              {signedDollars(breakdown.netCents - item.targetNetCents)}
            </span>
          </div>
          <div className="list-row">
            <span className="label">Profit after cost</span>
            <span className="value strong" style={{ color: 'var(--text)' }}>
              {dollars(breakdown.netCents - item.cogsCents)}
            </span>
            <span style={{ width: 70 }} />
          </div>
        </div>
      </section>

      {pending && <ShopItAround offer={offer} item={item} />}

      {pending && <OfferActions offer={offer} item={item} breakdown={breakdown} />}

      {d.window && (
        <section className="card card-pad stack tight">
          <div className="row between">
            <h3>Bidding window</h3>
            <StatusBadge status={d.window.status} />
          </div>
          <div className="small muted">
            Reserve {dollars(d.window.reserveNetCents)} net (+{bpsPct(d.window.bumpBps)}), {clockTime(d.window.openedAt)} to {clockTime(d.window.closesAt)}.
            {d.window.liftCents !== null && <> Lift {signedDollars(d.window.liftCents)}.</>}
          </div>
          {d.window.note && <div className="small">{d.window.note}</div>}
          <a href="#/windows" className="small">
            See windows
          </a>
        </section>
      )}

      {d.history.length > 0 && (
        <section className="card">
          <div className="card-head">
            <h2>Other offers on this item</h2>
          </div>
          <div className="table-wrap">
            <table>
              <tbody>
                {d.history.map((o) => (
                  <tr key={o.id} className="click" onClick={() => go(`/offers/${o.id}`)}>
                    <td>
                      <PlatformTag p={o.platform} />
                    </td>
                    <td className="num">{dollars(o.amountCents)}</td>
                    <td className="num strong">{dollars(o.netCents)}</td>
                    <td>
                      <StatusBadge status={o.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

function ShopItAround({ offer, item }: { offer: Offer; item: Item }) {
  const settings = useApi<SettingsData>('/settings');
  const [minutes, setMinutes] = useState<number | null>(null);
  const [bumpText, setBumpText] = useState('');
  const [outreach, setOutreach] = useState<OutreachMode | null>(null);
  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (minutes !== null) p.set('windowMinutes', String(minutes));
    const bump = Number(bumpText);
    if (bumpText && Number.isFinite(bump)) p.set('bumpBps', String(Math.round(bump * 100)));
    if (outreach) p.set('outreach', outreach);
    return p.toString();
  }, [minutes, bumpText, outreach]);
  const [debouncedQs, setDebouncedQs] = useState(qs);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQs(qs), 200);
    return () => clearTimeout(t);
  }, [qs]);
  const { data: plan } = useApi<WindowPlan>(`/offers/${offer.id}/plan?${debouncedQs}`, [debouncedQs]);
  const { busy, error, run } = useAction();

  if (!plan) return null;
  if (item.status === 'in_window' && offer.windowId !== null) {
    return (
      <section className="callout info">
        <strong>On hold while its window runs.</strong> If another platform beats it, that sale wins. If not, ClearBid accepts this
        offer when the window closes. You can accept it now to end the window early.
      </section>
    );
  }
  if (!plan.eligible) {
    return (
      <section className="callout">
        <strong>Can't shop this one around.</strong> {plan.reason}
      </section>
    );
  }
  const minMin = settings.data?.settings.windowMinMinutes ?? 10;
  const minBump = (settings.data?.settings.minBumpBps ?? 500) / 100;
  const shownMinutes = minutes ?? plan.windowMinutes;

  return (
    <section className="card">
      <div className="card-head" style={{ display: 'block' }}>
        <h2>Shop it around</h2>
        <div className="small muted" style={{ marginTop: 4 }}>
          For {minutesLabel(plan.windowMinutes)}, another platform has to net you at least{' '}
          <strong style={{ color: 'var(--text)' }}>
            <NumericText value={dollars(plan.reserveNetCents)} />
          </strong>. If none does, you take this offer.
        </div>
      </div>
      <div className="card-body stack">
        <div className="form-grid">
          <Field label={`Window: ${minutesLabel(shownMinutes)}`} help={`up to ${minutesLabel(plan.maxWindowMinutes)}`}>
            <input
              type="range"
              min={minMin}
              max={Math.max(minMin, plan.maxWindowMinutes)}
              step={5}
              value={shownMinutes}
              onChange={(e) => setMinutes(Number(e.target.value))}
              style={{ '--p': `${((shownMinutes - minMin) / Math.max(1, plan.maxWindowMinutes - minMin)) * 100}%` } as CSSProperties}
            />
          </Field>
          <Field label="Bump over this offer" help={`min ${minBump}%`}>
            <div className="row">
              <input
                style={{ width: 90 }}
                inputMode="decimal"
                placeholder={(plan.bumpBps / 100).toFixed(1)}
                value={bumpText}
                onChange={(e) => setBumpText(e.target.value)}
              />
              <span className="muted">%</span>
            </div>
          </Field>
          <Field label="Outreach">
            <Segmented
              label="Outreach"
              value={outreach ?? plan.outreach}
              onChange={setOutreach}
              options={[
                { value: 'private', label: 'Private' },
                { value: 'public', label: 'Public' },
                { value: 'both', label: 'Both' },
              ]}
            />
          </Field>
        </div>
        <div className="table-wrap" style={{ margin: '0 -20px' }}>
          <table>
            <thead>
              <tr>
                <th>Platform</th>
                <th className="right">Now</th>
                <th className="right">During window</th>
                <th className="right">You keep</th>
                <th>How</th>
              </tr>
            </thead>
            <tbody>
              {plan.prices.map((p) => (
                <tr key={p.listingId}>
                  <td>
                    <PlatformTag p={p.platform} />
                    <div className="tiny faint">{p.likers} {p.likers === 1 ? 'liker' : 'likers'}</div>
                  </td>
                  <td className="right num muted">{dollars(p.currentCents)}</td>
                  <td className="right num strong">
                    <NumericText value={dollars(p.grossCents)} />
                  </td>
                  <td className="right num">
                    <NumericText value={dollars(p.netCents)} />
                  </td>
                  <td className="tiny muted" style={{ minWidth: 120, lineHeight: 1.35 }}>
                    {p.note}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ErrorLine error={error} />
        <button
          className="primary big"
          style={{ width: '100%' }}
          disabled={busy}
          onClick={() =>
            run(() =>
              api(`/offers/${offer.id}/shop`, {
                body: {
                  windowMinutes: minutes ?? undefined,
                  bumpBps: bumpText ? Math.round(Number(bumpText) * 100) : undefined,
                  outreach: outreach ?? undefined,
                },
              }),
            )
          }
        >
          {busy ? 'Opening window…' : `Shop it for ${minutesLabel(shownMinutes)}`}
        </button>
        <div className="tiny faint" style={{ textAlign: 'center' }}>
          The offer stays on hold until the window closes. Nothing is ever priced below your {dollars(item.floorNetCents)} floor.
        </div>
      </div>
    </section>
  );
}

function OfferActions({ offer, item, breakdown }: { offer: Offer; item: Item; breakdown: Breakdown }) {
  const { busy, error, run } = useAction();
  const { data: plan } = useApi<WindowPlan>(`/offers/${offer.id}/plan`, [offer.id]);
  const [counter, setCounter] = useState<number | null>(null);
  const suggested = plan?.counterSuggestionCents ?? null;
  const amount = counter ?? suggested;
  const { data: quote } = useApi<Array<Breakdown & { platform: string }>>(
    amount ? `/calc?grossCents=${amount}&subsidyCents=${item.shippingSubsidyCents}` : null,
    [amount],
  );
  const counterNet = quote?.find((q) => q.platform === offer.platform)?.netCents;
  const belowFloor = breakdown.netCents < item.floorNetCents;
  const isWindowReserve = item.status === 'in_window' && offer.windowId !== null;

  return (
    <section className="card card-pad stack">
      <h2 style={{ fontSize: 17 }}>Or decide now</h2>
      <div className="row wrap">
        <button
          className={plan && !plan.eligible && !belowFloor ? 'primary' : ''}
          disabled={busy || belowFloor}
          title={belowFloor ? 'Below your floor' : undefined}
          onClick={() => run(() => api(`/offers/${offer.id}/accept`, { body: {} }))}
        >
          Accept {dollars(offer.amountCents)}
        </button>
        <button className="danger" disabled={busy} onClick={() => run(() => api(`/offers/${offer.id}/decline`, { body: {} }))}>
          Decline
        </button>
      </div>
      {belowFloor && <div className="small bad">Accepting is blocked: this nets less than your {dollars(item.floorNetCents)} floor.</div>}
      {!isWindowReserve && (
        <div className="row wrap top">
          <Field label="Counter at" help={suggested ? `suggested ${dollars(suggested)}` : undefined}>
            <MoneyInput cents={amount} onChange={setCounter} />
          </Field>
          <div className="stack tight" style={{ paddingTop: 22 }}>
            <button disabled={busy || !amount} onClick={() => amount && run(() => api(`/offers/${offer.id}/counter`, { body: { amountCents: amount } }))}>
              Send counter
            </button>
          </div>
          {counterNet !== undefined && (
            <div className="small" style={{ paddingTop: 30 }}>
              nets{' '}
              <strong className={counterNet < item.floorNetCents ? 'bad' : ''}>{dollars(counterNet)}</strong>
              {counterNet < item.floorNetCents && <span className="bad"> (below floor, will be blocked)</span>}
            </div>
          )}
        </div>
      )}
      <ErrorLine error={error} />
    </section>
  );
}
