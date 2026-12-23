'use strict';
const BASE = location.pathname.replace(/\/[^/]*$/, ''); // '' at the root, '/km-messenger' under a context path
const _alert = window.alert.bind(window);
window.alert = m => { if (m !== 'LOCKED') _alert(m); };
const $ = s => document.querySelector(s);
const el = (t, c, h) => { const e = document.createElement(t); if (c) e.className = c; if (h != null) e.innerHTML = h; return e; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const time = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const fmt = b => b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
const hue = s => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };

let tok = localStorage.getItem('km_t'), me, peer, msgs = [], sig = '', replyTo = null, pending = null, once = false, upURL = null;
let pins = [], pinI = 0, newCount = 0, mailAddr = '', pollTimer, tickN = 0, xhr, ttl = 0, lastTtl = 60, viewing = null;

const U = n => `${BASE}/api/files/${n}?t=${tok}`;
const av = u => u.avatar ? `<img src="${U(u.avatar)}" alt="">`
  : `<span style="background:hsl(${hue(u.username)} 60% 55%)">${esc(u.username[0].toUpperCase())}</span>`;
const avw = u => `<div class="aw"><div class="ava">${av(u)}</div>${u.online ? '<i class="dot-on"></i>' : ''}</div>`;
const kind = m => (m || '').startsWith('image/') ? 'img' : (m || '').startsWith('video/') ? 'vid' : (m || '').startsWith('audio/') ? 'aud' : 'doc';
const ICON = { img: '🖼 ', vid: '🎬 ', aud: '🎤 ', doc: '📄 ' };
const IC = {
  reply: '<path d="M9 17 4 12l5-5"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  dl: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  clock: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/><path d="M9 2h6"/>',
  once: '<circle cx="12" cy="12" r="10" stroke-dasharray="3 3"/><path d="M10 9.5 12 8v8"/>'
};
const ic = (n, s = 18) => `<svg class="ic" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${IC[n]}</svg>`;

async function api(p, o = {}) {
  o.headers = { ...(o.headers || {}), ...(tok ? { Authorization: 'Bearer ' + tok } : {}) };
  if (o.json) { o.body = JSON.stringify(o.json); o.headers['Content-Type'] = 'application/json'; o.method = o.method || 'POST'; }
  const r = await fetch(BASE + '/api' + p, o);
  const d = await r.json().catch(() => ({}));
  if (r.status === 423) { showLock(); throw new Error('LOCKED'); }
  if (r.status === 401 && tok && !p.startsWith('/auth/')) { signedOut(); throw new Error('Please log in again'); }
  if (!r.ok) throw new Error(d.message || 'Something went wrong');
  return d;
}

/* ---------------- auth ---------------- */
function note(m, bad) { const n = $('#note'); n.hidden = !m; n.textContent = m || ''; n.className = 'note' + (bad ? ' bad' : ''); }
function go(v) { document.querySelectorAll('#auth form').forEach(f => f.hidden = f.dataset.v !== v); }
function fill(v, email) { document.querySelector(`form[data-v=${v}] [name=email]`).value = email; }
document.querySelectorAll('[data-go]').forEach(a => a.onclick = () => { note(''); go(a.dataset.go); });
function form(v, fn) {
  document.querySelector(`form[data-v=${v}]`).onsubmit = async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target)), b = e.target.querySelector('.btn');
    b.disabled = true; note('');
    try { await fn(d); } catch (x) { note(x.message, true); }
    b.disabled = false;
  };
}
form('login', async d => {
  try {
    const r = await api('/auth/login', { json: d });
    if (r.decoy) return showFake(r.page);
    tok = r.token; me = r.user; localStorage.setItem('km_t', tok); start();
  } catch (x) {
    if (/not verified/i.test(x.message) && d.login.includes('@')) {
      mailAddr = d.login; fill('verify', mailAddr); go('verify');
      await api('/auth/resend', { json: { email: mailAddr } });
      return note('Your email is not verified yet. We sent you a new code.');
    }
    throw x;
  }
});
form('signup', async d => {
  if (d.password !== d.confirm) throw new Error('Passwords do not match');
  await api('/auth/signup', { json: { email: d.email, username: d.username, password: d.password } });
  mailAddr = d.email; fill('verify', mailAddr); go('verify');
  note('We sent a 6-digit code to ' + d.email + '. Enter it to verify.');
});
form('verify', async d => { await api('/auth/verify', { json: d }); go('login'); note('Email verified. You can log in now.'); });
form('forgot', async d => { await api('/auth/forgot', { json: d }); fill('reset', d.email); go('reset'); note('If that account exists, a reset code is on its way.'); });
form('reset', async d => { await api('/auth/reset', { json: d }); go('login'); note('Password updated. Log in with your new password.'); });
$('#resend').onclick = async () => {
  const e = document.querySelector('form[data-v=verify] [name=email]').value;
  if (!e) return note('Enter your email first', true);
  try { await api('/auth/resend', { json: { email: e } }); note('A new code was sent.'); } catch (x) { note(x.message, true); }
};
function signedOut() { clearInterval(pollTimer); tok = null; localStorage.removeItem('km_t'); location.reload(); }
$('#out').onclick = async () => { leaveChat(); try { await api('/auth/logout', { json: {} }); } catch { } signedOut(); };

