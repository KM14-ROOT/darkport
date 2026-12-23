'use strict';
const BASE = location.pathname.replace(/\/[^/]*$/, '');
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const size = b => b > 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(0, Math.round(b / 1024)) + ' KB';
let tok = localStorage.getItem('km_admin_t'), timer;

async function api(p, o = {}) {
  o.headers = tok ? { Authorization: 'Bearer ' + tok } : {};
  if (o.json) { o.body = JSON.stringify(o.json); o.headers['Content-Type'] = 'application/json'; o.method = 'POST'; }
  const r = await fetch(BASE + '/api' + p, o);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && p !== '/auth/login') signOut();
    throw new Error(d.message || 'Something went wrong');
  }
  return d;
}
function err(m) { const e = $('#err'); e.hidden = !m; e.textContent = m || ''; }
function signOut() { tok = null; localStorage.removeItem('km_admin_t'); clearInterval(timer); location.reload(); }

$('#lf').onsubmit = async e => {
  e.preventDefault(); err('');
  try {
    const r = await api('/auth/login', { json: Object.fromEntries(new FormData(e.target)) });
    tok = r.token;
    if (!r.user.admin) { try { await api('/auth/logout', { json: {} }); } catch { } tok = null; throw new Error('This account is not an admin'); }
    localStorage.setItem('km_admin_t', tok); show();
  } catch (x) { err(x.message); }
};
$('#lo').onclick = async () => { try { await api('/auth/logout', { json: {} }); } catch { } signOut(); };
$('#ref').onclick = load;
if (tok) api('/admin/stats').then(show).catch(() => { tok = null; localStorage.removeItem('km_admin_t'); });

function show() {
  $('#login').hidden = true; $('#dash').hidden = false;
  load(); clearInterval(timer); timer = setInterval(stats, 15000);
}
function load() { stats(); users(); files(); convs(); auditLog(); }

async function stats() {
  try {
    const s = await api('/admin/stats');
    const cards = [['Users', s.users], ['Verified', s.verified], ['Online now', s.online], ['Suspended', s.suspended], ['Messages', s.messages], ['Files', s.files], ['Storage used', size(s.storage)]];
    $('#stats').innerHTML = cards.map(c => `<div class="stat"><b>${c[1]}</b><span>${c[0]}</span></div>`).join('');
  } catch { }
}

async function users() {
  try {
    const r = await api('/admin/users?q=' + encodeURIComponent($('#uq').value));
    $('#ub').innerHTML = r.users.map(u => `<tr>
      <td><b>${esc(u.username)}</b><br><small>${esc(u.email)}</small></td>
      <td>${u.verified ? 'Yes' : '<span class="warn">No</span>'}</td>
      <td>${r.now - u.last_seen < 30000 ? '<span class="live">● online</span>' : u.last_seen ? new Date(u.last_seen).toLocaleString() : '—'}</td>
      <td>${u.sent} / ${u.received}</td><td>${u.files}</td>
      <td>${u.suspended ? '<span class="bad">Suspended</span>' : 'Active'}</td>
      <td><div class="perm">${[['media', 'Media'], ['delete', 'Delete'], ['timer', 'Timer'], ['photo', 'Photo']].map(([k, l]) => `<button class="chip ${u['perm_' + k] === false ? '' : 'on'}" data-a="perm" data-k="${k}" data-id="${u.id}" data-v="${u['perm_' + k] === false ? 1 : 0}" title="${l}: ${u['perm_' + k] === false ? 'blocked (click to allow)' : 'allowed (click to block)'}">${l}</button>`).join('')}</div></td>
      <td class="act"><button data-a="sus" data-id="${u.id}">${u.suspended ? 'Unsuspend' : 'Suspend'}</button>
        ${u.avatar ? `<button data-a="av" data-id="${u.id}">Remove photo</button>` : ''}
        <button class="red" data-a="del" data-id="${u.id}" data-n="${esc(u.username)}">Delete</button></td></tr>`).join('')
      || '<tr><td colspan="8">No users found</td></tr>';
  } catch (x) { $('#ub').innerHTML = `<tr><td colspan="8">${esc(x.message)}</td></tr>`; }
}
async function files() {
  try {
    const r = await api('/admin/files');
    $('#fb').innerHTML = r.map(f => `<tr>
      <td>${new Date(f.created).toLocaleString()}</td><td>${esc(f.sender)} → ${esc(f.receiver)}</td>
      <td>${esc(f.fname || 'file')}</td><td><small>${esc(f.mime || '')}</small></td><td>${size(f.size)}</td>
      <td><button class="red" data-a="msg" data-id="${f.id}">Delete</button></td></tr>`).join('')
      || '<tr><td colspan="6">No files yet</td></tr>';
  } catch (x) { $('#fb').innerHTML = `<tr><td colspan="6">${esc(x.message)}</td></tr>`; }
}

