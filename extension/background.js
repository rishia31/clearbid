import { handlers, NOT_BUILT } from './handlers.js';

const PLATFORMS = ['poshmark', 'mercari', 'depop', 'grailed', 'ebay'];
const VERSION = chrome.runtime.getManifest().version;
let ws = null;
let state = 'disconnected';
let lastError = '';

async function config() {
  const { serverUrl = 'ws://localhost:8790', token = '', platforms = ['poshmark', 'mercari', 'depop', 'grailed'] } =
    await chrome.storage.local.get(['serverUrl', 'token', 'platforms']);
  return { serverUrl, token, platforms: platforms.filter((p) => PLATFORMS.includes(p)) };
}

function setState(s, err = '') {
  state = s;
  lastError = err;
  chrome.action.setBadgeText({ text: s === 'connected' ? 'on' : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#2f7d4f' });
  chrome.runtime.sendMessage({ kind: 'status', state, lastError }).catch(() => {});
}

async function connect() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  const { serverUrl, token, platforms } = await config();
  if (!token) return setState('disconnected', 'Paste the bridge token the server prints when it starts.');
  setState('connecting');
  const sock = new WebSocket(`${serverUrl.replace(/\/$/, '')}/bridge?token=${encodeURIComponent(token)}`);
  ws = sock;
  sock.onopen = () => {
    sock.send(JSON.stringify({ kind: 'hello', platforms, version: VERSION }));
    setState('connected');
  };
  sock.onclose = () => {
    if (ws === sock) ws = null;
    setState('disconnected', state === 'connecting' ? 'Could not connect. Check the server address and token.' : '');
  };
  sock.onerror = () => {};
  sock.onmessage = (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (msg.kind === 'job') runJob(sock, msg);
  };
}

async function runJob(sock, msg) {
  const fn = handlers[msg.platform]?.[msg.job.type];
  let reply;
  if (!fn) {
    reply = { kind: 'result', id: msg.id, ok: false, error: NOT_BUILT };
  } else {
    try {
      reply = { kind: 'result', id: msg.id, ok: true, data: await fn(msg.job) };
    } catch (e) {
      reply = { kind: 'result', id: msg.id, ok: false, error: String(e?.message ?? e) };
    }
  }
  if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify(reply));
}

// Service workers sleep when idle. Chrome 116+ keeps one awake while its WebSocket carries
// traffic, so ping every 20 s, and an alarm reconnects after the browser restarts it.
setInterval(() => {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ kind: 'ping' }));
}, 20_000);
chrome.alarms.create('reconnect', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => a.name === 'reconnect' && connect());
chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);
chrome.storage.onChanged.addListener(() => {
  ws?.close();
  ws = null;
  connect();
});
chrome.runtime.onMessage.addListener((m, _s, reply) => {
  if (m.kind === 'getStatus') reply({ state, lastError, handled: Object.keys(handlers) });
  if (m.kind === 'reconnect') connect();
});
connect();