/* ---------------- app start ---------------- */
function start() {
  started = true; locked = false;
  $('#auth').hidden = true; $('#app').hidden = false;
  $('#me').innerHTML = av(me);
  refreshChats();
  clearInterval(pollTimer);
  pollTimer = setInterval(() => { if (document.hidden || locked) return; if (peer) loadMsgs(); if (++tickN % 2 === 0) refreshChats(); }, 2500);
}
if (tok) api('/me').then(u => { me = u; if (u.locked) showLock(); else start(); }).catch(() => { tok = null; localStorage.removeItem('km_t'); });

/* ---------------- chat list ---------------- */
const preview = m => !m ? '' : m.deleted ? 'Message deleted'
  : (m.sender === me.id ? 'You: ' : '') + (m.body || (m.once ? 'View-once ' + (kind(m.mime) === 'vid' ? 'video' : 'photo') : ICON[kind(m.mime)] + (m.fname || 'Attachment')));
async function refreshChats() {
  let chats; try { chats = await api('/chats'); } catch { return; }
  const l = $('#list');
  l.innerHTML = chats.length ? '' : '<p class="hint">No chats yet.<br>Use the search bar to find people by user ID.</p>';
  chats.forEach(c => {
    const d = el('div', 'item' + (peer && peer.id === c.id ? ' on' : ''),
      `${avw(c)}<div class="mid"><b>${esc(c.username)}</b><span>${esc(preview(c.last))}</span></div>
       <div class="end"><small>${c.last ? time(c.last.created) : ''}</small><div class="row2"><span class="cnt" title="Messages with ${esc(c.username)}">${c.total} msgs</span>${c.unread ? `<i class="badge">${c.unread}</i>` : ''}</div></div>${c.unread ? `<i class="badge rb">${c.unread}</i>` : ''}`);
    d.onclick = () => openChat(c);
    l.append(d);
  });
}

/* ---------------- search (expands on focus, collapses when emptied) ---------------- */
const q = $('#q'); let qt;
q.onfocus = () => { $('#side').classList.add('searching'); find(); };
q.oninput = () => { clearTimeout(qt); qt = setTimeout(find, 200); };
q.onblur = () => setTimeout(() => { if (!q.value) closeSearch(); }, 150);
$('#qx').onclick = closeSearch;
function closeSearch() { q.value = ''; $('#side').classList.remove('searching'); $('#res').hidden = true; $('#list').hidden = false; q.blur(); }
async function find() {
  const v = q.value.trim(), r = $('#res');
  $('#list').hidden = true; r.hidden = false;
  if (!v) { r.innerHTML = '<p class="hint">Type a user ID to find people</p>'; return; }
  try {
    const us = await api('/users?q=' + encodeURIComponent(v));
    if (q.value.trim() !== v) return;
    r.innerHTML = us.length ? '' : '<p class="hint">No users found</p>';
    us.forEach(u => { const d = el('div', 'item', `${avw(u)}<div class="mid"><b>${esc(u.username)}</b><span>${u.online ? 'online' : 'Tap to start chatting'}</span></div><div class="end"><span class="cnt">${u.total} msgs</span></div>`); d.onclick = () => openChat(u); r.append(d); });
  } catch (x) { r.innerHTML = `<p class="hint">${esc(x.message)}</p>`; }
}