let qt; $('#uq').oninput = () => { clearTimeout(qt); qt = setTimeout(users, 250); };
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => {
  document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b));
  ['users', 'convs', 'files', 'audit'].forEach(t => $('#t-' + t).hidden = b.dataset.t !== t);
  if (b.dataset.t === 'convs') convs();
  if (b.dataset.t === 'audit') auditLog();
});
document.addEventListener('click', async e => {
  const b = e.target.closest('button[data-a]'); if (!b) return;
  const id = b.dataset.id, a = b.dataset.a;
  if (a === 'view' || a === 'exp') return;
  try {
    if (a === 'perm') await api(`/admin/users/${id}/perm`, { json: { key: b.dataset.k, value: b.dataset.v === '1' } });
    else if (a === 'sus') await api(`/admin/users/${id}/suspend`, { json: {} });
    else if (a === 'av') await api(`/admin/users/${id}/remove-avatar`, { json: {} });
    else if (a === 'del') { if (!confirm(`Permanently delete "${b.dataset.n}", all their messages and files?`)) return; await api('/admin/users/' + id, { method: 'DELETE' }); }
    else if (a === 'msg') { if (!confirm('Delete this file and its message for everyone?')) return; await api('/admin/messages/' + id, { method: 'DELETE' }); }
    load();
  } catch (x) { alert(x.message); }
});

/* ---------- conversations, export, audit ---------- */
let cur = {};
const when = t => new Date(t).toLocaleString();
async function convs() {
  try {
    const r = await api('/admin/conversations?q=' + encodeURIComponent($('#cq').value));
    $('#cb').innerHTML = r.map(c => {
      const at = `data-ua="${esc(c.user_a)}" data-ub="${esc(c.user_b)}"`;
      return `<tr><td><b>${esc(c.user_a)}</b> ↔ <b>${esc(c.user_b)}</b></td><td>${c.total}</td><td>${when(c.last_at)}</td>
        <td class="act"><button data-a="view" data-x="${c.a}" data-y="${c.b}">View</button>
        <button data-a="exp" data-f="csv" ${at}>CSV</button><button data-a="exp" data-f="json" ${at}>JSON</button></td></tr>`;
    }).join('') || '<tr><td colspan="4">No conversations yet</td></tr>';
  } catch (x) { $('#cb').innerHTML = `<tr><td colspan="4">${esc(x.message)}</td></tr>`; }
}
async function auditLog() {
  try {
    const r = await api('/admin/audit');
    $('#ab').innerHTML = r.map(a => `<tr><td>${when(a.created)}</td><td>${esc(a.admin)}</td><td><b>${esc(a.action)}</b></td><td>${esc(a.detail)}</td></tr>`).join('')
      || '<tr><td colspan="4">No entries yet</td></tr>';
  } catch (x) { $('#ab').innerHTML = `<tr><td colspan="4">${esc(x.message)}</td></tr>`; }
}
async function download(params) {
  const q = new URLSearchParams(Object.fromEntries(Object.entries(params).filter(([, v]) => v)));
  const r = await fetch(BASE + '/api/admin/export?' + q, { headers: { Authorization: 'Bearer ' + tok } });
  if (!r.ok) { const d = await r.json().catch(() => ({})); return alert(d.message || 'Export failed'); }
  const m = /filename="?([^";]+)/.exec(r.headers.get('Content-Disposition') || '');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await r.blob()); a.download = m ? m[1] : 'export.' + params.format;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  auditLog();
}
async function openThread(x, y) {
  try {
    const r = await api(`/admin/conversations/${x}/${y}`);
    cur = { ua: r.a.username, ub: r.b.username };
    $('#tt').textContent = `${r.a.username} ↔ ${r.b.username} (${r.messages.length} messages)`;
    $('#tb').innerHTML = r.messages.map(m => {
      const fromA = m.sender === r.a.id;
      const body = m.deleted ? '<em>deleted</em>' : (m.body ? esc(m.body).replace(/\n/g, '<br>') : '')
        + (m.once ? '<div><em>🔒 View-once media (not viewable by admins)</em></div>' : m.file ? `<div><a href="${BASE}/api/files/${esc(m.file)}?t=${tok}&dl=1">📎 ${esc(m.fname || 'file')}</a></div>` : '');
      return `<div class="tm ${fromA ? '' : 'r'}"><small><span class="who">${esc(fromA ? r.a.username : r.b.username)}</span> · ${when(m.created)}${m.reply_to ? ' · ↩ #' + m.reply_to : ''}${m.reaction ? ' · ' + m.reaction : ''}</small>${body}</div>`;
    }).join('') || 'No messages';
    $('#thr').hidden = false; $('#tb').scrollTop = 1e9; auditLog();
  } catch (e) { alert(e.message); }
}
document.addEventListener('click', e => {
  const b = e.target.closest('button[data-a]'); if (!b) return;
  if (b.dataset.a === 'view') openThread(b.dataset.x, b.dataset.y);
  else if (b.dataset.a === 'exp') download({ format: b.dataset.f, user: b.dataset.ua, with: b.dataset.ub });
});
let ct; $('#cq').oninput = () => { clearTimeout(ct); ct = setTimeout(convs, 250); };
$('#ex-go').onclick = () => download({ format: $('#ex-fmt').value, user: $('#ex-user').value, with: $('#ex-with').value, from: $('#ex-from').value, to: $('#ex-to').value });
$('#tcsv').onclick = () => download({ format: 'csv', user: cur.ua, with: cur.ub });
$('#tjson').onclick = () => download({ format: 'json', user: cur.ua, with: cur.ub });
$('#tx').onclick = () => $('#thr').hidden = true;
$('#thr').onclick = e => { if (e.target.id === 'thr') $('#thr').hidden = true; };

$('#ex-all-csv').onclick = () => download({ format: 'csv' });
$('#ex-all-json').onclick = () => download({ format: 'json' });
