import { useState } from 'react';
import { Badge, Empty, ErrorLine, Field, Loading, MoneyInput, PlatformTag } from '../components/ui.tsx';
import { api, useAction, useApi } from '../lib/api.ts';
import { dollars, duration } from '../lib/format.ts';
import { useServerNow } from '../lib/live.ts';
import type { Item, ItemRow, Offer, Platform, SettingsData, SimData } from '../lib/types.ts';

const SPEEDS = [1, 10, 60, 300, 1200];

export function Simulator() {
  const sim = useApi<SimData>('/sim');
  const items = useApi<ItemRow[]>('/items');
  const offers = useApi<Array<Offer & { item: Item }>>('/offers?view=all');
  const settings = useApi<SettingsData>('/settings');
  const now = useServerNow();
  const act = useAction();
  const [lat, setLat] = useState<[string, string] | null>(null);
  const [fail, setFail] = useState<string | null>(null);

  if (!sim.data || !items.data) return <Loading />;
  const s = sim.data;
  const simPlatforms = new Set(Object.entries(settings.data?.settings.adapters ?? {}).filter(([, v]) => v === 'sim').map(([k]) => k));
  const byExternal = new Map(s.listings.map((l) => [`${l.platform}:${l.externalId}`, l]));
  const pendingSimOffers = s.offers.filter((o) => o.status === 'pending' || o.status === 'countered');

  return (
    <div className="stack loose">
      <div className="page-head">
        <div>
          <h1>Marketplace simulator</h1>
          <p className="muted">
            Stand-in marketplaces with simulated buyers. ClearBid talks to them through the same adapter interface a real platform uses. Use this to try
            windows, races and failures without real accounts.
          </p>
        </div>
        <button
          className="danger"
          disabled={act.busy}
          onClick={() => confirm('Wipe everything and reload the demo inventory?') && act.run(() => api('/sim/reset', { body: { seed: true } }))}
        >
          Reset demo
        </button>
      </div>
      <ErrorLine error={act.error} />

      <div className="grid cols-2">
        <section className="card card-pad stack">
          <h2>Time</h2>
          <div className="seg">
            {SPEEDS.map((x) => (
              <button key={x} className={s.speed === x ? 'on' : ''} onClick={() => act.run(() => api('/sim/speed', { body: { speed: x } }))}>
                {x}×
              </button>
            ))}
          </div>
          <div className="small muted">
            One real second is {duration(1000 * s.speed)} of marketplace time. A 6 h window takes {duration((6 * 3600_000) / s.speed)} of real time.
          </div>
        </section>
        <section className="card card-pad stack">
          <div className="row between">
            <h2>Background buyers</h2>
            <label className="row">
              <input type="checkbox" checked={s.auto} onChange={(e) => act.run(() => api('/sim/auto', { body: { enabled: e.target.checked } }))} />
              <span className="strong">{s.auto ? 'On' : 'Off'}</span>
            </label>
          </div>
          <div className="small muted">When on, buyers like listings, make offers, buy at list price and occasionally withdraw offers.</div>
          <div className="row wrap top">
            <Field label="API latency (ms)">
              <div className="row">
                <input style={{ width: 70 }} value={lat?.[0] ?? s.latencyMs[0]} onChange={(e) => setLat([e.target.value, lat?.[1] ?? String(s.latencyMs[1])])} />
                <span className="faint">to</span>
                <input style={{ width: 70 }} value={lat?.[1] ?? s.latencyMs[1]} onChange={(e) => setLat([lat?.[0] ?? String(s.latencyMs[0]), e.target.value])} />
              </div>
            </Field>
            <Field label="Failure rate">
              <input style={{ width: 80 }} value={fail ?? s.failureRate} onChange={(e) => setFail(e.target.value)} />
            </Field>
            <div style={{ paddingTop: 22 }}>
              <button
                className="small"
                disabled={lat === null && fail === null}
                onClick={() =>
                  act.run(async () => {
                    await api('/sim/config', {
                      body: { latencyMs: lat ? lat.map(Number) : undefined, failureRate: fail === null ? undefined : Number(fail) },
                    });
                    setLat(null);
                    setFail(null);
                  })
                }
              >
                Apply
              </button>
            </div>
          </div>
        </section>
      </div>

      <section className="card">
        <div className="card-head">
          <h2>Pending buyer offers</h2>
          <span className="small muted">{pendingSimOffers.length}</span>
        </div>
        {pendingSimOffers.length === 0 ? (
          <Empty>No simulated offers waiting.</Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <tbody>
                {pendingSimOffers.map((o) => {
                  const ours = offers.data?.find((x) => x.platform === o.platform && x.externalId === o.externalId);
                  return (
                    <tr key={o.externalId}>
                      <td>
                        <PlatformTag p={o.platform} />
                      </td>
                      <td className="ellipsis" style={{ maxWidth: 260 }}>
                        {ours?.item.title ?? o.listingId}
                      </td>
                      <td className="num">{dollars(o.amountCents)}</td>
                      <td className="small">{o.buyer}</td>
                      <td>
                        <Badge tone={o.status === 'countered' ? 'info' : 'accent'}>{o.status}</Badge>
                      </td>
                      <td className="small muted nowrap">expires in {duration(o.expiresAt - now)}</td>
                      <td className="right">
                        {ours && o.status === 'pending' && (
                          <button className="small ghost" onClick={() => act.run(() => api('/sim/withdraw', { body: { offerId: ours.id } }))}>
                            Buyer withdraws
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Act as a buyer</h2>
          <span className="small muted">“Value” is what simulated buyers think the item is worth (hidden from ClearBid)</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Item</th>
                <th>Platform</th>
                <th className="right">Price</th>
                <th className="right">Value</th>
                <th className="right">Likers</th>
                <th>Make an offer</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {items.data
                .filter((i) => i.status !== 'sold' && i.status !== 'archived')
                .flatMap((i) =>
                  i.listings
                    .filter((l) => simPlatforms.has(l.platform))
                    .map((l, idx) => {
                      const sl = byExternal.get(`${l.platform}:${l.externalId}`);
                      return (
                        <BuyerRow
                          key={l.id}
                          item={i}
                          first={idx === 0}
                          platform={l.platform}
                          status={sl?.status ?? l.status}
                          price={sl?.priceCents ?? l.listPriceCents}
                          value={sl?.valueCents ?? null}
                          likers={sl?.likers ?? l.likers}
                        />
                      );
                    }),
                )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function BuyerRow({
  item,
  first,
  platform,
  status,
  price,
  value,
  likers,
}: {
  item: ItemRow;
  first: boolean;
  platform: Platform;
  status: string;
  price: number;
  value: number | null;
  likers: number;
}) {
  const [amount, setAmount] = useState<number | null>(Math.round((price * 0.75) / 100) * 100);
  const { busy, error, run } = useAction();
  const live = status === 'active';
  return (
    <tr style={{ opacity: live ? 1 : 0.5 }}>
      <td style={{ maxWidth: 240 }}>
        {first && (
          <a href={`#/items/${item.id}`} className="strong ellipsis" style={{ display: 'block' }}>
            {item.title}
          </a>
        )}
      </td>
      <td className="nowrap">
        <PlatformTag p={platform} />
        {!live && <div className="tiny faint">{status}</div>}
      </td>
      <td className="right num">{dollars(price)}</td>
      <td className="right num faint">{dollars(value)}</td>
      <td className="right num">{likers}</td>
      <td>
        <div className="row">
          <div style={{ width: 96 }}>
            <MoneyInput cents={amount} onChange={setAmount} />
          </div>
          <button
            className="small"
            disabled={!live || busy || !amount}
            onClick={() => run(() => api('/sim/offer', { body: { itemId: item.id, platform, amountCents: amount } }))}
          >
            Offer
          </button>
        </div>
        <ErrorLine error={error} />
      </td>
      <td className="right nowrap">
        <button className="small" disabled={!live || busy} onClick={() => run(() => api('/sim/purchase', { body: { itemId: item.id, platform } }))}>
          Buy now
        </button>{' '}
        <button className="small ghost" disabled={!live || busy} onClick={() => run(() => api('/sim/likers', { body: { itemId: item.id, platform, count: 5 } }))}>
          +5 likers
        </button>
      </td>
    </tr>
  );
}