/* ---------------- open / close chat ---------------- */
function leaveChat() {
  if (!peer || !tok) return;
  fetch(BASE + '/api/chats/' + peer.id + '/left', { method: 'POST', keepalive: true, headers: { Authorization: 'Bearer ' + tok } }).catch(() => { });
}
window.addEventListener('pagehide', leaveChat);
function openChat(u) {
  if (peer && peer.id !== u.id) leaveChat();
  peer = u; msgs = []; sig = ''; newCount = 0; ttl = 0; setPending(null); setReply(null);
  $('#empty').hidden = true; $('#pane').hidden = false; $('#app').classList.add('chat-open');
  $('#pn').textContent = u.username; const pa = $('#pa'); pa.dataset.k = u.avatar || ''; pa.innerHTML = av(u); $('#pdot').hidden = !u.online;
  $('#ps').textContent = ''; $('#cnt').textContent = ''; $('#tbar').hidden = true; $('#tpop').hidden = true;
  upd(); closeSearch(); loadMsgs(true); refreshChats();
  if (!matchMedia('(pointer:coarse)').matches) $('#inp').focus();
}
function closeChat() {
  leaveChat(); peer = null; $('#app').classList.remove('chat-open'); $('#pane').hidden = true; $('#empty').hidden = false; refreshChats();
}
$('#back').onclick = closeChat;

