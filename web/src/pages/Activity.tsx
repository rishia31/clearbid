import { useState } from 'react';
import { Empty, Loading, PlatformTag, StatusBadge } from '../components/ui.tsx';
import { useApi } from '../lib/api.ts';
import { dateTime, dollars, humanize } from '../lib/format.ts';
import type { ActivityEvent, OutboundAction } from '../lib/types.ts';

export function Activity() {
  const [tab, setTab] = useState<'events' | 'actions'>('events');
  const events = useApi<ActivityEvent[]>(tab === 'events' ? '/events?limit=300' : null, [tab]);
  const actions = useApi<OutboundAction[]>(tab === 'actions' ? '/actions?limit=300' : null, [tab]);
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Activity</h1>
          <p className="muted">What happened, and every call ClearBid made to a marketplace.</p>
        </div>
        <div className="seg">
          <button className={tab === 'events' ? 'on' : ''} onClick={() => setTab('events')}>
            Timeline
          </button>
          <button className={tab === 'actions' ? 'on' : ''} onClick={() => setTab('actions')}>
            Marketplace calls
          </button>
        </div>
      </div>
      {tab === 'events' && (
        <div className="card card-body">
          {!events.data && <Loading />}
          {events.data?.length === 0 && <Empty>Nothing yet.</Empty>}
          {events.data?.map((e) => (
            <div key={e.id} className="feed-item" style={{ gridTemplateColumns: '120px 1fr' }}>
              <span className="tiny faint">{dateTime(e.ts)}</span>
              <span className={e.type === 'double_sell' || e.type === 'error' ? 'bad' : e.type === 'floor_guard_blocked' ? 'warn' : ''}>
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
      )}
      {tab === 'actions' && (
        <div className="card table-wrap">
          {!actions.data && <Loading />}
          {actions.data && (
            <table>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Platform</th>
                  <th>Action</th>
                  <th className="right">Amount</th>
                  <th className="right">Net</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {actions.data.map((a) => (
                  <tr key={a.id} className="click" onClick={() => (location.hash = `#/items/${a.itemId}`)}>
                    <td className="small muted nowrap">{dateTime(a.createdAt)}</td>
                    <td>
                      <PlatformTag p={a.platform} />
                    </td>
                    <td className="small">
                      {humanize(a.kind)}
                      {a.windowId && <span className="faint"> · window</span>}
                    </td>
                    <td className="right num">{dollars(a.amountCents)}</td>
                    <td className="right num">{dollars(a.netCents)}</td>
                    <td>
                      <StatusBadge status={a.status} />
                      {a.error && <div className="tiny bad">{a.error}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
