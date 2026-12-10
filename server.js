// Bolitas Blaster - servidor multijugador (autoritativo)
const express = require('express');
const http = require('http');
const path = require('path');
const os = require('os');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const app = express();
const server = http.createServer(app);
const io = new Server(server, { pingInterval: 5000, pingTimeout: 10000 });

app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (req, res) => res.send('ok'));
app.get('/info', (req, res) => {
  const ips = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const n of list || []) if (n.family === 'IPv4' && !n.internal) ips.push(n.address);
  }
  res.json({ ips, port: PORT });
});

// ---------------- Constantes del juego ----------------
const TICK = 60;              // física por segundo
const SEND_EVERY = 2;         // enviar estado cada 2 ticks (30/s)
const W = 2400, H = 1600;     // tamaño del mapa
const R = 22;                 // radio del jugador
const SPEED = 270;
const DASH_SPEED = 820, DASH_TIME = 170, DASH_CD = 1600;
const BULLET_SPEED = 780, BULLET_LIFE = 1100, BULLET_R = 5, DAMAGE = 20;
const FIRE_CD = 260, RAPID_CD = 110;
const MAX_HP = 100, RESPAWN_MS = 2500;
const MAX_PLAYERS = 10, MAX_POWERUPS = 5, POWER_EVERY = 6000;
const POWER_TYPES = ['triple', 'rapid', 'shield', 'heal', 'speed'];
const POWER_DURATION = { triple: 9000, rapid: 8000, speed: 8000 };
const COLORS = ['#ff4d6d', '#4dabff', '#ffd43b', '#51cf66', '#cc5de8', '#ff922b', '#22d3ee', '#f783ac', '#a9e34b', '#f8f9fa'];
const BOT_NAMES = ['Robotín', 'Chispa', 'Tornillo', 'Pixel', 'Turbo', 'Bip-Bop', 'Neón', 'Cohete', 'Zumbido'];

// Mapa simétrico: definimos un cuadrante y lo reflejamos
function buildObstacles() {
  const base = [
    { x: 250, y: 250, w: 230, h: 50 }, { x: 250, y: 250, w: 50, h: 230 },
    { x: 700, y: 470, w: 60, h: 230 },
    { x: 950, y: 220, w: 260, h: 50 },
    { x: 430, y: 640, w: 90, h: 90 },
  ];
  const out = [];
  for (const o of base) {
    out.push(o);
    out.push({ x: W - o.x - o.w, y: o.y, w: o.w, h: o.h });
    out.push({ x: o.x, y: H - o.y - o.h, w: o.w, h: o.h });
    out.push({ x: W - o.x - o.w, y: H - o.y - o.h, w: o.w, h: o.h });
  }
  out.push({ x: W / 2 - 80, y: H / 2 - 80, w: 160, h: 160 });
  return out;
}
const OBSTACLES = buildObstacles();
const MAP = { w: W, h: H, obstacles: OBSTACLES };

// ---------------- Utilidades ----------------
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rand = (a, b) => a + Math.random() * (b - a);

function resolveCircleRect(p, r, o) {
  const cx = clamp(p.x, o.x, o.x + o.w), cy = clamp(p.y, o.y, o.y + o.h);
  const dx = p.x - cx, dy = p.y - cy, d2 = dx * dx + dy * dy;
  if (d2 >= r * r) return false;
  if (d2 > 1e-6) {
    const d = Math.sqrt(d2);
    p.x = cx + (dx / d) * r; p.y = cy + (dy / d) * r;
  } else {
    const l = p.x - o.x, rr = o.x + o.w - p.x, t = p.y - o.y, b = o.y + o.h - p.y;
    const m = Math.min(l, rr, t, b);
    if (m === l) p.x = o.x - r; else if (m === rr) p.x = o.x + o.w + r;
    else if (m === t) p.y = o.y - r; else p.y = o.y + o.h + r;
  }
  return true;
}
function pointInRect(x, y, o, pad = 0) {
  return x > o.x - pad && x < o.x + o.w + pad && y > o.y - pad && y < o.y + o.h + pad;
}
function blocked(x, y, pad) {
  if (x < pad || y < pad || x > W - pad || y > H - pad) return true;
  return OBSTACLES.some(o => pointInRect(x, y, o, pad));
}
function lineOfSight(x1, y1, x2, y2) {
  const d = Math.hypot(x2 - x1, y2 - y1), steps = Math.ceil(d / 25);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (OBSTACLES.some(o => pointInRect(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, o, 2))) return false;
  }
  return true;
}
function freeSpot(room, minDist = 300) {
  let best = null, bestScore = -1;
  for (let i = 0; i < 40; i++) {
    const x = rand(80, W - 80), y = rand(80, H - 80);
    if (blocked(x, y, R + 12)) continue;
    let near = Infinity;
    for (const p of room.players.values()) if (p.alive) near = Math.min(near, Math.hypot(p.x - x, p.y - y));
    if (near >= minDist) return { x, y };
    if (near > bestScore) { bestScore = near; best = { x, y }; }
  }
  return best || { x: 120, y: 120 };
}
function makeCode() {
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c;
  do { c = Array.from({ length: 4 }, () => L[Math.floor(Math.random() * L.length)]).join(''); } while (rooms.has(c));
  return c;
}
function cleanName(n) {
  return String(n || '').replace(/[<>]/g, '').trim().slice(0, 14) || 'Jugador';
}
function cleanColor(c) {
  return COLORS.includes(c) ? c : COLORS[Math.floor(Math.random() * COLORS.length)];
}