const box = $('#msgs');
const atBottom = () => box.scrollHeight - box.scrollTop - box.clientHeight < 80;
const toBottom = smooth => box.scrollTo({ top: box.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
box.onscroll = () => { if (atBottom()) { newCount = 0; $('#down').hidden = true; } else $('#down').hidden = false; showCount(); };
$('#down').onclick = () => { toBottom(true); newCount = 0; showCount(); };
function showCount() { const d = $('#dn'); d.hidden = !newCount; d.textContent = newCount; }

function seen(t) {
  const d = new Date(t), n = new Date(), y = new Date(Date.now() - 864e5), tm = time(t);
  return d.toDateString() === n.toDateString() ? 'today at ' + tm : d.toDateString() === y.toDateString() ? 'yesterday at ' + tm
    : d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ' at ' + tm;
}
const TT = [[10, '10 seconds'], [60, '1 minute'], [120, '2 minutes'], [180, '3 minutes'], [300, '5 minutes'], [600, '10 minutes'], [1800, '30 minutes'], [3600, '1 hour'], [-1, 'Once viewed']];
const ttlLabel = v => (TT.find(x => x[0] === v) || [0, 'Off'])[1];

async function loadMsgs(force) {
  if (!peer) return;
  const id = peer.id;
  let r; try { r = await api('/messages/' + id); } catch { return; }
  if (!peer || peer.id !== id) return;
  me.perms = r.perms; peer = { ...peer, ...r.peer }; ttl = r.ttl; if (ttl) lastTtl = ttl;
  const s = JSON.stringify(r.messages);
  if (s !== sig) {
    const stick = force || atBottom(), prev = msgs.length;
    msgs = r.messages; sig = s; render();
    if (stick) toBottom(); else {
      const add = msgs.length - prev, lastIn = msgs.length && msgs[msgs.length - 1].sender !== me.id;
      if (add > 0 && lastIn) { newCount += add; showCount(); }
      $('#down').hidden = false;
    }
  }
  const live = msgs.filter(m => !m.deleted), sent = live.filter(m => m.sender === me.id).length;
  $('#cnt').textContent = live.length + ' messages'; $('#cnt').title = `${sent} sent · ${live.length - sent} received`;
  $('#ps').textContent = peer.online ? 'online' : 'offline' + (peer.last_seen ? ' · last seen ' + seen(peer.last_seen) : '');
  $('#ps').classList.toggle('on', !!peer.online); $('#pdot').hidden = !peer.online;
  const pa = $('#pa'), ak = peer.avatar || '';
  if (pa.dataset.k !== ak) { pa.dataset.k = ak; pa.innerHTML = av(peer); }
  $('#tbar').hidden = !ttl; $('#tbar').innerHTML = ttl ? `${ic('clock', 16)}<span>Disappearing messages · ${ttlLabel(ttl)}</span><button id="tchg">Change</button>` : '';
  if (ttl) $('#tchg').onclick = e => { e.stopPropagation(); togglePop(); };
  $('#tmr').classList.toggle('active', !!ttl);
  perms();
}
function perms() {
  const p = me.perms || {}; upd();
  document.querySelector('.clip').hidden = p.media === false;
  $('#dch').hidden = p.delete === false; $('#tmr').hidden = p.timer === false;
}

/* ---------------- render messages ---------------- */
function dayLabel(t) {
  const d = new Date(t), n = new Date(), y = new Date(Date.now() - 864e5);
  return d.toDateString() === n.toDateString() ? 'Today' : d.toDateString() === y.toDateString() ? 'Yesterday' : d.toLocaleDateString([], { dateStyle: 'medium' });
}
function render() {
  const keep = box.scrollTop; box.innerHTML = ''; let day = '';
  msgs.forEach(m => {
    const d = new Date(m.created).toDateString();
    if (d !== day) { day = d; box.append(el('div', 'day', dayLabel(m.created))); }
    box.append(bubble(m));
  });
  box.scrollTop = keep;
  pins = msgs.filter(m => m.pinned && !m.deleted); pinBar();
}
function mediaHtml(m) {
  const mine = m.sender === me.id, k = kind(m.mime), lab = k === 'vid' ? 'Video' : 'Photo';
  if (m.once) {
    if (!m.file || m.viewed) return `<div class="once done">${ic('once', 24)}<span>${lab} · Opened</span></div>`;
    if (mine) return `<div class="once">${ic('once', 24)}<span>${lab} · View once</span></div>`;
    return `<button class="once open" data-open="1">${ic('once', 24)}<span>${lab} · Tap to view</span></button>`;
  }
  const u = U(m.file);
  if (k === 'img') return `<img class="mi" src="${u}" loading="lazy" alt="${esc(m.fname)}" onclick="window.open('${u}')">`;
  if (k === 'vid') return `<video class="mv" src="${u}" controls preload="metadata" playsinline></video>`;
  if (k === 'aud') return `<audio src="${u}" controls preload="metadata"></audio>`;
  return `<a class="doc" href="${u}&dl=1"><span>📄</span><span>${esc(m.fname || 'File')}</span></a>`;
}
function bubble(m) {
  const mine = m.sender === me.id, d = el('div', 'b ' + (mine ? 'out' : 'in')); d.id = 'm' + m.id;
  let h = '';
  if (m.deleted) h = '<em class="del">🚫 This message was deleted</em>';
  else {
    if (m.reply_to) {
      const o = msgs.find(x => x.id === m.reply_to);
      h += `<div class="quote" data-q="${m.reply_to}"><b>${o ? (o.sender === me.id ? 'You' : esc(peer.username)) : ''}</b><span>${o ? (o.deleted ? 'Deleted message' : esc(o.body || o.fname || 'Attachment')) : 'Message unavailable'}</span></div>`;
    }
    if (m.once || m.file) h += mediaHtml(m);
    if (m.body) h += `<div class="t">${esc(m.body).replace(/\n/g, '<br>')}</div>`;
  }
  h += `<div class="meta">${m.pinned && !m.deleted ? '📌' : ''}${m.ttl && !m.deleted ? `<span class="tt" title="Disappearing message">${ic('clock', 13)}</span>` : ''}<span>${time(m.created)}</span>${mine && !m.deleted ? `<span class="tk ${m.read_at ? 'seen' : ''}" title="${m.read_at ? 'Seen' : 'Sent'}">${m.read_at ? 'u2713u2713' : 'u2713'}</span>` : ''}</div>`;
  if (m.reaction && !m.deleted) h += `<span class="rx">${m.reaction}</span>`;
  d.innerHTML = h;
  if (!m.deleted) d.insertAdjacentHTML('beforeend', tools(m));
  d.onclick = e => {
    const tb = e.target.closest('.hv button');
    if (tb) { e.stopPropagation(); return action(m, tb.dataset.a, tb.dataset.e); }
    if (e.target.closest('.hv')) return;
    if (e.target.closest('[data-open]')) return openOnce(m);
    const qt = e.target.closest('.quote');
    if (qt) return jump(+qt.dataset.q);
    if (e.target.closest('a,video,audio,img.mi') || m.deleted) return;
    openMenu(e, m);
  };
  return d;
}
function jump(id) {
  const e = $('#m' + id); if (!e) return;
  e.scrollIntoView({ block: 'center', behavior: 'smooth' });
  e.classList.add('flash'); setTimeout(() => e.classList.remove('flash'), 1300);
}
function pinBar() {
  const p = $('#pin');
  if (!pins.length) { p.hidden = true; return; }
  pinI %= pins.length; const m = pins[pinI];
  p.hidden = false;
  p.innerHTML = `<i></i><div><b>Pinned message${pins.length > 1 ? ` ${pinI + 1}/${pins.length}` : ''}</b><span>${esc(m.body || m.fname || 'Attachment')}</span></div>`;
  p.onclick = () => { jump(m.id); pinI = (pinI + 1) % pins.length; pinBar(); };
}

/* ---------------- view-once media ---------------- */
async function openOnce(m) {
  try { await api(`/messages/${m.id}/open`, { json: {} }); } catch (x) { loadMsgs(); return alert(x.message); }
  const u = U(m.file);
  $('#vwb').innerHTML = kind(m.mime) === 'vid'
    ? `<video src="${u}" controls autoplay playsinline controlsList="nodownload noremoteplayback" disablePictureInPicture></video>`
    : `<img src="${u}" alt="">`;
  $('#vw').hidden = false; viewing = m.id;
}
async function closeOnce() {
  if (!viewing) return;
  const id = viewing; viewing = null; $('#vw').hidden = true; $('#vwb').innerHTML = '';
  try { await api(`/messages/${id}/consume`, { json: {} }); } catch { }
  loadMsgs();
}
$('#vwx').onclick = closeOnce;
$('#vw').oncontextmenu = e => e.preventDefault();

/* ---------------- dialogs ---------------- */
function choose(title, desc, opts) {
  return new Promise(res => {
    $('#dt').textContent = title; $('#dd').textContent = desc || '';
    const o = $('#do'); o.innerHTML = '';
    const done = v => { $('#dlg').hidden = true; res(v); };
    opts.forEach(([label, val, cls]) => { const b = el('button', cls || '', esc(label)); b.onclick = () => done(val); o.append(b); });
    const c = el('button', 'cancel', 'Cancel'); c.onclick = () => done(null); o.append(c);
    $('#dlg').hidden = false;
  });
}

/* ---------------- message actions: hover toolbar + click menu ---------------- */
const EM = ['\uD83D\uDC4D', '\u2764\uFE0F', '\uD83D\uDE02', '\uD83D\uDE2E', '\uD83D\uDE22', '\uD83D\uDE4F'];
function tools(m) {
  const canDel = !me.perms || me.perms.delete !== false;
  return `<div class="hv">${EM.map(x => `<button data-a="react" data-e="${x}" title="React">${x}</button>`).join('')}<i></i>
    <button data-a="reply" title="Reply">${ic('reply')}</button>
    <button data-a="pin" title="${m.pinned ? 'Unpin' : 'Pin'}">${ic('pin')}</button>
    ${m.file && !m.once ? `<button data-a="dl" title="Download">${ic('dl')}</button>` : ''}
    ${canDel ? `<button data-a="del" class="red" title="Delete">${ic('trash')}</button>` : ''}</div>`;
}
async function action(m, a, val) {
  try {
    if (a === 'react') await api(`/messages/${m.id}/react`, { json: { emoji: val } });
    else if (a === 'reply') return setReply(m);
    else if (a === 'pin') await api(`/messages/${m.id}/pin`, { json: {} });
    else if (a === 'copy') return navigator.clipboard?.writeText(m.body);
    else if (a === 'dl') { const l = el('a'); l.href = U(m.file) + '&dl=1'; l.download = m.fname || ''; document.body.append(l); l.click(); return l.remove(); }
    else if (a === 'del') {
      const mine = m.sender === me.id;
      const v = await choose('Delete message', mine ? 'Choose how to delete it.' : 'It will be removed from your chat only.',
        mine ? [['Delete for everyone', 'all', 'red'], ['Delete for me', 'me']] : [['Delete for me', 'me', 'red']]);
      if (!v) return;
      if (v === 'all') await api('/messages/' + m.id, { method: 'DELETE' }); else await api(`/messages/${m.id}/hide`, { json: {} });
    }
    loadMsgs();
  } catch (x) { alert(x.message); }
}
function openMenu(e, m) {
  e.stopPropagation();
  const mn = $('#menu'), canDel = !me.perms || me.perms.delete !== false;
  mn.innerHTML = `<div class="em">${EM.map(x => `<button data-a="react" data-e="${x}">${x}</button>`).join('')}</div>
    <button data-a="reply">${ic('reply')} Reply</button><button data-a="pin">${ic('pin')} ${m.pinned ? 'Unpin' : 'Pin'}</button>
    ${m.file && !m.once ? `<button data-a="dl">${ic('dl')} Download</button>` : ''}${m.body ? `<button data-a="copy">${ic('copy')} Copy text</button>` : ''}
    ${canDel ? `<button data-a="del" class="red">${ic('trash')} Delete</button>` : ''}`;
  mn.hidden = false;
  mn.style.left = Math.max(8, Math.min(e.clientX, innerWidth - mn.offsetWidth - 8)) + 'px';
  mn.style.top = Math.max(8, Math.min(e.clientY, innerHeight - mn.offsetHeight - 8)) + 'px';
  mn.onclick = ev => { const b = ev.target.closest('button'); if (!b) return; mn.hidden = true; action(m, b.dataset.a, b.dataset.e); };
}
document.addEventListener('click', () => { $('#menu').hidden = true; $('#tpop').hidden = true; });
function setReply(m) {
  replyTo = m; const r = $('#rb'); r.hidden = !m;
  if (m) {
    r.innerHTML = `<div><b>Reply to ${m.sender === me.id ? 'yourself' : esc(peer.username)}</b><span>${esc(m.body || m.fname || 'Attachment')}</span></div><button id="rx" aria-label="Cancel reply">✕</button>`;
    $('#rx').onclick = () => setReply(null); inp.focus();
  }
}

/* ---------------- delete whole chat ---------------- */
$('#dch').onclick = async () => {
  const v = await choose('Delete this chat?', `All messages are removed from your view. ${peer.username} keeps their own copy.`, [['Delete chat', 'y', 'red']]);
  if (!v) return;
  try { await api('/chats/' + peer.id + '/clear', { json: {} }); } catch (x) { return alert(x.message); }
  closeChat();
};

/* ---------------- disappearing messages ---------------- */
function togglePop() {
  const p = $('#tpop'), open = !p.hidden;
  if (open) { p.hidden = true; return; }
  drawPop(); p.hidden = false;
  const b = $('#tmr').getBoundingClientRect();
  p.style.top = (b.bottom + 6) + 'px'; p.style.left = Math.max(8, Math.min(b.right - p.offsetWidth, innerWidth - p.offsetWidth - 8)) + 'px';
}
function drawPop() {
  const p = $('#tpop');
  p.innerHTML = `<label class="sw"><span><b>Disappearing messages</b><small>${ttl ? 'On · ' + ttlLabel(ttl) : 'Off'}</small></span><input type="checkbox" id="tsw" ${ttl ? 'checked' : ''}><i></i></label>
    <p class="mut tn">New messages in this chat disappear after the chosen time once they are read.</p>
    <div class="tl">${TT.map(([v, l]) => `<button data-v="${v}" class="${ttl === v ? 'on' : ''}">${l}${ttl === v ? ' u2713' : ''}</button>`).join('')}</div>`;
  p.onclick = e => { e.stopPropagation(); const b = e.target.closest('.tl button'); if (b) setTtl(+b.dataset.v); };
  $('#tsw').onchange = e => setTtl(e.target.checked ? (lastTtl || 60) : 0);
}
async function setTtl(v) {
  try { await api('/chats/' + peer.id + '/ttl', { json: { ttl: v } }); } catch (x) { drawPop(); return alert(x.message); }
  ttl = v; if (v) lastTtl = v; drawPop(); loadMsgs();
}
$('#tmr').onclick = e => { e.stopPropagation(); togglePop(); };

/* ---------------- composer: text, files (preview, view once, progress), voice ---------------- */
const inp = $('#inp');
const upd = () => { const has = inp.value.trim() || pending, nm = me && me.perms && me.perms.media === false; $('#snd').hidden = !has; $('#mic').hidden = !!has || nm; };
inp.oninput = () => { inp.style.height = 'auto'; inp.style.height = Math.min(inp.scrollHeight, 140) + 'px'; upd(); };
inp.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer:coarse)').matches) { e.preventDefault(); send(); } };
$('#snd').onclick = () => rec ? rec.stop() : send();

const RING = 119.4;
function showCard(f, busy) {
  const c = $('#up'); c.hidden = !f; if (upURL) { URL.revokeObjectURL(upURL); upURL = null; }
  if (!f) return;
  const k = kind(f.type); c.classList.toggle('busy', !!busy);
  if (k === 'img') upURL = URL.createObjectURL(f);
  $('#uth').innerHTML = (k === 'img' ? `<img src="${upURL}" alt="">` : `<span>${k === 'vid' ? '🎬' : k === 'aud' ? '🎤' : '📄'}</span>`)
    + '<svg class="ring" viewBox="0 0 44 44"><circle cx="22" cy="22" r="19"/><circle id="rg" cx="22" cy="22" r="19"/></svg>';
  $('#un').textContent = f.name; $('#us').textContent = busy ? 'Uploading… 0%' : fmt(f.size);
  $('#uo').hidden = !(k === 'img' || k === 'vid') || !!busy; $('#uo').classList.toggle('on', once);
}
function setPending(f) { pending = f; once = false; showCard(f, false); upd(); }
$('#uo').onclick = () => { once = !once; $('#uo').classList.toggle('on', once); };
$('#file').onchange = e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  if (f.size > 500 * 1048576) return alert('The maximum file size is 500 MB');
  setPending(f);
};
$('#ux').onclick = () => { if (xhr && xhr.readyState !== 4) xhr.abort(); setPending(null); showCard(null); };

