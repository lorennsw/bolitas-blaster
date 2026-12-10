// Bolitas Blaster - cliente
(() => {
const $ = s => document.querySelector(s);
const COLORS = ['#ff4d6d', '#4dabff', '#ffd43b', '#51cf66', '#cc5de8', '#ff922b', '#22d3ee', '#f783ac', '#a9e34b', '#f8f9fa'];
const R = 22, SPEED = 270, DASH_SPEED = 820, DASH_TIME = 170;
const POWER_INFO = {
  triple: { c: '#ffd43b', s: '3', n: 'Triple', d: 9000 },
  rapid: { c: '#ff922b', s: '»', n: 'Rápido', d: 8000 },
  shield: { c: '#4dabff', s: '◆', n: 'Escudo' },
  heal: { c: '#51cf66', s: '+', n: 'Curación' },
  speed: { c: '#cc5de8', s: '➤', n: 'Velocidad', d: 8000 },
};
const socket = io();

// ---------------- Estado ----------------
let myId = null, lobby = null, map = null, screen = 'menu';
let snaps = [];                // historial de estados recibidos
let latest = null;             // último estado
let pred = null;               // posición predicha del jugador local
let particles = [], floaters = [], feed = [];
let shake = 0, cam = { x: 1200, y: 800 }, endsAt = 0;
let knownBullets = new Set();
let wasAlive = false;
let myColor = localStorage.getItem('bb_color') || COLORS[Math.floor(Math.random() * COLORS.length)];

// ---------------- Menú ----------------
function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id));
  screen = id;
}
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2200);
}
$('#name').value = localStorage.getItem('bb_name') || '';
const params = new URLSearchParams(location.search);
if (params.get('sala')) $('#code').value = params.get('sala').toUpperCase();

function renderColors() {
  $('#colors').innerHTML = '';
  for (const c of COLORS) {
    const b = document.createElement('button');
    b.style.background = c;
    if (c === myColor) b.className = 'sel';
    b.onclick = () => { myColor = c; localStorage.setItem('bb_color', c); renderColors(); Sound.play('click'); };
    $('#colors').appendChild(b);
  }
}
renderColors();

function myName() {
  const n = $('#name').value.trim() || 'Jugador' + Math.floor(Math.random() * 100);
  localStorage.setItem('bb_name', n);
  return n;
}
$('#btnCreate').onclick = () => { Sound.unlock(); socket.emit('create', { name: myName(), color: myColor }); };
$('#btnJoin').onclick = () => {
  Sound.unlock();
  const code = $('#code').value.trim().toUpperCase();
  if (code.length !== 4) return ($('#menuError').textContent = 'El código tiene 4 letras.');
  socket.emit('join', { code, name: myName(), color: myColor });
};
$('#code').addEventListener('keydown', e => { if (e.key === 'Enter') $('#btnJoin').click(); });
$('#btnHelp').onclick = () => show('help');
document.querySelectorAll('[data-back]').forEach(b => (b.onclick = () => show('menu')));

socket.on('errorMsg', m => { $('#menuError').textContent = m; Sound.play('hurt'); });
socket.on('disconnect', () => { if (screen !== 'menu') { toast('Conexión perdida con el servidor'); show('menu'); } });

// ---------------- Sala ----------------
socket.on('joined', ({ code, you }) => {
  myId = you;
  $('#menuError').textContent = '';
  history.replaceState(null, '', '?sala=' + code);
  fetch('/info').then(r => r.json()).then(info => {
    const local = ['localhost', '127.0.0.1'].includes(location.hostname);
    if (local && info.ips.length) {
      $('#lanInfo').innerHTML = 'Amigos en tu misma WiFi: abran ' + info.ips.map(ip => `<code>http://${ip}:${info.port}</code>`).join(' o ') + ' y pongan el código.';
    } else $('#lanInfo').innerHTML = `Comparte el código o el enlace: <code>${location.host}</code>`;
  }).catch(() => {});
});