// ---------------- Salas ----------------
const rooms = new Map();

function newPlayer(id, name, color, isBot = false) {
  return {
    id, name, color, isBot, x: 0, y: 0, vx: 0, vy: 0, angle: 0,
    hp: MAX_HP, alive: false, respawnAt: 0, kills: 0, deaths: 0, streak: 0,
    input: { mx: 0, my: 0, angle: 0, shoot: false, dash: false },
    lastShot: 0, dashUntil: 0, dashReadyAt: 0, dashDir: { x: 1, y: 0 },
    power: null, powerUntil: 0, shield: 0, ai: null,
  };
}

function lobbyInfo(room) {
  return {
    code: room.code, hostId: room.hostId, state: room.state, settings: room.settings,
    players: [...room.players.values()].map(p => ({ id: p.id, name: p.name, color: p.color, isBot: p.isBot, kills: p.kills, deaths: p.deaths })),
  };
}
function sendLobby(room) { io.to(room.code).emit('lobby', lobbyInfo(room)); }

function spawn(room, p) {
  const s = freeSpot(room);
  Object.assign(p, { x: s.x, y: s.y, vx: 0, vy: 0, hp: MAX_HP, alive: true, power: null, powerUntil: 0, shield: 0, dashReadyAt: 0, dashUntil: 0 });
  p.spawnShieldUntil = Date.now() + 1200;
}

function startGame(room) {
  if (room.endTimer) { clearTimeout(room.endTimer); room.endTimer = null; }
  room.state = 'playing';
  room.bullets = []; room.powerups = []; room.events = [];
  room.lastPowerSpawn = Date.now();
  room.endsAt = Date.now() + room.settings.timeLimit * 1000;
  for (const p of room.players.values()) { p.kills = 0; p.deaths = 0; p.streak = 0; p.alive = false; }
  for (const p of room.players.values()) spawn(room, p);
  io.to(room.code).emit('start', { map: MAP, endsAt: room.endsAt, settings: room.settings });
  sendLobby(room);
}

function endGame(room) {
  if (room.state !== 'playing') return;
  room.state = 'ended';
  const ranking = [...room.players.values()]
    .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)
    .map(p => ({ id: p.id, name: p.name, color: p.color, kills: p.kills, deaths: p.deaths, isBot: p.isBot }));
  io.to(room.code).emit('end', { ranking });
  room.endTimer = setTimeout(() => {
    if (!rooms.has(room.code)) return;
    room.state = 'lobby'; room.bullets = []; room.powerups = [];
    for (const p of room.players.values()) p.alive = false;
    sendLobby(room);
  }, 9000);
}

function addBot(room) {
  if (room.players.size >= MAX_PLAYERS) return;
  room.botCount = (room.botCount || 0) + 1;
  const used = new Set([...room.players.values()].map(p => p.color));
  const color = COLORS.find(c => !used.has(c)) || COLORS[room.botCount % COLORS.length];
  const name = '🤖 ' + BOT_NAMES[(room.botCount - 1) % BOT_NAMES.length];
  const b = newPlayer('bot' + room.botCount + '_' + Math.random().toString(36).slice(2, 6), name, color, true);
  room.players.set(b.id, b);
  if (room.state === 'playing') spawn(room, b);
}