function send() {
  if (!peer) return;
  const text = inp.value.trim(), f = pending, vo = once && f && ['img', 'vid'].includes(kind(f.type));
  if (!text && !f) return;
  const fd = new FormData();
  if (text) fd.append('text', text);
  if (replyTo) fd.append('replyTo', replyTo.id);
  if (f) { fd.append('file', f, f.name); if (vo) fd.append('once', 'true'); }
  inp.value = ''; inp.style.height = 'auto'; setReply(null); pending = null; once = false; upd();
  xhr = new XMLHttpRequest();
  xhr.open('POST', BASE + '/api/messages/' + peer.id);
  xhr.setRequestHeader('Authorization', 'Bearer ' + tok);
  if (f) {
    showCard(f, true);
    xhr.upload.onprogress = e => {
      bump(); if (!e.lengthComputable) return;
      const p = e.loaded / e.total; const rg = $('#rg'); if (rg) rg.style.strokeDashoffset = RING * (1 - p);
      $('#us').textContent = 'Uploading… ' + Math.round(p * 100) + '%';
    };
  }
  xhr.onloadend = () => {
    showCard(null);
    if (xhr.status >= 400) { let m = 'Could not send. Try again.'; try { m = JSON.parse(xhr.responseText).message || m; } catch { } alert(m); }
    loadMsgs(true); refreshChats();
  };
  xhr.send(fd);
}