socket.on('lobby', info => {
  lobby = info;
  document.body.classList.toggle('is-host', info.hostId === myId);
  $('#roomCode').textContent = info.code;
  $('#pCount').textContent = `(${info.players.length}/10)`;
  $('#playerList').innerHTML = info.players.map(p =>
    `<li><span class="dot" style="color:${p.color}"></span>${esc(p.name)}${p.id === myId ? ' <span class="muted">(tú)</span>' : ''}${p.id === info.hostId ? '<span class="badge">Anfitrión</span>' : ''}</li>`).join('');
  for (const seg of document.querySelectorAll('.seg')) {
    const v = info.settings[seg.dataset.key];
    seg.classList.toggle('locked', info.hostId !== myId);
    seg.querySelectorAll('button').forEach(b => b.classList.toggle('sel', +b.dataset.v === v));
  }
  if (info.state === 'lobby' && screen !== 'lobby' && screen !== 'menu' && screen !== 'help') {
    $('#results').classList.remove('show');
    show('lobby');
  } else if (screen === 'menu' && info.state !== 'playing') show('lobby');
});
document.querySelectorAll('.seg button').forEach(b => b.onclick = () => {
  if (!lobby || lobby.hostId !== myId) return;
  Sound.play('click');
  socket.emit('settings', { ...lobby.settings, [b.parentElement.dataset.key]: +b.dataset.v });
});
$('#btnAddBot').onclick = () => { Sound.play('click'); socket.emit('addBot'); };
$('#btnRemoveBot').onclick = () => { Sound.play('click'); socket.emit('removeBot'); };
$('#btnStart').onclick = () => socket.emit('start');
$('#btnLeave').onclick = () => { socket.emit('leave'); history.replaceState(null, '', '/'); show('menu'); };
$('#btnCopy').onclick = () => {
  const url = location.origin + '/?sala=' + lobby.code;
  (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => toast('¡Enlace copiado!'), () => toast(url));
};
$('#btnExit').onclick = () => { socket.emit('leave'); history.replaceState(null, '', '/'); show('menu'); };
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// ---------------- Partida ----------------
socket.on('start', data => {
  map = data.map; endsAt = data.endsAt;
  snaps = []; latest = null; pred = null; particles = []; floaters = []; feed = [];
  knownBullets.clear(); wasAlive = false;
  $('#feed').innerHTML = ''; $('#results').classList.remove('show');
  $('#goal').textContent = `Primero en llegar a ${data.settings.killTarget} bajas`;
  show('game'); resize();
  banner('¡A LUCHAR!', '#ffd43b');
  Sound.play('start');
});

socket.on('state', s => {
  const now = performance.now();
  const players = new Map();
  for (const a of s.p) players.set(a[0], {
    id: a[0], x: a[1], y: a[2], angle: a[3], hp: a[4], alive: !!a[5], shield: a[6], power: a[7],
    kills: a[8], deaths: a[9], respawn: a[10], dashCd: a[11], spawnShield: !!a[12], vx: a[13], vy: a[14], powerLeft: a[15],
  });
  const snap = { at: now, players, bullets: s.b, powerups: s.u };
  snaps.push(snap);
  while (snaps.length > 30) snaps.shift();
  latest = snap; endsAt = s.endsAt;
  for (const b of s.b) if (!knownBullets.has(b[0])) {
    knownBullets.add(b[0]);
    if (b[6] === myId) Sound.play('shoot');
    else if (pred && Math.hypot(b[1] - pred.x, b[2] - pred.y) < 700) Sound.play('shootFar');
  }
  if (knownBullets.size > 2000) knownBullets = new Set(s.b.map(b => b[0]));
  for (const e of s.e) handleEvent(e);
});

function handleEvent(e) {
  const near = pred ? Math.max(0, 1 - Math.hypot(e.x - pred.x, e.y - pred.y) / 1100) : 1;
  switch (e.t) {
    case 'spark': burst(e.x, e.y, e.c, 5, 140, 0.25, 2.5); break;
    case 'hit':
      burst(e.x, e.y, e.c, 10, 220, 0.4, 3.5);
      if (e.id === myId) { shake = Math.max(shake, 10); Sound.play('hurt'); flash = 0.35; }
      else if (e.by === myId) { Sound.play('hit'); hitMarker = 0.15; }
      break;
    case 'death':
      burst(e.x, e.y, e.c, 40, 420, 0.9, 6); burst(e.x, e.y, '#ffffff', 12, 250, 0.5, 3);
      rings.push({ x: e.x, y: e.y, c: e.c, t: 0 });
      if (near > 0) Sound.play('boom', near);
      if (e.id === myId) shake = 22;
      break;
    case 'kill': {
      addFeed(e);
      if (e.kid === myId) {
        const msgs = { 2: '¡DOBLE BAJA!', 3: '¡TRIPLE BAJA!', 4: '¡IMPARABLE!', 5: '¡LEYENDA!' };
        banner(msgs[Math.min(e.streak, 5)] || '¡BAJA!', e.kc);
        Sound.play('kill');
      } else if (e.vid === myId) banner(`Te eliminó ${e.k}`, e.kc);
      break;
    }
    case 'pickup':
      burst(e.x, e.y, POWER_INFO[e.k].c, 18, 200, 0.5, 4);
      if (e.id === myId) { Sound.play('power'); floaters.push({ x: e.x, y: e.y, text: POWER_INFO[e.k].n + '!', c: POWER_INFO[e.k].c, t: 0 }); }
      break;
    case 'dash':
      burst(e.x, e.y, e.c, 12, 160, 0.35, 3);
      if (e.id === myId) Sound.play('dash');
      break;
  }
}

socket.on('end', ({ ranking }) => {
  const w = ranking[0];
  $('#winner').innerHTML = w ? `🏆 <span style="color:${w.color}">${esc(w.name)}</span> gana` : '¡Fin!';
  $('#ranking').innerHTML = ranking.map((p, i) =>
    `<li style="animation-delay:${i * 0.08}s"><span class="pos">${i + 1}</span><span class="dot" style="background:${p.color}"></span>${esc(p.name)}${p.id === myId ? ' <span class="muted">(tú)</span>' : ''}<span class="k">${p.kills} bajas · ${p.deaths} muertes</span></li>`).join('');
  $('#results').classList.add('show');
  Sound.play(w && w.id === myId ? 'win' : 'end');
});