// ---------------- IA de bots ----------------
function botThink(room, b, now) {
  if (!b.alive) return;
  const ai = b.ai || (b.ai = { target: null, retarget: 0, strafe: 1, swap: 0, goal: null, lastPos: { x: b.x, y: b.y }, stuckCheck: now + 800 });
  if (now > ai.retarget) {
    let best = null, bd = Infinity;
    for (const p of room.players.values()) {
      if (p === b || !p.alive) continue;
      const d = Math.hypot(p.x - b.x, p.y - b.y) * (lineOfSight(b.x, b.y, p.x, p.y) ? 1 : 1.6);
      if (d < bd) { bd = d; best = p; }
    }
    ai.target = best ? best.id : null;
    ai.retarget = now + rand(900, 1800);
  }
  if (now > ai.swap) { ai.strafe *= -1; ai.swap = now + rand(700, 2000); }
  if (now > ai.stuckCheck) {
    if (Math.hypot(b.x - ai.lastPos.x, b.y - ai.lastPos.y) < 30) { ai.strafe *= -1; ai.goal = freeSpot(room, 0); ai.goalUntil = now + 1500; }
    ai.lastPos = { x: b.x, y: b.y }; ai.stuckCheck = now + 800;
  }
  const t = room.players.get(ai.target);
  let mx = 0, my = 0, shoot = false, dash = false, angle = b.angle;

  // ir por powerups cercanos
  let pu = null, pud = 350;
  for (const u of room.powerups) { const d = Math.hypot(u.x - b.x, u.y - b.y); if (d < pud) { pud = d; pu = u; } }

  if (ai.goal && now < ai.goalUntil) {
    mx = ai.goal.x - b.x; my = ai.goal.y - b.y;
  } else if (pu && (!t || b.hp < 60 || pud < 180)) {
    mx = pu.x - b.x; my = pu.y - b.y;
  } else if (t && t.alive) {
    const dx = t.x - b.x, dy = t.y - b.y, d = Math.hypot(dx, dy) || 1;
    const los = lineOfSight(b.x, b.y, t.x, t.y);
    const ux = dx / d, uy = dy / d;
    let fwd = d > 420 || !los ? 1 : d < 220 ? -1 : 0;
    mx = ux * fwd - uy * ai.strafe * 0.8; my = uy * fwd + ux * ai.strafe * 0.8;
    // apuntar con algo de anticipación y error
    const lead = d / BULLET_SPEED;
    angle = Math.atan2(t.y + t.vy * lead - b.y, t.x + t.vx * lead - b.x) + rand(-0.13, 0.13);
    shoot = los && d < 750;
    if (b.hp < 40 && d < 300 && Math.random() < 0.02) dash = true;
  } else {
    if (!ai.goal || now > ai.goalUntil) { ai.goal = freeSpot(room, 0); ai.goalUntil = now + 3000; }
    mx = ai.goal.x - b.x; my = ai.goal.y - b.y;
  }
  const m = Math.hypot(mx, my);
  if (m > 0.01) { mx /= m; my /= m; }
  if (!shoot && m > 0.01) angle = Math.atan2(my, mx);
  b.input = { mx, my, angle, shoot, dash };
}

// ---------------- Simulación ----------------
function damage(room, victim, attacker, amount, now) {
  if (!victim.alive || now < (victim.spawnShieldUntil || 0)) return;
  if (victim.shield > 0) {
    const a = Math.min(victim.shield, amount);
    victim.shield -= a; amount -= a;
  }
  victim.hp -= amount;
  room.events.push({ t: 'hit', x: victim.x, y: victim.y, c: victim.color, id: victim.id, by: attacker && attacker.id });
  if (victim.hp <= 0) {
    victim.alive = false; victim.hp = 0; victim.deaths++; victim.streak = 0;
    victim.respawnAt = now + RESPAWN_MS;
    room.events.push({ t: 'death', x: victim.x, y: victim.y, c: victim.color, id: victim.id });
    if (attacker && attacker !== victim) {
      attacker.kills++; attacker.streak++;
      room.events.push({ t: 'kill', k: attacker.name, kc: attacker.color, v: victim.name, vc: victim.color, kid: attacker.id, vid: victim.id, streak: attacker.streak });
      if (attacker.kills >= room.settings.killTarget) endGame(room);
    }
  }
}