let rec, rt, cancelled;
const cbar = document.querySelector('.cb');
$('#mic').onclick = async () => {
  if (!navigator.mediaDevices || !window.MediaRecorder) return alert('Voice notes need a modern browser and an HTTPS connection (or localhost)');
  try {
    const st = await navigator.mediaDevices.getUserMedia({ audio: true }), ch = [];
    const mt = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
    rec = new MediaRecorder(st, mt ? { mimeType: mt } : {}); cancelled = false;
    rec.ondataavailable = e => ch.push(e.data);
    rec.onstop = () => {
      st.getTracks().forEach(t => t.stop()); clearInterval(rt);
      cbar.classList.remove('rec');
      const type = (rec.mimeType || 'audio/webm').split(';')[0]; rec = null;
      if (!cancelled && ch.length) { pending = new File(ch, 'voice-' + Date.now() + (type.includes('mp4') ? '.m4a' : '.webm'), { type }); once = false; send(); }
      upd();
    };
    rec.start();
    let s = 0; $('#vt').textContent = '0:00';
    rt = setInterval(() => { s++; $('#vt').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }, 1000);
    cbar.classList.add('rec'); $('#snd').hidden = false; $('#mic').hidden = true;
  } catch { alert('Microphone access was blocked. Allow it in your browser settings.'); }
};
$('#vx').onclick = () => { cancelled = true; if (rec) rec.stop(); };