function addFeed(e) {
  const d = document.createElement('div');
  d.innerHTML = `<span style="color:${e.kc}">${esc(e.k)}</span> 💥 <span style="color:${e.vc}">${esc(e.v)}</span>`;
  $('#feed').prepend(d);
  while ($('#feed').children.length > 5) $('#feed').lastChild.remove();
  setTimeout(() => d.remove(), 5000);
}
function banner(text, color) {
  const b = $('#banner'); b.textContent = text; b.style.color = color;
  b.classList.add('show'); clearTimeout(banner.t);
  banner.t = setTimeout(() => b.classList.remove('show'), 1400);
}

// ---------------- Entrada ----------------
const keys = {};
const mouse = { x: 0, y: 0, down: false };
let aimAngle = 0, dashQueued = false;
const touch = { on: false, move: { id: null, x: 0, y: 0, dx: 0, dy: 0 }, aim: { id: null, x: 0, y: 0, dx: 0, dy: 0 } };

addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  keys[e.code] = true;
  if (screen === 'game' && (e.code === 'Space' || e.code.startsWith('Shift'))) { dashQueued = true; e.preventDefault(); }
  if (e.code === 'Tab') { e.preventDefault(); $('#scoreboard').classList.add('show'); }
});
addEventListener('keyup', e => {
  keys[e.code] = false;
  if (e.code === 'Tab') $('#scoreboard').classList.remove('show');
});
addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouse.down = false; });
const view = $('#view');
view.addEventListener('mousemove', e => { mouse.x = e.clientX; mouse.y = e.clientY; });
view.addEventListener('mousedown', e => { if (e.button === 0) mouse.down = true; if (e.button === 2) dashQueued = true; Sound.unlock(); });
addEventListener('mouseup', e => { if (e.button === 0) mouse.down = false; });
view.addEventListener('contextmenu', e => e.preventDefault());

// Táctil: mitad izquierda mueve, mitad derecha apunta+dispara
function stickEl(side) { return side === 'move' ? $('#stickL') : $('#stickR'); }
function setStick(side, dx, dy) {
  const k = stickEl(side).firstElementChild;
  k.style.transform = `translate(${dx * 40}px, ${dy * 40}px)`;
}
view.addEventListener('touchstart', e => {
  e.preventDefault(); Sound.unlock();
  if (!touch.on) { touch.on = true; document.body.classList.add('touch-on'); }
  for (const t of e.changedTouches) {
    const side = t.clientX < innerWidth / 2 ? 'move' : 'aim';
    const s = touch[side];
    if (s.id !== null) continue;
    s.id = t.identifier; s.x = t.clientX; s.y = t.clientY; s.dx = s.dy = 0;
    const el = stickEl(side);
    el.style.left = (t.clientX - 65) + 'px'; el.style.top = (t.clientY - 65) + 'px'; el.style.right = el.style.bottom = 'auto';
  }
}, { passive: false });
view.addEventListener('touchmove', e => {
  e.preventDefault();
  for (const t of e.changedTouches) for (const side of ['move', 'aim']) {
    const s = touch[side];
    if (s.id !== t.identifier) continue;
    let dx = (t.clientX - s.x) / 50, dy = (t.clientY - s.y) / 50;
    const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
    s.dx = dx; s.dy = dy; setStick(side, dx, dy);
  }
}, { passive: false });
function touchEnd(e) {
  for (const t of e.changedTouches) for (const side of ['move', 'aim']) {
    const s = touch[side];
    if (s.id === t.identifier) { s.id = null; s.dx = s.dy = 0; setStick(side, 0, 0); }
  }
}
view.addEventListener('touchend', touchEnd);
view.addEventListener('touchcancel', touchEnd);
$('#btnDash').addEventListener('touchstart', e => { e.preventDefault(); dashQueued = true; }, { passive: false });

function currentInput() {
  let mx = 0, my = 0, shoot = false;
  if (keys.KeyW || keys.ArrowUp) my -= 1;
  if (keys.KeyS || keys.ArrowDown) my += 1;
  if (keys.KeyA || keys.ArrowLeft) mx -= 1;
  if (keys.KeyD || keys.ArrowRight) mx += 1;
  if (touch.on) {
    if (touch.move.id !== null) { mx = touch.move.dx; my = touch.move.dy; }
    const a = touch.aim;
    if (a.id !== null && Math.hypot(a.dx, a.dy) > 0.25) { aimAngle = Math.atan2(a.dy, a.dx); shoot = true; }
    else if (Math.hypot(mx, my) > 0.2 && a.id === null) aimAngle = Math.atan2(my, mx);
  } else if (pred) {
    aimAngle = Math.atan2(mouse.y - (pred.y - cam.y + vh / 2), mouse.x - (pred.x - cam.x + vw / 2));
    shoot = mouse.down;
  }
  const m = Math.hypot(mx, my); if (m > 1) { mx /= m; my /= m; }
  return { mx, my, angle: aimAngle, shoot, dash: dashQueued };
}