function step(room, dt, now) {
  if (room.state !== 'playing') return;
  if (now >= room.endsAt) { endGame(room); return; }

  for (const p of room.players.values()) {
    if (p.isBot) botThink(room, p, now);
    if (!p.alive) {
      if (now >= p.respawnAt) spawn(room, p);
      continue;
    }
    if (p.power && now > p.powerUntil) p.power = null;
    const inp = p.input;
    p.angle = inp.angle;
    let mx = clamp(+inp.mx || 0, -1, 1), my = clamp(+inp.my || 0, -1, 1);
    const ml = Math.hypot(mx, my);
    if (ml > 1) { mx /= ml; my /= ml; }

    if (inp.dash && now >= p.dashReadyAt) {
      p.dashUntil = now + DASH_TIME; p.dashReadyAt = now + DASH_CD;
      p.dashDir = ml > 0.1 ? { x: mx / Math.max(ml, 1e-6), y: my / Math.max(ml, 1e-6) } : { x: Math.cos(p.angle), y: Math.sin(p.angle) };
      room.events.push({ t: 'dash', x: p.x, y: p.y, c: p.color, id: p.id });
    }
    inp.dash = false;

    const spd = SPEED * (p.power === 'speed' ? 1.45 : 1);
    if (now < p.dashUntil) {
      p.vx = p.dashDir.x * DASH_SPEED; p.vy = p.dashDir.y * DASH_SPEED;
    } else {
      const k = Math.min(1, dt * 12);
      p.vx += (mx * spd - p.vx) * k; p.vy += (my * spd - p.vy) * k;
    }
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.x = clamp(p.x, R, W - R); p.y = clamp(p.y, R, H - R);
    for (const o of OBSTACLES) resolveCircleRect(p, R, o);

    // disparar
    const cd = p.power === 'rapid' ? RAPID_CD : FIRE_CD;
    if (inp.shoot && now - p.lastShot >= cd) {
      p.lastShot = now;
      const spreads = p.power === 'triple' ? [-0.2, 0, 0.2] : [0];
      for (const s of spreads) {
        const a = p.angle + s + rand(-0.025, 0.025);
        const bx = p.x + Math.cos(a) * (R + 8), by = p.y + Math.sin(a) * (R + 8);
        if (blocked(bx, by, 0)) continue;
        room.bullets.push({ id: room.nextBulletId++, o: p.id, c: p.color, x: bx, y: by, vx: Math.cos(a) * BULLET_SPEED, vy: Math.sin(a) * BULLET_SPEED, die: now + BULLET_LIFE });
      }
    }

    // recoger powerups
    for (let i = room.powerups.length - 1; i >= 0; i--) {
      const u = room.powerups[i];
      if (Math.hypot(u.x - p.x, u.y - p.y) < R + 20) {
        room.powerups.splice(i, 1);
        if (u.k === 'heal') p.hp = Math.min(MAX_HP, p.hp + 50);
        else if (u.k === 'shield') p.shield = 60;
        else { p.power = u.k; p.powerUntil = now + POWER_DURATION[u.k]; }
        room.events.push({ t: 'pickup', x: u.x, y: u.y, k: u.k, id: p.id });
      }
    }
  }

  // empujón entre jugadores
  const alive = [...room.players.values()].filter(p => p.alive);
  for (let i = 0; i < alive.length; i++) for (let j = i + 1; j < alive.length; j++) {
    const a = alive[i], b = alive[j];
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
    if (d > 0 && d < R * 2) {
      const push = (R * 2 - d) / 2, ux = dx / d, uy = dy / d;
      a.x -= ux * push; a.y -= uy * push; b.x += ux * push; b.y += uy * push;
    }
  }

  // balas
  for (let i = room.bullets.length - 1; i >= 0; i--) {
    const b = room.bullets[i];
    b.x += b.vx * dt; b.y += b.vy * dt;
    let dead = now > b.die || b.x < 0 || b.y < 0 || b.x > W || b.y > H || OBSTACLES.some(o => pointInRect(b.x, b.y, o));
    if (!dead) {
      for (const p of alive) {
        if (p.id === b.o || !p.alive) continue;
        if (Math.hypot(p.x - b.x, p.y - b.y) < R + BULLET_R) {
          damage(room, p, room.players.get(b.o), DAMAGE, now);
          dead = true; break;
        }
      }
    }
    if (dead) { room.events.push({ t: 'spark', x: b.x, y: b.y, c: b.c }); room.bullets.splice(i, 1); }
  }

  // aparecer powerups
  if (room.powerups.length < MAX_POWERUPS && now - room.lastPowerSpawn > POWER_EVERY) {
    room.lastPowerSpawn = now;
    const s = freeSpot(room, 120);
    room.powerups.push({ id: room.nextPowerId++, x: s.x, y: s.y, k: POWER_TYPES[Math.floor(Math.random() * POWER_TYPES.length)] });
  }
}

function snapshot(room, now) {
  return {
    t: now,
    endsAt: room.endsAt,
    p: [...room.players.values()].map(p => [
      p.id, Math.round(p.x), Math.round(p.y), +p.angle.toFixed(2), Math.max(0, Math.round(p.hp)), p.alive ? 1 : 0,
      Math.round(p.shield), p.power || '', p.kills, p.deaths,
      p.alive ? 0 : Math.max(0, p.respawnAt - now), Math.max(0, p.dashReadyAt - now), now < (p.spawnShieldUntil || 0) ? 1 : 0,
      Math.round(p.vx), Math.round(p.vy), p.power ? Math.max(0, p.powerUntil - now) : 0,
    ]),
    b: room.bullets.map(b => [b.id, Math.round(b.x), Math.round(b.y), Math.round(b.vx), Math.round(b.vy), b.c, b.o]),
    u: room.powerups.map(u => [u.id, Math.round(u.x), Math.round(u.y), u.k]),
    e: room.events,
  };
}