/* ---------------- profile picture ---------------- */
function paintProfile() {
  $('#pbig').innerHTML = av(me); $('#pu').textContent = me.username; $('#pe').textContent = me.email; $('#me').innerHTML = av(me);
  const ok = !me.perms || me.perms.photo !== false;
  $('#pr').hidden = !me.avatar || !ok; $('#pchg').hidden = !ok;
  paintSecurity();
}
$('#me').onclick = () => { paintProfile(); $('#prof').hidden = false; };
$('#px').onclick = () => $('#prof').hidden = true;
$('#prof').onclick = e => { if (e.target.id === 'prof') $('#prof').hidden = true; };
$('#pf').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const fd = new FormData(); fd.append('file', f);
  try { await api('/me/avatar', { method: 'POST', body: fd }); me = await api('/me'); paintProfile(); refreshChats(); } catch (x) { alert(x.message); }
};
$('#pr').onclick = async () => {
  try { await api('/me/avatar', { method: 'DELETE' }); me = await api('/me'); paintProfile(); refreshChats(); } catch (x) { alert(x.message); }
};

/* ---------------- view the other person's profile picture ---------------- */
function showProfile(u) {
  $('#pvb').innerHTML = av(u);
  $('#pvn').textContent = u.username;
  $('#pvs').textContent = u.online ? 'online' : (u.last_seen ? 'last seen ' + seen(u.last_seen) : '');
  $('#pv').hidden = false;
}
document.querySelector('.ch .aw').onclick = () => { if (peer) showProfile(peer); };
document.querySelector('.ch .who').onclick = () => { if (peer) showProfile(peer); };
$('#pvx').onclick = () => $('#pv').hidden = true;
$('#pv').onclick = e => { if (e.target.id === 'pv') $('#pv').hidden = true; };
document.addEventListener('keydown', e => { if (e.key === 'Escape') { $('#pv').hidden = true; $('#prof').hidden = true; } });

