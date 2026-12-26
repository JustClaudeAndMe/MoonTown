const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), { WebSocketServer } = require('ws');
const PORT = process.env.PORT || 3000;
const FILE = process.env.DATA_FILE || path.join(__dirname, 'world.json');
const indexPaths = [path.join(__dirname, 'public', 'index.html'), path.join(__dirname, 'index.html')];
const pagePath = indexPaths.find(p => fs.existsSync(p));
if (!pagePath) throw new Error('index.html not found in public/ or root directory.');
const page = fs.readFileSync(pagePath);

let world = { players: {}, tiles: {}, market: {} }, dirty = false;

// Shared Real-Player Moon GP F1 Race State (max 15 real players, 10 coin entry fee)
const f1Race = {
  state: 'open', // open | countdown | racing | finished
  entries: {},   // playerId -> { name, finished, time, fouls, pen, joinedAt }
  maxPlayers: 15,
  fee: 10,
  targetLaps: 2,
  startedAt: 0,
  lastWinner: ''
};
const bcastRace = () => wss.clients.forEach(ws => ws.id && send(ws, { c: 'f1', id: 'state', d: f1Race }));
const f1SysMsg = (text) => {
  const key = crypto.randomUUID();
  const m = { from: 'system', name: '🏁 FIA STEWARD', to: 'all', text, t: Date.now() };
  wss.clients.forEach(o => o.id && send(o, { c: 'messages', id: key, d: m }));
};

if (fs.existsSync(FILE)) {
  try { world = JSON.parse(fs.readFileSync(FILE, 'utf8')); }
  catch (e) { console.error('Failed to parse world.json, starting fresh:', e.message); }
}
for (const p of Object.values(world.players)) p.on = false;

const server = http.createServer((q, r) => {
  if (q.url === '/health') {
    r.writeHead(200, { 'Content-Type': 'application/json' });
    return r.end(JSON.stringify({ ok: true, playersOnline: [...wss.clients].filter(c => c.id).length }));
  }
  r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  r.end(page);
});

