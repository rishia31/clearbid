import { useEffect, useState } from 'react';
import { Badge, ErrorLine, Field, Loading, MoneyInput, PlatformTag } from '../components/ui.tsx';
import { api, useAction, useApi } from '../lib/api.ts';
import { PLATFORMS, dateTime, dollars } from '../lib/format.ts';
import type { Breakdown, FeeRules, FeeSchedule, FeesData, Platform, Settings as S, SettingsData } from '../lib/types.ts';

export function Settings() {
  const { data } = useApi<SettingsData>('/settings');
  if (!data) return <Loading />;
  return (
    <div className="stack loose" style={{ maxWidth: 980 }}>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <p className="muted">Window rules, marketplace connections and the fee tables every net number comes from.</p>
        </div>
      </div>
      {data.warnings.map((w) => (
        <div key={w} className="callout warn">
          {w}
        </div>
      ))}
      <Calculator />
      <WindowRules settings={data.settings} />
      <Connections data={data} />
      <Fees />
    </div>
  );
}

function Calculator() {
  const [net, setNet] = useState<number | null>(4500);
  const [ship, setShip] = useState<number | null>(0);
  const { data } = useApi<Array<Breakdown & { platform: Platform }>>(net ? `/calc?netCents=${net}&subsidyCents=${ship ?? 0}` : null, [net, ship]);
  return (
    <section className="card">
      <div className="card-head">
        <h2>Net-payout calculator</h2>
        <span className="small muted">The price you need on each platform to take home the same amount</span>
      </div>
      <div className="card-body stack">
        <div className="row wrap">
          <Field label="I want to net">
            <MoneyInput cents={net} onChange={setNet} />
          </Field>
          <Field label="Shipping I cover">
            <MoneyInput cents={ship} onChange={setShip} />
          </Field>
        </div>
        {data && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Platform</th>
                  <th className="right">List at</th>
                  <th className="right">Commission</th>
                  <th className="right">Fixed</th>
                  <th className="right">Processing</th>
                  <th className="right">You net</th>
                </tr>
              </thead>
              <tbody>
                {data
                  .slice()
                  .sort((a, b) => a.grossCents - b.grossCents)
                  .map((q) => (
                    <tr key={q.platform}>
                      <td>
                        <PlatformTag p={q.platform} />
                      </td>
                      <td className="right num strong">{dollars(q.grossCents)}</td>
                      <td className="right num muted">{dollars(q.commissionCents)}</td>
                      <td className="right num muted">{dollars(q.fixedCents)}</td>
                      <td className="right num muted">{dollars(q.processingCents)}</td>
                      <td className="right num">{dollars(q.netCents)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

function WindowRules({ settings }: { settings: S }) {
  const [s, setS] = useState(settings);
  useEffect(() => setS(settings), [settings]);
  const { busy, error, run } = useAction();
  const [saved, setSaved] = useState(false);
  const num = (k: keyof S, scale = 1) => ({
    value: String((s[k] as number) / scale),
    onChange: (e: { target: { value: string } }) => {
      setSaved(false);
      setS((x) => ({ ...x, [k]: Math.round(Number(e.target.value) * scale) }));
    },
  });
  const perPlatform = (k: 'offerTtlHours' | 'paymentWindowHours', p: Platform) => ({
    value: String(s[k][p]),
    onChange: (e: { target: { value: string } }) => {
      setSaved(false);
      setS((x) => ({ ...x, [k]: { ...x[k], [p]: Number(e.target.value) } }));
    },
  });
  return (
    <section className="card">
      <div className="card-head">
        <h2>Bidding window rules</h2>
      </div>
      <div className="card-body stack">
        <div className="form-grid">
          <Field label="Window length" help="% of offer time left">
            <input type="number" min={1} max={100} {...num('windowShareBps', 100)} />
          </Field>
          <Field label="Longest window" help="minutes">
            <input type="number" min={5} {...num('windowCapMinutes')} />
          </Field>
          <Field label="Shortest window" help="minutes">
            <input type="number" min={1} {...num('windowMinMinutes')} />
          </Field>
          <Field label="Close before expiry" help="minutes">
            <input type="number" min={0} {...num('windowExpiryBufferMinutes')} />
          </Field>
          <Field label="Minimum bump" help="% (5 or more)">
            <input type="number" min={5} step={0.5} {...num('minBumpBps', 100)} />
          </Field>
          <Field label="Extra bump" help="% per step">
            <input type="number" min={0} step={0.5} {...num('bumpPerStepBps', 100)} />
          </Field>
          <Field label="Likers per step">
            <input type="number" min={1} {...num('likersPerStep')} />
          </Field>
          <Field label="Public drops per item" help="per week">
            <input type="number" min={0} {...num('maxPublicDropsPerWeek')} />
          </Field>
          <Field label="Default outreach">
            <select value={s.defaultOutreach} onChange={(e) => setS((x) => ({ ...x, defaultOutreach: e.target.value as S['defaultOutreach'] }))}>
              <option value="private">Private offers to likers</option>
              <option value="public">Public price drop</option>
              <option value="both">Both</option>
            </select>
          </Field>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Platform</th>
                <th>Offers last (h)</th>
                <th>Buyer has to pay within (h)</th>
              </tr>
            </thead>
            <tbody>
              {PLATFORMS.map((p) => (
                <tr key={p}>
                  <td>
                    <PlatformTag p={p} />
                  </td>
                  <td>
                    <input type="number" min={1} style={{ width: 90 }} {...perPlatform('offerTtlHours', p)} />
                  </td>
                  <td>
                    <input type="number" min={0.1} step={0.5} style={{ width: 90 }} {...perPlatform('paymentWindowHours', p)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="tiny faint">Offer and payment windows differ by platform and change over time. Check each platform's current rules.</div>
        <ErrorLine error={error} />
        <div className="row">
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await api('/settings', { method: 'PUT', body: s });
                setSaved(true);
              })
            }
          >
            Save rules
          </button>
          {saved && <span className="small good">Saved.</span>}
        </div>
      </div>
    </section>
  );
}

const ADAPTER_HELP: Record<string, string> = {
  sim: 'Simulator: in-memory marketplace with simulated buyers.',
  ebay: 'eBay official APIs. Needs credentials in the server environment (see README).',
  extension: 'Browser extension: runs in your own logged-in browser. Per-site actions are not built yet.',
  off: 'Not used.',
};

function Connections({ data }: { data: SettingsData }) {
  const { busy, error, run } = useAction();
  return (
    <section className="card">
      <div className="card-head">
        <h2>Marketplace connections</h2>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Platform</th>
              <th>Runs through</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {PLATFORMS.map((p) => {
              const info = data.adapters.find((a) => a.platform === p);
              const value = data.settings.adapters[p];
              return (
                <tr key={p}>
                  <td>
                    <PlatformTag p={p} />
                  </td>
                  <td>
                    <select
                      disabled={busy}
                      value={value}
                      onChange={(e) =>
                        run(() => api('/settings', { method: 'PUT', body: { ...data.settings, adapters: { ...data.settings.adapters, [p]: e.target.value } } }))
                      }
                    >
                      <option value="sim">Simulator</option>
                      {p === 'ebay' && <option value="ebay">eBay API</option>}
                      <option value="extension">Browser extension</option>
                      <option value="off">Off</option>
                    </select>
                    <div className="tiny faint" style={{ marginTop: 4 }}>
                      {ADAPTER_HELP[value]}
                    </div>
                  </td>
                  <td>
                    {!info ? (
                      <Badge>off</Badge>
                    ) : info.kind === 'extension' ? (
                      info.connected ? <Badge tone="good">extension connected</Badge> : <Badge tone="warn">extension not connected</Badge>
                    ) : info.kind === 'ebay' ? (
                      <Badge tone="good">official API</Badge>
                    ) : (
                      <Badge tone="info">simulated</Badge>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="card-body">
        <ErrorLine error={error} />
        <div className="tiny faint">
          Poshmark, Mercari, Depop and Grailed have no public seller APIs, and their terms limit automation. Which of them ClearBid automates is still an open
          product decision.
        </div>
      </div>
    </section>
  );
}

function Fees() {
  const { data } = useApi<FeesData>('/fees');
  const [editing, setEditing] = useState<Platform | null>(null);
  if (!data) return <Loading />;
  return (
    <section className="card">
      <div className="card-head">
        <h2>Fee tables</h2>
        <span className="small muted">Versioned. Every net number uses the version in force at that moment.</span>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Platform</th>
              <th>Rules</th>
              <th>Version</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {data.current.map((f) => (
              <FeeRow key={f.platform} f={f} history={data.history.filter((h) => h.platform === f.platform)} editing={editing === f.platform} onEdit={(v) => setEditing(v ? f.platform : null)} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function describeRules(r: FeeRules): string {
  const parts: string[] = [];
  if (r.percentBps) parts.push(`${r.percentBps / 100}%`);
  if (r.fixedCents) parts.push(`+ ${dollars(r.fixedCents)}`);
  if (r.processingBps || r.processingFixedCents) parts.push(`+ processing ${r.processingBps / 100}% + ${dollars(r.processingFixedCents)}`);
  if (r.smallSale) {
    parts.push(
      r.smallSale.flatFeeCents !== undefined
        ? `(flat ${dollars(r.smallSale.flatFeeCents)} under ${dollars(r.smallSale.thresholdCents)})`
        : `(${dollars(r.smallSale.fixedCents ?? 0)} fixed under ${dollars(r.smallSale.thresholdCents)})`,
    );
  }
  return parts.join(' ') || 'No fees';
}

function FeeRow({ f, history, editing, onEdit }: { f: FeeSchedule; history: FeeSchedule[]; editing: boolean; onEdit: (v: boolean) => void }) {
  const [r, setR] = useState(f.rules);
  const [note, setNote] = useState('');
  const [verified, setVerified] = useState(false);
  const { busy, error, run } = useAction();
  useEffect(() => setR(f.rules), [f.rules]);
  const numField = (k: 'percentBps' | 'processingBps', label: string) => (
    <Field label={label}>
      <input type="number" step={0.01} value={r[k] / 100} onChange={(e) => setR((x) => ({ ...x, [k]: Math.round(Number(e.target.value) * 100) }))} />
    </Field>
  );
  return (
    <>
      <tr>
        <td>
          <PlatformTag p={f.platform} />
        </td>
        <td>
          <div className="small strong">{describeRules(f.rules)}</div>
          <div className="tiny faint">{f.sourceNote}</div>
        </td>
        <td className="nowrap">
          v{f.version} {f.verified ? <Badge tone="good">verified</Badge> : <Badge tone="warn">unverified</Badge>}
          {history.length > 1 && <div className="tiny faint">{history.length} versions</div>}
        </td>
        <td className="right">
          <button className="small" onClick={() => onEdit(!editing)}>
            {editing ? 'Close' : 'New version'}
          </button>
        </td>
      </tr>
      {editing && (
        <tr>
          <td colSpan={4} style={{ background: 'var(--surface-2)' }}>
            <div className="stack">
              <div className="form-grid">
                {numField('percentBps', 'Commission %')}
                <Field label="Fixed per order">
                  <MoneyInput cents={r.fixedCents} onChange={(c) => setR((x) => ({ ...x, fixedCents: c ?? 0 }))} />
                </Field>
                {numField('processingBps', 'Processing %')}
                <Field label="Processing fixed">
                  <MoneyInput cents={r.processingFixedCents} onChange={(c) => setR((x) => ({ ...x, processingFixedCents: c ?? 0 }))} />
                </Field>
              </div>
              <Field label="Where this comes from">
                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. platform fee page, checked Dec 6 2026" />
              </Field>
              <label className="row small">
                <input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} /> I checked this against the platform's current fee
                page
              </label>
              <ErrorLine error={error} />
              <div className="row">
                <button
                  className="primary small"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await api('/fees', { body: { platform: f.platform, rules: r, sourceNote: note || f.sourceNote, verified } });
                      onEdit(false);
                    })
                  }
                >
                  Publish v{f.version + 1}
                </button>
                <span className="tiny faint">Small-sale rules carry over from the current version.</span>
              </div>
              {history.length > 1 && (
                <div className="tiny muted">
                  {history.map((h) => (
                    <div key={h.id}>
                      v{h.version}: {describeRules(h.rules)} · {dateTime(h.createdAt)}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
