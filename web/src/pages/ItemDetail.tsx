import { useEffect, useState } from 'react';
import { Badge, Empty, ErrorLine, Field, Loading, MoneyInput, PlatformTag, StatusBadge } from '../components/ui.tsx';
import { api, useAction, useApi } from '../lib/api.ts';
import { PLATFORM_LABEL, ago, bpsPct, dateTime, dollars, humanize, signedDollars } from '../lib/format.ts';
import { useServerNow } from '../lib/live.ts';
import { go } from '../lib/router.ts';
import type { ItemDetailData, Platform } from '../lib/types.ts';

export function ItemDetail({ id }: { id: number }) {
  const { data, error } = useApi<ItemDetailData>(`/items/${id}`, [id]);
  const now = useServerNow();
  const act = useAction();
  if (error) return <div className="callout bad">{error}</div>;
  if (!data) return <Loading />;
  const { item } = data;
  const live = data.listings.some((l) => l.status === 'active' || l.status === 'paused');
  const sold = data.sales.find((s) => s.status === 'completed');

  return (
    <div className="stack loose">
      <div className="page-head">
        <div style={{ minWidth: 0 }}>
          <div className="row wrap">
            <StatusBadge status={item.status} />
            <span className="mono tiny faint">{item.sku}</span>
          </div>
          <h1 style={{ marginTop: 6 }}>{item.title}</h1>
          <p className="muted small">{[item.brand, item.size, item.condition, item.category].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="row wrap">
          {item.status !== 'sold' && live && (
            <button disabled={act.busy} onClick={() => act.run(() => api(`/items/${id}/end`, { body: {} }))}>
              Take down everywhere
            </button>
          )}
          {item.status !== 'sold' && !live && data.listings.length > 0 && (
            <button disabled={act.busy} onClick={() => act.run(() => api(`/items/${id}/relist`, { body: {} }))}>
              Relist everywhere
            </button>
          )}
          {!live && (
            <button
              className="danger"
              disabled={act.busy}
              onClick={() =>
                confirm(`Delete ${item.title} and its history? This can't be undone.`) &&
                act.run(async () => {
                  await api(`/items/${id}`, { method: 'DELETE' });
                  go('/inventory');
                })
              }
            >
              Delete
            </button>
          )}
        </div>
      </div>
      <ErrorLine error={act.error} />

      {sold && (
        <div className="callout good">
          Sold on {PLATFORM_LABEL[sold.platform]} for {dollars(sold.grossCents)} to {sold.buyer}, netting {dollars(sold.netCents)} (profit{' '}
          {dollars(sold.netCents - item.cogsCents)}).{' '}
          {sold.delists.length > 0 && (
            <>
              Delisted from {sold.delists.filter((d) => d.ok).length} other platform{sold.delists.length === 1 ? '' : 's'} in{' '}
              {Math.max(...sold.delists.map((d) => d.latencyMs ?? 0))} ms.
            </>
          )}
        </div>
      )}
      {data.sales.some((s) => s.status === 'conflict') && (
        <div className="callout bad">
          Double-sell: this item also sold on {data.sales.filter((s) => s.status === 'conflict').map((s) => PLATFORM_LABEL[s.platform]).join(', ')}. Cancel that
          order and message the buyer.
        </div>
      )}

      <div className="grid cols-2">
        <Numbers data={data} />
        <section className="card">
          <div className="card-head">
            <h2>Listings</h2>
          </div>
          {data.listings.length === 0 ? (
            <Empty>Not listed anywhere yet.</Empty>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Platform</th>
                    <th>Price</th>
                    <th className="right">Nets</th>
                    <th className="right">Likers</th>
                  </tr>
                </thead>
                <tbody>
                  {data.listings.map((l) => (
                    <ListingRow key={l.id} l={l} editable={item.status === 'active' && l.status === 'active'} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {item.status !== 'sold' && <ListMore data={data} />}

      <section className="card">
        <div className="card-head">
          <h2>Offers</h2>
        </div>
        {data.offers.length === 0 ? (
          <Empty>No offers yet.</Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Platform</th>
                  <th className="right">Offer</th>
                  <th className="right">Net</th>
                  <th>Buyer</th>
                  <th>Status</th>
                  <th>Received</th>
                </tr>
              </thead>
              <tbody>
                {data.offers.map((o) => (
                  <tr key={o.id} className="click" onClick={() => go(`/offers/${o.id}`)}>
                    <td>
                      <PlatformTag p={o.platform} />
                    </td>
                    <td className="right num">
                      {dollars(o.amountCents)}
                      {o.counterCents && <div className="tiny muted">countered {dollars(o.counterCents)}</div>}
                    </td>
                    <td className="right num strong">{dollars(o.netCents)}</td>
                    <td className="small">
                      {o.buyer}
                      {o.round > 1 && <span className="faint"> · round {o.round}</span>}
                    </td>
                    <td>
                      <StatusBadge status={o.status} />
                    </td>
                    <td className="small muted nowrap">{ago(o.receivedAt, now)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {data.windows.length > 0 && (
        <section className="card">
          <div className="card-head">
            <h2>Bidding windows</h2>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Opened</th>
                  <th className="right">Offer net</th>
                  <th className="right">Reserve</th>
                  <th>Outcome</th>
                  <th className="right">Lift</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {data.windows.map((w) => (
                  <tr key={w.id}>
                    <td className="small nowrap">{dateTime(w.openedAt)}</td>
                    <td className="right num">{dollars(w.offerNetCents)}</td>
                    <td className="right num">
                      {dollars(w.reserveNetCents)} <span className="tiny faint">+{bpsPct(w.bumpBps)}</span>
                    </td>
                    <td>
                      <StatusBadge status={w.status} />
                    </td>
                    <td className={`right num ${(w.liftCents ?? 0) > 0 ? 'good strong' : ''}`}>{w.liftCents === null ? '—' : signedDollars(w.liftCents)}</td>
                    <td className="small muted">{w.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <div className="grid cols-2">
        <section className="card">
          <div className="card-head">
            <h2>Every marketplace action</h2>
            <span className="tiny faint">checked against your floor before sending</span>
          </div>
          <div className="table-wrap" style={{ maxHeight: 360, overflowY: 'auto' }}>
            <table>
              <tbody>
                {data.actions.map((a) => (
                  <tr key={a.id}>
                    <td className="nowrap">
                      <PlatformTag p={a.platform} />
                    </td>
                    <td className="small">
                      {humanize(a.kind)}
                      {a.amountCents !== null && <span className="num"> {dollars(a.amountCents)}</span>}
                      {a.error && <div className="tiny bad">{a.error}</div>}
                    </td>
                    <td>
                      <StatusBadge status={a.status} />
                    </td>
                    <td className="tiny faint nowrap">{ago(a.createdAt, now)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.actions.length === 0 && <Empty>None yet.</Empty>}
          </div>
        </section>
        <section className="card">
          <div className="card-head">
            <h2>History</h2>
          </div>
          <div className="card-body" style={{ maxHeight: 360, overflowY: 'auto' }}>
            {data.events.map((e) => (
              <div key={e.id} className="feed-item">
                <span className="tiny faint">{ago(e.ts, now)}</span>
                <span>{e.message}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function Numbers({ data }: { data: ItemDetailData }) {
  const { item } = data;
  const [cogs, setCogs] = useState<number | null>(item.cogsCents);
  const [floor, setFloor] = useState<number | null>(item.floorNetCents);
  const [target, setTarget] = useState<number | null>(item.targetNetCents);
  const [ship, setShip] = useState<number | null>(item.shippingSubsidyCents);
  const { busy, error, run } = useAction();
  useEffect(() => {
    setCogs(item.cogsCents);
    setFloor(item.floorNetCents);
    setTarget(item.targetNetCents);
    setShip(item.shippingSubsidyCents);
  }, [item.cogsCents, item.floorNetCents, item.targetNetCents, item.shippingSubsidyCents]);
  const dirty = cogs !== item.cogsCents || floor !== item.floorNetCents || target !== item.targetNetCents || ship !== item.shippingSubsidyCents;
  return (
    <section className="card">
      <div className="card-head">
        <h2>Your numbers</h2>
        <span className="tiny faint">net = after fees and shipping</span>
      </div>
      <div className="card-body stack">
        <div className="form-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
          <Field label="Cost of goods">
            <MoneyInput cents={cogs} onChange={setCogs} />
          </Field>
          <Field label="Shipping you cover">
            <MoneyInput cents={ship} onChange={setShip} />
          </Field>
          <Field label="Floor (net)">
            <MoneyInput cents={floor} onChange={setFloor} />
          </Field>
          <Field label="Target (net)">
            <MoneyInput cents={target} onChange={setTarget} />
          </Field>
        </div>
        <ErrorLine error={error} />
        {dirty && (
          <div className="row">
            <button
              className="primary small"
              disabled={busy}
              onClick={() =>
                run(() =>
                  api(`/items/${item.id}`, {
                    method: 'PATCH',
                    body: { cogsCents: cogs ?? 0, floorNetCents: floor, targetNetCents: target, shippingSubsidyCents: ship ?? 0 },
                  }),
                )
              }
            >
              Save
            </button>
            <span className="tiny faint">Changing the floor changes what the floor guard allows from now on.</span>
          </div>
        )}
      </div>
    </section>
  );
}

function ListingRow({ l, editable }: { l: ItemDetailData['listings'][number]; editable: boolean }) {
  const [editing, setEditing] = useState(false);
  const [price, setPrice] = useState<number | null>(l.listPriceCents);
  const { busy, error, run } = useAction();
  return (
    <tr>
      <td>
        <PlatformTag p={l.platform} />
        <div className="row" style={{ gap: 4, marginTop: 3 }}>
          <StatusBadge status={l.status} />
          {l.listPriceCents !== l.basePriceCents && <Badge tone="accent">window price</Badge>}
        </div>
      </td>
      <td>
        {editing ? (
          <div className="stack tight">
            <div className="row">
              <div style={{ width: 110 }}>
                <MoneyInput cents={price} onChange={setPrice} autoFocus />
              </div>
              <button
                className="small primary"
                disabled={busy || !price}
                onClick={() =>
                  run(async () => {
                    await api(`/listings/${l.id}/price`, { body: { priceCents: price } });
                    setEditing(false);
                  })
                }
              >
                Save
              </button>
              <button className="small ghost" onClick={() => setEditing(false)}>
                ✕
              </button>
            </div>
            <ErrorLine error={error} />
          </div>
        ) : (
          <span className="num">
            {dollars(l.listPriceCents)}{' '}
            {editable && (
              <button className="small ghost" onClick={() => setEditing(true)}>
                Edit
              </button>
            )}
          </span>
        )}
        <div className="tiny faint mono ellipsis" style={{ maxWidth: 180 }} title={l.url}>
          {l.url.startsWith('http') ? (
            <a href={l.url} target="_blank" rel="noreferrer">
              {l.externalId}
            </a>
          ) : (
            l.externalId
          )}
        </div>
      </td>
      <td className="right num">
        <div className="strong">{dollars(l.netCents)}</div>
        <div className="tiny faint">fees {dollars(l.totalFeesCents)}</div>
      </td>
      <td className="right num">{l.likers}</td>
    </tr>
  );
}

function ListMore({ data }: { data: ItemDetailData }) {
  const listed = new Set(data.listings.filter((l) => l.status === 'active' || l.status === 'paused').map((l) => l.platform));
  const options = data.quotes.filter((q) => q.enabled && !listed.has(q.platform));
  const [chosen, setChosen] = useState<Platform[]>([]);
  const [prices, setPrices] = useState<Partial<Record<Platform, number | null>>>({});
  const { busy, error, run } = useAction();
  const [results, setResults] = useState<Array<{ platform: Platform; ok: boolean; error?: string }> | null>(null);
  if (options.length === 0) return null;
  return (
    <section className="card">
      <div className="card-head">
        <h2>List on more platforms</h2>
        <span className="small muted">Priced to hit your target net</span>
      </div>
      <div className="card-body stack">
        <div className="row wrap" style={{ gap: 16 }}>
          {options.map((q) => (
            <div key={q.platform} className="row" style={{ gap: 8 }}>
              <input
                type="checkbox"
                checked={chosen.includes(q.platform)}
                onChange={(e) => setChosen((s) => (e.target.checked ? [...s, q.platform] : s.filter((x) => x !== q.platform)))}
                aria-label={`List on ${q.platform}`}
              />
              <PlatformTag p={q.platform} />
              <div style={{ width: 100 }}>
                <MoneyInput cents={prices[q.platform] ?? q.targetPriceCents} onChange={(c) => setPrices((x) => ({ ...x, [q.platform]: c }))} />
              </div>
              <span className="tiny faint">floor {dollars(q.floorPriceCents)}</span>
            </div>
          ))}
        </div>
        <ErrorLine error={error} />
        {results?.filter((r) => !r.ok).map((r) => (
          <div key={r.platform} className="error">
            {PLATFORM_LABEL[r.platform]}: {r.error}
          </div>
        ))}
        <div>
          <button
            className="primary"
            disabled={busy || chosen.length === 0}
            onClick={() =>
              run(async () => {
                const r = await api<Array<{ platform: Platform; ok: boolean; error?: string }>>(`/items/${data.item.id}/publish`, {
                  body: {
                    platforms: chosen,
                    prices: Object.fromEntries(chosen.map((p) => [p, prices[p] ?? data.quotes.find((q) => q.platform === p)?.targetPriceCents])),
                  },
                });
                setResults(r);
                setChosen([]);
              })
            }
          >
            List on {chosen.length || ''} platform{chosen.length === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </section>
  );
}
