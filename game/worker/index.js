// Cloudflare Worker: serves the built game (static assets) and hosts online match rooms.
// Each room is a Durable Object (keyed by its code) holding the authoritative move list.
// WebSockets use the hibernation API, so idle rooms cost nothing.
import { Xiangqi } from '../src/engine/xiangqi.js';

const CODE_RE = /^[A-Z0-9]{4,8}$/;
const CID_RE = /^[A-Za-z0-9-]{16,64}$/;
const IDLE_MS = 14 * 24 * 3600 * 1000;
const MAX_SOCKETS = 40;          // two players + spectators per room
const MAX_MSG = 512;             // bytes; real messages are ~80
const MSG_BURST = 30, MSG_WINDOW = 10_000;   // per socket: at most 30 messages per 10 s
const MAX_MOVES = 600;           // a game this long is called a draw
const DEV_HOSTS = new Set(['localhost:5181', '127.0.0.1:5181']);   // the Vite dev client, which proxies /api here
const inRange = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const validSq = q => q && typeof q === 'object' && inRange(q.x, 0, 8) && inRange(q.y, 0, 9);

// security headers for everything the worker answers itself (static files get the same set from public/_headers)
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Cache-Control': 'no-store',
};
const reply = (body, status = 200, extra = {}) => new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...SEC_HEADERS, ...extra } });

export class Room {
  constructor(state, env) {
    this.state = state; this.env = env; this.data = null; this.engine = null;
    this.rate = new WeakMap();     // socket → { n, t } message budget (resets if the room hibernates, which only happens when idle)
  }

  async load() {
    if (!this.data) {
      this.data = (await this.state.storage.get('room')) ||
        { moves: [], seats: { r: null, b: null }, rematch: {}, result: null, game: 1, created: Date.now() };
      this.engine = null;
    }
    return this.data;
  }
  async save() {
    await this.state.storage.put('room', this.data);
    await this.state.storage.setAlarm(Date.now() + IDLE_MS);   // forget abandoned rooms
  }
  async alarm() {
    if (this.state.getWebSockets().length) { await this.state.storage.setAlarm(Date.now() + IDLE_MS); return; }
    await this.state.storage.deleteAll(); this.data = null; this.engine = null;
  }

  game() {
    if (!this.engine) {
      const g = new Xiangqi();
      for (const m of this.data.moves) g.move(m.from, m.to);
      this.engine = g;
    }
    return this.engine;
  }

  seatOf(cid) {
    const s = this.data.seats;
    return s.r === cid ? 'r' : s.b === cid ? 'b' : 'spectator';
  }

  presence() {
    const on = { r: false, b: false }; let watchers = 0;
    for (const ws of this.state.getWebSockets()) {
      const seat = this.seatOf(this.state.getTags(ws)[0]);
      if (seat === 'spectator') watchers++; else on[seat] = true;
    }
    return { r: on.r, b: on.b, watchers };
  }

  stateFor(cid) {
    const d = this.data;
    return { t: 'state', code: d.code, moves: d.moves, you: this.seatOf(cid), result: d.result, rematch: d.rematch, game: d.game, presence: this.presence() };
  }

  broadcast(obj, except) {
    const s = JSON.stringify(obj);
    for (const ws of this.state.getWebSockets()) if (ws !== except) { try { ws.send(s); } catch {} }
  }