let tickN = 0, last = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now; tickN++;
  for (const room of rooms.values()) {
    step(room, dt, now);
    if (tickN % SEND_EVERY === 0 && (room.state === 'playing' || room.events.length)) {
      io.to(room.code).volatile.emit('state', snapshot(room, now));
      room.events = [];
    }
  }
}, 1000 / TICK);

// ---------------- Conexiones ----------------
io.on('connection', socket => {
  let room = null;

  function joinRoom(r, name, color) {
    room = r;
    const p = newPlayer(socket.id, cleanName(name), cleanColor(color));
    room.players.set(socket.id, p);
    if (!room.hostId || !room.players.has(room.hostId)) room.hostId = socket.id;
    socket.join(room.code);
    socket.emit('joined', { code: room.code, you: socket.id, colors: COLORS });
    if (room.state === 'playing') {
      spawn(room, p);
      socket.emit('start', { map: MAP, endsAt: room.endsAt, settings: room.settings });
    }
    sendLobby(room);
  }

  socket.on('create', ({ name, color } = {}) => {
    if (room) leave();
    const code = makeCode();
    const r = { code, hostId: socket.id, players: new Map(), bullets: [], powerups: [], state: 'lobby', settings: { killTarget: 10, timeLimit: 180 }, endsAt: 0, events: [], nextBulletId: 1, nextPowerId: 1, lastPowerSpawn: 0, botCount: 0 };
    rooms.set(code, r);
    joinRoom(r, name, color);
  });

  socket.on('join', ({ code, name, color } = {}) => {
    const r = rooms.get(String(code || '').toUpperCase().trim());
    if (!r) return socket.emit('errorMsg', 'No existe una sala con ese código.');
    if (r.players.size >= MAX_PLAYERS) return socket.emit('errorMsg', 'La sala está llena.');
    if (room) leave();
    joinRoom(r, name, color);
  });

  const isHost = () => room && room.hostId === socket.id;

  socket.on('settings', s => {
    if (!isHost() || room.state === 'playing' || !s) return;
    const kt = [5, 10, 15, 25].includes(+s.killTarget) ? +s.killTarget : room.settings.killTarget;
    const tl = [120, 180, 300, 600].includes(+s.timeLimit) ? +s.timeLimit : room.settings.timeLimit;
    room.settings = { killTarget: kt, timeLimit: tl };
    sendLobby(room);
  });
  socket.on('addBot', () => { if (isHost()) { addBot(room); sendLobby(room); } });
  socket.on('removeBot', () => {
    if (!isHost()) return;
    const bots = [...room.players.values()].filter(p => p.isBot);
    if (bots.length) { room.players.delete(bots[bots.length - 1].id); sendLobby(room); }
  });
  socket.on('start', () => { if (isHost() && room.state !== 'playing') startGame(room); });
  socket.on('stop', () => { if (isHost() && room.state === 'playing') endGame(room); });

  socket.on('input', inp => {
    if (!room || !inp) return;
    const p = room.players.get(socket.id);
    if (!p) return;
    const wasDash = p.input.dash;
    p.input = {
      mx: Number(inp.mx) || 0, my: Number(inp.my) || 0,
      angle: Number.isFinite(+inp.angle) ? +inp.angle : 0,
      shoot: !!inp.shoot, dash: wasDash || !!inp.dash,
    };
  });

  function leave() {
    if (!room) return;
    room.players.delete(socket.id);
    socket.leave(room.code);
    const humans = [...room.players.values()].filter(p => !p.isBot);
    if (!humans.length) {
      if (room.endTimer) clearTimeout(room.endTimer);
      rooms.delete(room.code);
    } else {
      if (room.hostId === socket.id) room.hostId = humans[0].id;
      sendLobby(room);
    }
    room = null;
  }
  socket.on('leave', leave);
  socket.on('disconnect', leave);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  Bolitas Blaster listo en el puerto ${PORT}`);
  console.log(`  En este equipo:   http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces()))
    for (const n of list || []) if (n.family === 'IPv4' && !n.internal) console.log(`  En tu WiFi/LAN:   http://${n.address}:${PORT}`);
  console.log('');
});