let lastSent = 0, lastInputStr = '';
function sendInput(now) {
  const inp = currentInput();
  const str = JSON.stringify([inp.mx.toFixed(2), inp.my.toFixed(2), inp.angle.toFixed(2), inp.shoot, inp.dash]);
  if (str !== lastInputStr || now - lastSent > 100) {
    socket.emit('input', inp);
    lastInputStr = str; lastSent = now;
  }
  const dash = dashQueued; dashQueued = false;
  return { ...inp, dash };
}

// ---------------- Predicción local ----------------
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function resolveCircleRect(p, r, o) {
  const cx = clamp(p.x, o.x, o.x + o.w), cy = clamp(p.y, o.y, o.y + o.h);
  const dx = p.x - cx, dy = p.y - cy, d2 = dx * dx + dy * dy;
  if (d2 >= r * r) return;
  if (d2 > 1e-6) { const d = Math.sqrt(d2); p.x = cx + dx / d * r; p.y = cy + dy / d * r; }
  else {
    const l = p.x - o.x, rr = o.x + o.w - p.x, t = p.y - o.y, b = o.y + o.h - p.y, m = Math.min(l, rr, t, b);
    if (m === l) p.x = o.x - r; else if (m === rr) p.x = o.x + o.w + r; else if (m === t) p.y = o.y - r; else p.y = o.y + o.h + r;
  }
}
function predict(inp, dt, now) {
  const me = latest && latest.players.get(myId);
  if (!me) return;
  if (!me.alive) { pred = { x: me.x, y: me.y, vx: 0, vy: 0, dashUntil: 0, dashReady: 0 }; return; }
  if (!pred || !wasAlive) pred = { x: me.x, y: me.y, vx: 0, vy: 0, dashUntil: 0, dashReady: 0 };
  if (inp.dash && now >= pred.dashReady && me.dashCd <= 0) {
    const ml = Math.hypot(inp.mx, inp.my);
    pred.dashDir = ml > 0.1 ? { x: inp.mx / ml, y: inp.my / ml } : { x: Math.cos(inp.angle), y: Math.sin(inp.angle) };
    pred.dashUntil = now + DASH_TIME; pred.dashReady = now + 1600;
  }
  const spd = SPEED * (me.power === 'speed' ? 1.45 : 1);
  if (now < pred.dashUntil) { pred.vx = pred.dashDir.x * DASH_SPEED; pred.vy = pred.dashDir.y * DASH_SPEED; }
  else { const k = Math.min(1, dt * 12); pred.vx += (inp.mx * spd - pred.vx) * k; pred.vy += (inp.my * spd - pred.vy) * k; }
  pred.x += pred.vx * dt; pred.y += pred.vy * dt;
  pred.x = clamp(pred.x, R, map.w - R); pred.y = clamp(pred.y, R, map.h - R);
  for (const o of map.obstacles) resolveCircleRect(pred, R, o);
  // corrección suave hacia la posición del servidor
  const ex = me.x - pred.x, ey = me.y - pred.y, err = Math.hypot(ex, ey);
  if (err > 180) { pred.x = me.x; pred.y = me.y; }
  else if (err > 12) { const f = Math.min(1, dt * 4); pred.x += ex * f; pred.y += ey * f; }
}

// ---------------- Interpolación ----------------
const INTERP = 100;
function interpPlayers(now) {
  const t = now - INTERP;
  let a = null, b = null;
  for (let i = snaps.length - 1; i >= 0; i--) if (snaps[i].at <= t) { a = snaps[i]; b = snaps[i + 1] || snaps[i]; break; }
  if (!a) { a = b = snaps[0]; }
  if (!a) return [];
  const f = b === a ? 0 : clamp((t - a.at) / (b.at - a.at), 0, 1);
  const out = [];
  for (const pb of latest.players.values()) {
    const p0 = a.players.get(pb.id) || pb, p1 = b.players.get(pb.id) || pb;
    let da = p1.angle - p0.angle; if (da > Math.PI) da -= Math.PI * 2; if (da < -Math.PI) da += Math.PI * 2;
    const jump = Math.hypot(p1.x - p0.x, p1.y - p0.y) > 200;
    out.push({ ...pb, x: jump ? p1.x : p0.x + (p1.x - p0.x) * f, y: jump ? p1.y : p0.y + (p1.y - p0.y) * f, angle: p0.angle + da * f, alive: p1.alive && p0.alive });
  }
  return out;
}

// ---------------- Partículas ----------------
let rings = [], flash = 0, hitMarker = 0;
function burst(x, y, c, n, speed, life, size) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, s = speed * (0.3 + Math.random() * 0.7);
    particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: life * (0.6 + Math.random() * 0.6), max: life, c, size: size * (0.5 + Math.random()) });
  }
  if (particles.length > 900) particles.splice(0, particles.length - 900);
}

// ---------------- Render ----------------
const ctx = view.getContext('2d');
let vw = innerWidth, vh = innerHeight, dpr = 1, zoom = 1;
function resize() {
  dpr = Math.min(devicePixelRatio || 1, 2);
  vw = innerWidth; vh = innerHeight;
  view.width = vw * dpr; view.height = vh * dpr;
  zoom = Math.min(1, Math.max(0.6, Math.min(vw / 1100, vh / 700)));
  bgResize();
}
addEventListener('resize', resize);