  broadcastState() {
    for (const ws of this.state.getWebSockets()) {
      try { ws.send(JSON.stringify(this.stateFor(this.state.getTags(ws)[0]))); } catch {}
    }
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (req.headers.get('Upgrade') !== 'websocket') return reply('expected websocket', 426);
    const cid = url.searchParams.get('cid') || '';
    if (!CID_RE.test(cid)) return reply('bad client id', 400);
    if (this.state.getWebSockets().length >= MAX_SOCKETS) return reply('room is full', 503);
    const code = url.pathname.split('/')[3] || '';
    if (!CODE_RE.test(code)) return reply('bad room code', 400);
    const d = await this.load();
    if (!d.code) { d.code = code; await this.save(); }
    // seat assignment: first two distinct clients play, everyone else watches
    if (d.seats.r !== cid && d.seats.b !== cid) {
      if (!d.seats.r) d.seats.r = cid;
      else if (!d.seats.b) d.seats.b = cid;
      await this.save();
    }
    const pair = new WebSocketPair();
    this.state.acceptWebSocket(pair[1], [cid]);
    pair[1].send(JSON.stringify(this.stateFor(cid)));
    this.broadcast({ t: 'presence', presence: this.presence() }, pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws, raw) {
    // budget and shape checks first: anything odd closes the socket
    if (typeof raw !== 'string' || raw.length > MAX_MSG) { try { ws.close(1009, 'too big'); } catch {} return; }
    const now = Date.now(), r = this.rate.get(ws) || { n: 0, t: now };
    if (now - r.t > MSG_WINDOW) { r.n = 0; r.t = now; }
    if (++r.n > MSG_BURST) { try { ws.close(1008, 'slow down'); } catch {} return; }
    this.rate.set(ws, r);
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
    const d = await this.load();
    const cid = this.state.getTags(ws)[0];
    const seat = this.seatOf(cid);
    if (m.t === 'ping') { ws.send('{"t":"pong"}'); return; }
    if (m.t === 'sync') { ws.send(JSON.stringify(this.stateFor(cid))); return; }
    if (seat === 'spectator') return;
    if (m.t === 'move') {
      const g = this.game();
      if (!validSq(m.from) || !validSq(m.to) || !Number.isInteger(m.n)) return;
      if (d.result || g.turn !== seat || m.n !== d.moves.length) { ws.send(JSON.stringify(this.stateFor(cid))); return; }
      const from = { x: m.from.x, y: m.from.y }, to = { x: m.to.x, y: m.to.y };
      const res = g.move(from, to);
      if (!res) { ws.send(JSON.stringify(this.stateFor(cid))); return; }
      d.moves.push({ from, to });
      if (res.winner) d.result = res.winner === 'draw' ? { winner: 'draw', why: 'draw' } : { winner: res.winner, why: res.checkmate ? 'checkmate' : 'stalemate' };
      else if (d.moves.length >= MAX_MOVES) d.result = { winner: 'draw', why: 'draw' };
      d.rematch = {};
      await this.save();
      this.broadcast({ t: 'move', from, to, n: d.moves.length, result: d.result }, ws);
      ws.send(JSON.stringify({ t: 'ack', n: d.moves.length, result: d.result }));
      return;
    }
    if (m.t === 'resign') {
      if (d.result) return;
      d.result = { winner: seat === 'r' ? 'b' : 'r', why: 'resign' };
      await this.save(); this.broadcastState();
      return;
    }
    if (m.t === 'rematch') {
      if (!d.result && d.moves.length > 0) return;    // only after a finished game (or before the first move)
      d.rematch[seat] = true;
      if (d.rematch.r && d.rematch.b) {
        d.seats = { r: d.seats.b, b: d.seats.r };     // swap colours
        d.moves = []; d.result = null; d.rematch = {}; d.game++;
        this.engine = null;
      }
      await this.save(); this.broadcastState();
    }
  }

  async webSocketError(ws) { try { ws.close(1011, 'error'); } catch {} }

  async webSocketClose(ws) {
    try { ws.close(); } catch {}
    this.broadcast({ t: 'presence', presence: this.presence() }, ws);
  }
}

export default {
  async fetch(req, env) {
    try {
      const url = new URL(req.url);
      if (url.pathname.startsWith('/api/')) {
        if (req.method !== 'GET') return reply('method not allowed', 405, { Allow: 'GET' });
        if (url.pathname === '/api/health') return reply('{"ok":true}', 200, { 'Content-Type': 'application/json' });
        if (url.pathname.startsWith('/api/room/')) {
          const code = (url.pathname.split('/')[3] || '').toUpperCase();
          if (!CODE_RE.test(code) || url.pathname.split('/').length !== 4) return reply('bad room code', 400);
          if (req.headers.get('Upgrade') !== 'websocket') return reply('expected websocket', 426);
          // only pages served from this site may open game sockets (stops other sites driving a visitor's seat)
          let originHost = null; try { originHost = new URL(req.headers.get('Origin')).host; } catch {}
          if (!originHost || (originHost !== url.host && !DEV_HOSTS.has(originHost))) return reply('forbidden', 403);
          // per-address connection budget, so nobody can mint thousands of rooms or hammer one
          if (env.CONNECT_LIMIT) {
            const ip = req.headers.get('CF-Connecting-IP') || 'local';
            const { success } = await env.CONNECT_LIMIT.limit({ key: ip });
            if (!success) return reply('too many connections, try again in a minute', 429, { 'Retry-After': '60' });
          }
          const u = new URL(req.url); u.pathname = `/api/room/${code}`; u.search = `?cid=${encodeURIComponent(url.searchParams.get('cid') || '')}`;
          return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(new Request(u, req));
        }
        return reply('not found', 404);
      }
      return env.ASSETS.fetch(req);
    } catch (e) {
      console.error(e);
      return reply('server error', 500);
    }
  },
};
