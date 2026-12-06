import { useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { ErrorLine, Field, MoneyInput, PlatformTag } from '../components/ui.tsx';
import { api, useAction, useApi } from '../lib/api.ts';
import { PLATFORMS, dollars } from '../lib/format.ts';
import { go } from '../lib/router.ts';
import type { Breakdown, Item, Platform, SettingsData } from '../lib/types.ts';

type Quote = Breakdown & { platform: Platform };

export function NewItem() {
  const [f, setF] = useState({ title: '', sku: '', brand: '', size: '', condition: 'Excellent used', category: '', description: '', photoUrl: '' });
  const [cogs, setCogs] = useState<number | null>(null);
  const [floor, setFloor] = useState<number | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const [ship, setShip] = useState<number | null>(0);
  const [selected, setSelected] = useState<Platform[]>(['ebay', 'poshmark', 'mercari']);
  const [prices, setPrices] = useState<Partial<Record<Platform, number | null>>>({});
  const { busy, error, run, setError } = useAction();
  const settings = useApi<SettingsData>('/settings');
  const enabled = new Set(settings.data?.adapters.map((a) => a.platform) ?? PLATFORMS);

  useEffect(() => {
    if (!f.sku && f.title) {
      const base = f.title
        .toUpperCase()
        .replace(/[^A-Z0-9 ]/g, '')
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 3)
        .map((w) => w.slice(0, 3))
        .join('-');
      setF((x) => ({ ...x, sku: x.sku || `${base}-${Math.floor(Math.random() * 900 + 100)}` }));
    }
    // only when the title is first typed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.title.length > 3]);

  const targetQ = useApi<Quote[]>(target ? `/calc?netCents=${target}&subsidyCents=${ship ?? 0}` : null, [target, ship]);
  const floorQ = useApi<Quote[]>(floor ? `/calc?netCents=${floor}&subsidyCents=${ship ?? 0}` : null, [floor, ship]);
  const suggested = (p: Platform) => {
    const g = targetQ.data?.find((q) => q.platform === p)?.grossCents;
    return g ? Math.ceil(g / 100) * 100 : null;
  };

  const set = (k: keyof typeof f) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  const submit = () =>
    run(async () => {
      if (!f.title || !f.sku || floor === null || target === null) {
        setError('Title, SKU, floor and target are required.');
        return;
      }
      const out = await api<{ item: Item; results: Array<{ platform: Platform; ok: boolean; error?: string }> }>('/items', {
        body: {
          ...f,
          cogsCents: cogs ?? 0,
          floorNetCents: floor,
          targetNetCents: target,
          shippingSubsidyCents: ship ?? 0,
          publish: selected.filter((p) => enabled.has(p)),
          prices: Object.fromEntries(selected.map((p) => [p, prices[p] ?? undefined]).filter(([, v]) => v)),
        },
      });
      const failed = out.results.filter((r) => !r.ok);
      if (failed.length) {
        setError(`Created, but some listings failed: ${failed.map((r) => `${r.platform}: ${r.error}`).join('; ')}. Open the item to retry.`);
        return;
      }
      go(`/items/${out.item.id}`);
    });

  return (
    <div className="stack loose" style={{ maxWidth: 900 }}>
      <div className="page-head">
        <div>
          <h1>New item</h1>
          <p>Set your numbers once, in what you take home. ClearBid works out the price on each platform.</p>
        </div>
      </div>

      <section className="card card-pad stack">
        <h2>The item</h2>
        <div className="form-grid">
          <div style={{ gridColumn: 'span 2' }}>
            <Field label="Title">
              <input value={f.title} onChange={set('title')} placeholder="Patagonia Better Sweater, M" />
            </Field>
          </div>
          <Field label="SKU">
            <input value={f.sku} onChange={set('sku')} className="mono" />
          </Field>
          <Field label="Brand">
            <input value={f.brand} onChange={set('brand')} />
          </Field>
          <Field label="Size">
            <input value={f.size} onChange={set('size')} />
          </Field>
          <Field label="Condition">
            <input value={f.condition} onChange={set('condition')} />
          </Field>
          <Field label="Category">
            <input value={f.category} onChange={set('category')} />
          </Field>
          <Field label="Photo URL">
            <input value={f.photoUrl} onChange={set('photoUrl')} placeholder="https://…" />
          </Field>
        </div>
        <Field label="Description">
          <textarea rows={3} value={f.description} onChange={set('description')} style={{ fontFamily: 'var(--font)', fontSize: 14 }} />
        </Field>
      </section>

      <section className="card card-pad stack">
        <h2>Your numbers</h2>
        <div className="form-grid">
          <Field label="Cost of goods">
            <MoneyInput cents={cogs} onChange={setCogs} placeholder="15.00" />
          </Field>
          <Field label="Floor (net)" help="never sell for less">
            <MoneyInput cents={floor} onChange={setFloor} placeholder="32.00" />
          </Field>
          <Field label="Target (net)" help="what you hope for">
            <MoneyInput cents={target} onChange={setTarget} placeholder="45.00" />
          </Field>
          <Field label="Shipping you cover" help="per sale">
            <MoneyInput cents={ship} onChange={setShip} placeholder="0.00" />
          </Field>
        </div>
        {floor !== null && target !== null && target < floor && <div className="error">Target has to be at least the floor.</div>}
        {cogs !== null && floor !== null && <div className="small muted">Minimum profit after cost: {dollars(floor - cogs)}</div>}
      </section>

      <section className="card">
        <div className="card-head">
          <h2>List it on</h2>
          <span className="small muted">Prices default to your target net, rounded up to the dollar</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th></th>
                <th>Platform</th>
                <th>Price</th>
                <th className="right">Nets you</th>
                <th className="right">Lowest price for your floor</th>
              </tr>
            </thead>
            <tbody>
              {PLATFORMS.map((p) => {
                const on = selected.includes(p);
                const price = prices[p] ?? suggested(p);
                return (
                  <PriceRow
                    key={p}
                    p={p}
                    on={on}
                    disabled={!enabled.has(p)}
                    price={price}
                    floorPrice={floorQ.data?.find((q) => q.platform === p)?.grossCents ?? null}
                    shipping={ship ?? 0}
                    onToggle={(v) => setSelected((s) => (v ? [...s, p] : s.filter((x) => x !== p)))}
                    onPrice={(c) => setPrices((x) => ({ ...x, [p]: c }))}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <ErrorLine error={error} />
      <div className="row">
        <button className="primary big" disabled={busy} onClick={submit}>
          {busy ? 'Listing…' : selected.length ? `Create and list on ${selected.length} platform${selected.length === 1 ? '' : 's'}` : 'Create as draft'}
        </button>
        <a href="#/inventory" className="btn ghost" style={{ textDecoration: 'none' }}>
          Cancel
        </a>
      </div>
    </div>
  );
}

function PriceRow({
  p,
  on,
  disabled,
  price,
  floorPrice,
  shipping,
  onToggle,
  onPrice,
}: {
  p: Platform;
  on: boolean;
  disabled: boolean;
  price: number | null;
  floorPrice: number | null;
  shipping: number;
  onToggle: (v: boolean) => void;
  onPrice: (c: number | null) => void;
}) {
  const { data } = useApi<Quote[]>(price ? `/calc?grossCents=${price}&subsidyCents=${shipping}` : null, [price, shipping]);
  const net = data?.find((q) => q.platform === p)?.netCents;
  return (
    <tr style={{ opacity: disabled ? 0.45 : 1 }}>
      <td>
        <input type="checkbox" checked={on && !disabled} disabled={disabled} onChange={(e) => onToggle(e.target.checked)} aria-label={`List on ${p}`} />
      </td>
      <td>
        <PlatformTag p={p} />
        {disabled && <div className="tiny faint">turned off</div>}
      </td>
      <td style={{ width: 140 }}>
        <MoneyInput cents={price} onChange={onPrice} />
      </td>
      <td className="right num strong">{net === undefined ? '—' : dollars(net)}</td>
      <td className="right num muted">{dollars(floorPrice)}</td>
    </tr>
  );
}