function roundRect(c, x, y, w, h, r) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const f = v => clamp(Math.round(v + amt), 0, 255);
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

function drawWorld(now, dt) {
  const time = now / 1000;
  // suelo
  const g = ctx.createRadialGradient(map.w / 2, map.h / 2, 100, map.w / 2, map.h / 2, map.w * 0.7);
  g.addColorStop(0, '#1a1f3a'); g.addColorStop(1, '#0e1124');
  ctx.fillStyle = g; ctx.fillRect(0, 0, map.w, map.h);
  // rejilla
  ctx.strokeStyle = 'rgba(120,140,255,0.07)'; ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = 0; x <= map.w; x += 80) { ctx.moveTo(x, 0); ctx.lineTo(x, map.h); }
  for (let y = 0; y <= map.h; y += 80) { ctx.moveTo(0, y); ctx.lineTo(map.w, y); }
  ctx.stroke();
  // borde
  ctx.strokeStyle = `rgba(77,171,255,${0.55 + Math.sin(time * 2) * 0.15})`; ctx.lineWidth = 6;
  ctx.shadowColor = '#4dabff'; ctx.shadowBlur = 20;
  ctx.strokeRect(0, 0, map.w, map.h);
  ctx.shadowBlur = 0;
  // obstáculos
  for (const o of map.obstacles) {
    ctx.fillStyle = 'rgba(0,0,0,0.35)'; roundRect(ctx, o.x + 8, o.y + 10, o.w, o.h, 10); ctx.fill();
    const og = ctx.createLinearGradient(o.x, o.y, o.x, o.y + o.h);
    og.addColorStop(0, '#3a4378'); og.addColorStop(1, '#262d55');
    ctx.fillStyle = og; roundRect(ctx, o.x, o.y, o.w, o.h, 10); ctx.fill();
    ctx.strokeStyle = 'rgba(160,180,255,0.35)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.08)'; roundRect(ctx, o.x + 4, o.y + 4, o.w - 8, Math.min(12, o.h / 3), 6); ctx.fill();
  }
  // power-ups
  for (const u of latest.powerups) {
    const info = POWER_INFO[u[3]], bob = Math.sin(time * 3 + u[0]) * 5;
    const x = u[1], y = u[2] + bob;
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.beginPath(); ctx.ellipse(u[1], u[2] + 22, 14, 5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const pg = ctx.createRadialGradient(x, y, 0, x, y, 40);
    pg.addColorStop(0, info.c + 'aa'); pg.addColorStop(1, info.c + '00');
    ctx.fillStyle = pg; ctx.beginPath(); ctx.arc(x, y, 40, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.save(); ctx.translate(x, y); ctx.rotate(time * 1.5);
    ctx.fillStyle = info.c; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; ctx.lineTo(Math.cos(a) * 16, Math.sin(a) * 16); }
    ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
    ctx.fillStyle = '#111'; ctx.font = 'bold 16px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(info.s, x, y + 1);
  }
  // balas
  const since = (now - latest.at) / 1000;
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (const b of latest.bullets) {
    const x = b[1] + b[3] * since, y = b[2] + b[4] * since;
    const len = 0.03;
    ctx.strokeStyle = b[5]; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.globalAlpha = 0.5;
    ctx.beginPath(); ctx.moveTo(x - b[3] * len, y - b[4] * len); ctx.lineTo(x, y); ctx.stroke();
    ctx.globalAlpha = 1;
    const bg = ctx.createRadialGradient(x, y, 0, x, y, 14);
    bg.addColorStop(0, '#ffffff'); bg.addColorStop(0.3, b[5]); bg.addColorStop(1, b[5] + '00');
    ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(x, y, 14, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  // jugadores
  const players = interpPlayers(now);
  const colorOf = id => (lobby && (lobby.players.find(p => p.id === id) || {}).color) || '#fff';
  const nameOf = id => (lobby && (lobby.players.find(p => p.id === id) || {}).name) || '';
  for (const p of players) {
    if (!p.alive) continue;
    let x = p.x, y = p.y, ang = p.angle;
    if (p.id === myId && pred) { x = pred.x; y = pred.y; ang = aimAngle; }
    drawPlayer(x, y, ang, colorOf(p.id), nameOf(p.id), p, time, p.id === myId);
  }
  // partículas
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (let i = particles.length - 1; i >= 0; i--) {
    const q = particles[i];
    q.life -= dt; if (q.life <= 0) { particles.splice(i, 1); continue; }
    q.x += q.vx * dt; q.y += q.vy * dt; q.vx *= 0.92; q.vy *= 0.92;
    ctx.globalAlpha = q.life / q.max; ctx.fillStyle = q.c;
    ctx.beginPath(); ctx.arc(q.x, q.y, q.size * (q.life / q.max + 0.3), 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  for (let i = rings.length - 1; i >= 0; i--) {
    const r = rings[i]; r.t += dt; if (r.t > 0.5) { rings.splice(i, 1); continue; }
    ctx.strokeStyle = r.c; ctx.globalAlpha = 1 - r.t / 0.5; ctx.lineWidth = 6 * (1 - r.t / 0.5);
    ctx.beginPath(); ctx.arc(r.x, r.y, 20 + r.t * 260, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1;
  }
  for (let i = floaters.length - 1; i >= 0; i--) {
    const f = floaters[i]; f.t += dt; if (f.t > 1.2) { floaters.splice(i, 1); continue; }
    ctx.globalAlpha = 1 - f.t / 1.2; ctx.fillStyle = f.c; ctx.font = 'bold 20px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(f.text, f.x, f.y - 30 - f.t * 50); ctx.globalAlpha = 1;
  }
}

function drawPlayer(x, y, ang, color, name, p, time, isMe) {
  // sombra
  ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.ellipse(x + 4, y + R - 2, R, R * 0.4, 0, 0, Math.PI * 2); ctx.fill();
  // aura de power
  if (p.power) {
    const c = POWER_INFO[p.power].c;
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const ag = ctx.createRadialGradient(x, y, R, x, y, R + 22);
    ag.addColorStop(0, c + '88'); ag.addColorStop(1, c + '00');
    ctx.fillStyle = ag; ctx.beginPath(); ctx.arc(x, y, R + 22, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  }
  if (isMe) {
    ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 2; ctx.setLineDash([6, 8]);
    ctx.beginPath(); ctx.arc(x, y, R + 10, time * 2, time * 2 + Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  }
  // cañón
  ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
  ctx.fillStyle = shade(color, -60); roundRect(ctx, R - 6, -7, 22, 14, 5); ctx.fill();
  ctx.fillStyle = shade(color, -20); roundRect(ctx, R - 6, -5, 20, 10, 4); ctx.fill();
  if (p.power === 'triple') {
    ctx.fillStyle = shade(color, -60);
    ctx.rotate(0.35); roundRect(ctx, R - 8, -5, 16, 10, 4); ctx.fill();
    ctx.rotate(-0.7); roundRect(ctx, R - 8, -5, 16, 10, 4); ctx.fill();
  }
  ctx.restore();
  // cuerpo
  const bg = ctx.createRadialGradient(x - 7, y - 8, 3, x, y, R);
  bg.addColorStop(0, shade(color, 70)); bg.addColorStop(0.6, color); bg.addColorStop(1, shade(color, -50));
  ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = shade(color, -80); ctx.lineWidth = 3; ctx.stroke();
  // ojos que miran hacia donde apunta
  const ex = Math.cos(ang), ey = Math.sin(ang), px = -ey, py = ex;
  for (const s of [-1, 1]) {
    const cx = x + ex * 7 + px * s * 7, cy = y + ey * 7 + py * s * 7;
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(cx, cy, 5.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(cx + ex * 2, cy + ey * 2, 2.8, 0, Math.PI * 2); ctx.fill();
  }
  // escudo
  if (p.shield > 0 || p.spawnShield) {
    ctx.strokeStyle = p.spawnShield ? `rgba(255,255,255,${0.4 + Math.sin(time * 20) * 0.3})` : '#4dabff';
    ctx.lineWidth = 3; ctx.shadowColor = '#4dabff'; ctx.shadowBlur = 12;
    ctx.beginPath(); ctx.arc(x, y, R + 6, 0, Math.PI * 2); ctx.stroke(); ctx.shadowBlur = 0;
  }
  // nombre y vida
  ctx.font = 'bold 13px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.strokeText(name, x, y - R - 16);
  ctx.fillStyle = '#fff'; ctx.fillText(name, x, y - R - 16);
  const w = 44, hp = p.hp / 100;
  ctx.fillStyle = 'rgba(0,0,0,0.6)'; roundRect(ctx, x - w / 2, y - R - 11, w, 6, 3); ctx.fill();
  ctx.fillStyle = hp > 0.5 ? '#51cf66' : hp > 0.25 ? '#ffd43b' : '#ff4d6d';
  if (hp > 0) { roundRect(ctx, x - w / 2, y - R - 11, w * hp, 6, 3); ctx.fill(); }
}

function drawMinimap() {
  const mm = $('#minimap'), c = mm.getContext('2d');
  const sx = mm.width / map.w, sy = mm.height / map.h;
  c.clearRect(0, 0, mm.width, mm.height);
  c.fillStyle = 'rgba(160,180,255,0.35)';
  for (const o of map.obstacles) c.fillRect(o.x * sx, o.y * sy, Math.max(2, o.w * sx), Math.max(2, o.h * sy));
  for (const u of latest.powerups) { c.fillStyle = POWER_INFO[u[3]].c; c.fillRect(u[1] * sx - 2, u[2] * sy - 2, 4, 4); }
  for (const p of latest.players.values()) {
    if (!p.alive) continue;
    const me = p.id === myId, col = (lobby.players.find(q => q.id === p.id) || {}).color || '#fff';
    const x = me && pred ? pred.x : p.x, y = me && pred ? pred.y : p.y;
    c.fillStyle = col; c.beginPath(); c.arc(x * sx, y * sy, me ? 4.5 : 3, 0, Math.PI * 2); c.fill();
    if (me) { c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.stroke(); }
  }
  c.strokeStyle = 'rgba(255,255,255,0.4)'; c.lineWidth = 1;
  c.strokeRect((cam.x - vw / 2 / zoom) * sx, (cam.y - vh / 2 / zoom) * sy, vw / zoom * sx, vh / zoom * sy);
}

let hudTick = 0;
function updateHUD(now) {
  const me = latest.players.get(myId);
  if (!me) return;
  const info = lobby && lobby.players.find(p => p.id === myId);
  $('#hudName').textContent = info ? info.name : '';
  $('#hudName').style.color = info ? info.color : '#fff';
  $('#hpBar').style.width = me.hp + '%';
  $('#hpBar').style.background = me.hp > 50 ? 'linear-gradient(90deg,#51cf66,#a9e34b)' : me.hp > 25 ? 'linear-gradient(90deg,#ff922b,#ffd43b)' : 'linear-gradient(90deg,#e03131,#ff6b6b)';
  $('#shieldBar').style.width = (me.shield / 60 * 100) + '%';
  $('#hpText').textContent = me.hp + (me.shield ? ` +${me.shield}` : '');
  const dashPct = clamp(1 - me.dashCd / 1600, 0, 1);
  $('#dashChip i').style.width = dashPct * 100 + '%';
  $('#dashChip').style.opacity = dashPct >= 1 ? 1 : 0.6;
  const pc = $('#powerChip');
  if (me.power) {
    const pi = POWER_INFO[me.power];
    pc.classList.add('on'); pc.querySelector('span').textContent = pi.s + ' ' + pi.n;
    pc.querySelector('i').style.width = (me.powerLeft / pi.d * 100) + '%';
  } else pc.classList.remove('on');
  const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
  $('#timer').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  $('#timer').classList.toggle('low', left <= 15);
  $('#center').textContent = me.alive ? '' : `Reapareciendo en ${(me.respawn / 1000).toFixed(1)}…`;
  if (hudTick++ % 10) return;
  const rows = [...latest.players.values()].map(p => ({ ...p, ...(lobby.players.find(q => q.id === p.id) || {}) }))
    .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
  $('#miniBoard').innerHTML = rows.slice(0, 6).map(p =>
    `<li class="${p.id === myId ? 'me' : ''}"><span class="dot" style="background:${p.color}"></span>${esc(p.name || '')}<span class="k">${p.kills}</span></li>`).join('');
  $('#scoreboard').innerHTML = `<table><tr><th>#</th><th>Jugador</th><th>Bajas</th><th>Muertes</th></tr>${rows.map((p, i) =>
    `<tr style="${p.id === myId ? 'font-weight:900' : ''}"><td>${i + 1}</td><td><span style="color:${p.color}">●</span> ${esc(p.name || '')}</td><td>${p.kills}</td><td>${p.deaths}</td></tr>`).join('')}</table>`;
}

// ---------------- Bucle principal ----------------
let lastFrame = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - lastFrame) / 1000); lastFrame = now;
  if (screen !== 'game') { drawBg(now, dt); return; }
  if (!latest || !map) return;
  const inp = sendInput(now);
  predict(inp, dt, now);
  const me = latest.players.get(myId);
  wasAlive = !!(me && me.alive);
  const target = pred || (me ? { x: me.x, y: me.y } : { x: map.w / 2, y: map.h / 2 });
  // la cámara se adelanta un poco hacia donde apuntas
  const look = touch.on ? 0 : 80;
  const tx = target.x + Math.cos(aimAngle) * look, ty = target.y + Math.sin(aimAngle) * look;
  cam.x += (tx - cam.x) * Math.min(1, dt * 8); cam.y += (ty - cam.y) * Math.min(1, dt * 8);
  shake = Math.max(0, shake - dt * 40);
  const sx = (Math.random() - 0.5) * shake, sy = (Math.random() - 0.5) * shake;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#070912'; ctx.fillRect(0, 0, vw, vh);
  ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * (vw / 2 + sx), dpr * (vh / 2 + sy));
  ctx.translate(-cam.x, -cam.y);
  drawWorld(now, dt);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // viñeta de daño
  if (flash > 0) {
    flash -= dt;
    const vg = ctx.createRadialGradient(vw / 2, vh / 2, Math.min(vw, vh) * 0.3, vw / 2, vh / 2, Math.max(vw, vh) * 0.7);
    vg.addColorStop(0, 'rgba(255,0,40,0)'); vg.addColorStop(1, `rgba(255,0,40,${flash})`);
    ctx.fillStyle = vg; ctx.fillRect(0, 0, vw, vh);
  }
  if (me && me.alive && me.hp <= 25) {
    const a = 0.15 + Math.sin(now / 150) * 0.08;
    const vg = ctx.createRadialGradient(vw / 2, vh / 2, Math.min(vw, vh) * 0.35, vw / 2, vh / 2, Math.max(vw, vh) * 0.7);
    vg.addColorStop(0, 'rgba(255,0,40,0)'); vg.addColorStop(1, `rgba(255,0,40,${a})`);
    ctx.fillStyle = vg; ctx.fillRect(0, 0, vw, vh);
  }
  // marcador de impacto
  if (hitMarker > 0 && !touch.on) {
    hitMarker -= dt;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { ctx.moveTo(mouse.x + a * 6, mouse.y + b * 6); ctx.lineTo(mouse.x + a * 13, mouse.y + b * 13); }
    ctx.stroke();
  }
  updateHUD(now);
  if (!touch.on) drawMinimap();
}

// ---------------- Fondo animado del menú ----------------
const bg = $('#bg'), bctx = bg.getContext('2d');
let blobs = [];
function bgResize() {
  bg.width = innerWidth * dpr; bg.height = innerHeight * dpr;
  if (!blobs.length) for (let i = 0; i < 14; i++) blobs.push({
    x: Math.random() * innerWidth, y: Math.random() * innerHeight, r: 12 + Math.random() * 18,
    vx: (Math.random() - 0.5) * 90, vy: (Math.random() - 0.5) * 90, c: COLORS[i % COLORS.length], a: Math.random() * 6,
  });
}
function drawBg(now, dt) {
  const W = innerWidth, H = innerHeight;
  bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const g = bctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#0b0e1a'); g.addColorStop(1, '#161a33');
  bctx.fillStyle = g; bctx.fillRect(0, 0, W, H);
  bctx.strokeStyle = 'rgba(120,140,255,0.06)'; bctx.lineWidth = 1;
  const off = (now / 40) % 60;
  bctx.beginPath();
  for (let x = -60 + off; x < W; x += 60) { bctx.moveTo(x, 0); bctx.lineTo(x, H); }
  for (let y = -60 + off; y < H; y += 60) { bctx.moveTo(0, y); bctx.lineTo(W, y); }
  bctx.stroke();
  for (const b of blobs) {
    b.x += b.vx * dt; b.y += b.vy * dt; b.a += dt;
    if (b.x < b.r || b.x > W - b.r) b.vx *= -1;
    if (b.y < b.r || b.y > H - b.r) b.vy *= -1;
    b.x = clamp(b.x, b.r, W - b.r); b.y = clamp(b.y, b.r, H - b.r);
    const gg = bctx.createRadialGradient(b.x - b.r * 0.3, b.y - b.r * 0.3, 1, b.x, b.y, b.r);
    gg.addColorStop(0, shade(b.c, 60)); gg.addColorStop(1, shade(b.c, -40));
    bctx.globalAlpha = 0.55; bctx.fillStyle = gg;
    bctx.beginPath(); bctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); bctx.fill();
    bctx.globalAlpha = 1;
  }
}

// ---------------- Sonido (sintetizado, sin archivos) ----------------
const Sound = (() => {
  let ac = null, muted = localStorage.getItem('bb_muted') === '1', last = {};
  const btn = $('#btnMute');
  const upd = () => (btn.textContent = muted ? '🔇' : '🔊');
  upd();
  btn.onclick = () => { muted = !muted; localStorage.setItem('bb_muted', muted ? '1' : '0'); upd(); };
  function unlock() { if (!ac) try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} if (ac && ac.state === 'suspended') ac.resume(); }
  function tone(type, f1, f2, dur, vol, delay = 0) {
    const t = ac.currentTime + delay, o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(f1, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f2), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + dur);
  }
  function noise(dur, vol, freq) {
    const n = ac.sampleRate * dur, buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = buf; f.type = 'lowpass'; f.frequency.value = freq; g.gain.value = vol;
    s.connect(f).connect(g).connect(ac.destination); s.start();
  }
  function play(name, vol = 1) {
    if (muted || !ac) return;
    const now = performance.now();
    if (last[name] && now - last[name] < 40) return;
    last[name] = now;
    switch (name) {
      case 'shoot': tone('square', 900, 300, 0.08, 0.05); break;
      case 'shootFar': tone('square', 700, 250, 0.06, 0.015); break;
      case 'hit': tone('triangle', 1200, 1600, 0.06, 0.12); break;
      case 'hurt': tone('sawtooth', 220, 80, 0.18, 0.12); break;
      case 'boom': noise(0.45, 0.35 * vol, 900); tone('sine', 120, 40, 0.4, 0.3 * vol); break;
      case 'kill': [523, 659, 784].forEach((f, i) => tone('square', f, f, 0.1, 0.08, i * 0.07)); break;
      case 'power': [440, 660, 880, 1320].forEach((f, i) => tone('triangle', f, f * 1.01, 0.09, 0.1, i * 0.05)); break;
      case 'dash': noise(0.15, 0.15, 3000); break;
      case 'click': tone('triangle', 600, 900, 0.05, 0.08); break;
      case 'start': [392, 523, 659, 784].forEach((f, i) => tone('square', f, f, 0.14, 0.07, i * 0.1)); break;
      case 'win': [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone('square', f, f, 0.15, 0.08, i * 0.12)); break;
      case 'end': [523, 440, 349].forEach((f, i) => tone('triangle', f, f, 0.2, 0.1, i * 0.15)); break;
    }
  }
  return { play, unlock };
})();

resize();
requestAnimationFrame(frame);
})();