const wss = new WebSocketServer({ server, maxPayload: 4096 });
const num = (v, a, b) => Number.isFinite(v) ? Math.max(a, Math.min(b, v)) : 0;
const pub = p => ({ name: p.name, job: p.job, coins: Math.floor(p.coins || 0), x: p.x, z: p.z, a: p.a, car: p.car, ride: p.ride, suit: p.suit || 0xf97316, emote: p.emote || '', trophies: Math.floor(p.trophies || 0), on: p.on });
const send = (ws, m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
const all = (c, id, d) => wss.clients.forEach(ws => ws.id && send(ws, { c, id, d: d && c === 'players' && ws.id !== id ? pub(d) : d }));

function clean(d) {
  const p = {
    name: String(d.name || 'Player').slice(0, 16),
    job: d.job === 'brick' ? 'brick' : 'wood',
    x: num(d.x, -240, 240),
    z: num(d.z, -240, 240),
    a: num(d.a, -1e6, 1e6),
    car: !!d.car,
    bike: !!d.bike,
    ride: Math.round(num(d.ride, 0, 3)),
    suit: Math.floor(num(d.suit, 0, 0xffffff)) || 0xf97316,
    suits: Array.isArray(d.suits) ? d.suits.slice(0, 12).map(x => Math.floor(num(x, 0, 0xffffff))) : [],
    emote: ['wave', 'dance', 'flip', 'cheer', ''].includes(d.emote) ? d.emote : '',
    trophies: Math.floor(num(d.trophies, 0, 9999)),
    on: true
  };
  for (const k of ['coins', 'wood', 'brick', 'food', 'hp', 'gas', 'day']) p[k] = num(d[k], -1000, 1e6);
  return p;
}

function apply(ws, { op, c, id, d }) {
  const me = ws.id;
  if (c === 'players' && op === 'set' && id === me) {
    world.players[me] = clean(d);
    all(c, me, world.players[me]);
  } else if (c === 'tiles' && op === 'set' && /^-?\d{1,3}_-?\d{1,3}$/.test(id) && !world.tiles[id] && ['house', 'shop'].includes(d.type)) {
    const lbl = d.label ? String(d.label).trim().slice(0, 16) : '';
    all(c, id, world.tiles[id] = { type: d.type, owner: me, label: lbl });
  } else if (c === 'tiles' && op === 'update' && Object.hasOwn(world.tiles, id) && world.tiles[id].owner === me) {
    const lbl = String(d.label || '').trim().slice(0, 16);
    world.tiles[id].label = lbl;
    all(c, id, world.tiles[id]);
  } else if (c === 'market' && op === 'add') {
    const q = Math.floor(num(d.qty, 0, 99)), price = Math.floor(num(d.price, 0, 999));
    if (!q || !price || !['wood', 'brick'].includes(d.item) || Object.values(world.market).filter(o => o.seller === me).length >= 20) return false;
    const key = crypto.randomUUID();
    all(c, key, world.market[key] = { seller: me, name: world.players[me]?.name || 'Player', item: d.item, qty: q, price, buyer: null });
  } else if (c === 'market' && Object.hasOwn(world.market, id)) {
    const o = world.market[id];
    if (op === 'update' && !o.buyer && d.buyer === me) { o.buyer = me; all(c, id, o); }
    else if (op === 'delete' && o.seller === me) { delete world.market[id]; all(c, id, null); }
    else return false;
  } else if (c === 'messages' && op === 'add') {
    const text = String(d.text || '').trim().slice(0, 200);
    if (!text) return false;
    const key = crypto.randomUUID();
    const target = String(d.to || 'all');
    const m = { from: me, name: world.players[me]?.name || 'Player', to: target, text, t: Date.now() };
    wss.clients.forEach(o => {
      if (!o.id) return;
      if (target === 'all' || o.id === target || o.id === me) send(o, { c, id: key, d: m });
    });
    return true;
  } else if (c === 'f1') {
    const pName = world.players[me]?.name || 'Racer';
    if (op === 'join') {
      if (f1Race.state === 'racing' || f1Race.state === 'countdown') return false;
      if (f1Race.entries[me]) return true;
      const count = Object.keys(f1Race.entries).length;
      if (count >= f1Race.maxPlayers) { f1SysMsg(`${pName}: Grid FULL (15/15)!`); return false; }
      if (f1Race.state === 'finished') { f1Race.state = 'open'; f1Race.entries = {}; }
      f1Race.entries[me] = { name: pName, finished: false, time: 0, fouls: 0, pen: 0, joinedAt: Date.now() };
      f1SysMsg(`${pName} joined Moon GP! (${count + 1}/15 racers ready)`);
      bcastRace();
      return true;
    } else if (op === 'start') {
      if (f1Race.state !== 'open' || Object.keys(f1Race.entries).length < 1) return false;
      f1Race.state = 'countdown';
      f1SysMsg(`🔴 RED LIGHTS ON! ${Object.keys(f1Race.entries).length} real racers on grid — GET READY!`);
      bcastRace();
      setTimeout(() => {
        if (f1Race.state === 'countdown') {
          f1Race.state = 'racing';
          f1Race.startedAt = Date.now();
          f1SysMsg('🟢 LIGHTS OUT & AWAY WE GO! (Stay on track — fouls = +3s!)');
          bcastRace();
        }
      }, 3500);
      return true;
    } else if (op === 'foul' && f1Race.entries[me] && f1Race.state === 'racing') {
      const e = f1Race.entries[me];
      const reason = String(d?.reason || 'Track Limits').slice(0, 28);
      const pen = Math.min(10, Math.max(2, Math.floor(num(d?.pen, 2, 10))));
      e.fouls += 1; e.pen += pen;
      f1SysMsg(`⚠️ FOUL: ${e.name} — ${reason} (+${pen}s penalty)`);
      bcastRace();
      return true;
    } else if (op === 'finish' && f1Race.entries[me] && !f1Race.entries[me].finished && f1Race.state === 'racing') {
      const e = f1Race.entries[me];
      const rawSec = Math.max(5, (Date.now() - f1Race.startedAt) / 1000);
      e.finished = true; e.time = +(rawSec + e.pen).toFixed(2);
      const finishers = Object.entries(f1Race.entries).filter(([, x]) => x.finished).sort((a, b) => a[1].time - b[1].time);
      if (finishers.length === 1) {
        const prize = Math.max(60, Object.keys(f1Race.entries).length * f1Race.fee);
        f1Race.lastWinner = e.name;
        f1SysMsg(`🏆 ${e.name} WON THE MOON GP in ${e.time}s (${e.fouls} fouls)! Prize: +${prize} coins & TROPHY!`);
        if (world.players[me]) { world.players[me].trophies = (world.players[me].trophies || 0) + 1; all('players', me, world.players[me]); }
      } else {
        f1SysMsg(`🏁 P${finishers.length}: ${e.name} finished in ${e.time}s (${e.fouls} fouls)`);
      }
      if (finishers.length >= Object.keys(f1Race.entries).length) {
        f1Race.state = 'finished';
        setTimeout(() => { if (f1Race.state === 'finished') { f1Race.state = 'open'; f1Race.entries = {}; bcastRace(); } }, 12000);
      }
      bcastRace();
      return true;
    } else if (op === 'reset') {
      f1Race.state = 'open'; f1Race.entries = {};
      f1SysMsg('Moon GP lobby reset — Registration OPEN (10 coins, max 15)!');
      bcastRace();
      return true;
    }
    return false;
  } else {
    return false;
  }
  dirty = true;
  return true;
}

wss.on('connection', ws => {
  ws.alive = true;
  let count = 0, since = Date.now();
  ws.on('pong', () => ws.alive = true);
  ws.on('error', () => {});
  ws.on('message', raw => {
    try {
      if (Date.now() - since > 1000) { since = Date.now(); count = 0; }
      const m = JSON.parse(raw);
      if (!ws.id) {
        if (typeof m.hello !== 'string' || m.hello.length < 32) return ws.close();
        ws.id = crypto.createHash('sha256').update(m.hello).digest('hex').slice(0, 20);
        const players = {};
        for (const [id, p] of Object.entries(world.players)) players[id] = id === ws.id ? p : pub(p);
        return send(ws, { me: ws.id, init: { players, tiles: world.tiles, market: world.market, f1: { state: f1Race } } });
      }
      send(ws, { r: m.r, ok: ++count <= 40 && apply(ws, m) });
    } catch (e) { ws.close(); }
  });
  ws.on('close', () => {
    const p = world.players[ws.id];
    if (p && ![...wss.clients].some(o => o !== ws && o.id === ws.id)) {
      p.on = false;
      dirty = true;
      all('players', ws.id, p);
    }
  });
});

setInterval(() => wss.clients.forEach(ws => {
  if (!ws.alive) return ws.terminate();
  ws.alive = false;
  ws.ping();
}), 30000);

setInterval(() => {
  if (!dirty) return;
  dirty = false;
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(world));
  fs.renameSync(FILE + '.tmp', FILE);
}, 5000);

server.listen(PORT, () => console.log('Moon Town running on port ' + PORT));