/* ---------------- session lock, decoy password ---------------- */
let locked = false, started = false, lastPing = 0;
function showLock() {
  if (locked) return; locked = true;
  if (viewing) { viewing = null; $('#vw').hidden = true; $('#vwb').innerHTML = ''; }
  if (typeof rec !== 'undefined' && rec) { cancelled = true; rec.stop(); }
  if (me) { $('#lav').innerHTML = `<span style="background:hsl(${hue(me.username)} 60% 55%)">${esc(me.username[0].toUpperCase())}</span>`; $('#lname').textContent = me.username; }
  ['#tpop', '#menu', '#prof', '#pv', '#dlg'].forEach(s => $(s).hidden = true);
  $('#lerr').hidden = true; $('#lpw').value = ''; $('#lock').hidden = false;
  setTimeout(() => $('#lpw').focus(), 50);
}
function showFake(code) {
  const N = { '404': 'Not Found', '502': 'Bad Gateway', '504': 'Gateway Time-out' }, t = code + ' ' + (N[code] || N['504']);
  clearInterval(pollTimer); locked = true;
  document.open();
  document.write('<!doctype html><html><head><meta charset="utf-8"><title>' + t + '</title></head><body><center><h1>' + t + '</h1></center><hr><center>nginx</center></body></html>');
  document.close();
}
$('#lform').onsubmit = async e => {
  e.preventDefault();
  const b = e.target.querySelector('.btn'); b.disabled = true; $('#lerr').hidden = true;
  try {
    const r = await api('/auth/unlock', { json: { password: $('#lpw').value } });
    if (r.mode === 'decoy') return showFake(r.page);
    locked = false; $('#lock').hidden = true; $('#lpw').value = ''; lastPing = 0;
    if (!started) start(); else { refreshChats(); if (peer) loadMsgs(true); }
  } catch (x) { $('#lerr').textContent = x.message; $('#lerr').hidden = false; $('#lpw').select(); }
  b.disabled = false;
};
$('#lout').onclick = async () => { try { await api('/auth/logout', { json: {} }); } catch { } signedOut(); };
$('#lk').onclick = async () => { try { await api('/auth/lock', { json: {} }); } catch { } showLock(); };

/* any real activity keeps the session open (media playback and uploads count too) */
function bump() {
  if (!tok || !started || locked) return;
  const t = Date.now(); if (t - lastPing < 5000) return; lastPing = t;
  api('/auth/activity', { json: {} }).catch(() => { });
}
['mousemove', 'mousedown', 'keydown', 'touchstart', 'wheel', 'scroll', 'timeupdate'].forEach(ev => window.addEventListener(ev, bump, { passive: true, capture: true }));

/* settings in the profile popup */
function paintSecurity() {
  $('#lks').value = String(me.lockSecs ?? 30); $('#dpg').value = me.fakePage || '504';
  $('#drem').hidden = !me.hasDecoy; $('#dmsg').textContent = me.hasDecoy ? 'A decoy password is set.' : 'No decoy password set.';
}
$('#lks').onchange = async e => {
  try { await api('/me/lock-timeout', { json: { secs: +e.target.value } }); me.lockSecs = +e.target.value; } catch (x) { alert(x.message); paintSecurity(); }
};
async function saveDecoy(remove) {
  try {
    await api('/me/decoy', { json: { current: $('#dcur').value, decoy: $('#dnew').value, page: $('#dpg').value, remove: remove ? 'true' : '' } });
    me = await api('/me'); $('#dcur').value = ''; $('#dnew').value = ''; paintSecurity();
    $('#dmsg').textContent = remove ? 'Decoy password removed.' : 'Decoy password saved.';
  } catch (x) { $('#dmsg').textContent = x.message; }
}
$('#dsave').onclick = () => saveDecoy(false);
$('#drem').onclick = () => saveDecoy(true);
