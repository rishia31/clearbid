const ALL = ['poshmark', 'mercari', 'depop', 'grailed', 'ebay'];
const $ = (id) => document.getElementById(id);

const { serverUrl = 'ws://localhost:8790', token = '', platforms = ['poshmark', 'mercari', 'depop', 'grailed'] } =
  await chrome.storage.local.get(['serverUrl', 'token', 'platforms']);
$('serverUrl').value = serverUrl;
$('token').value = token;
for (const p of ALL) {
  const l = document.createElement('label');
  l.innerHTML = `<input type="checkbox" value="${p}" ${platforms.includes(p) ? 'checked' : ''}/> ${p}`;
  $('platforms').append(l);
}

function show(s) {
  $('status').textContent = s.state === 'connected' ? 'Connected to ClearBid.' : s.lastError || (s.state === 'connecting' ? 'Connecting…' : 'Not connected.');
  $('status').style.color = s.state === 'connected' ? '#2f7d4f' : '#a23b2a';
}
chrome.runtime.onMessage.addListener((m) => m.kind === 'status' && show(m));
chrome.runtime.sendMessage({ kind: 'getStatus' }).then(show).catch(() => {});

$('save').onclick = async () => {
  await chrome.storage.local.set({
    serverUrl: $('serverUrl').value.trim() || 'ws://localhost:8790',
    token: $('token').value.trim(),
    platforms: [...document.querySelectorAll('#platforms input:checked')].map((i) => i.value),
  });
};
