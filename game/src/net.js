// Online match rooms: a thin WebSocket client for the Cloudflare Durable Object in worker/index.js.
// The server owns the authoritative move list and validates every move; the client replays it.

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function newRoomCode(n = 5) {
  const a = new Uint32Array(n); crypto.getRandomValues(a);
  return [...a].map(v => ALPHABET[v % ALPHABET.length]).join('');
}

function clientId() {
  let id = null; try { id = localStorage.getItem('xq-cid'); } catch {}
  if (!id || !/^[A-Za-z0-9-]{16,64}$/.test(id)) {
    // older Safari has no randomUUID
    id = crypto.randomUUID ? crypto.randomUUID() : [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
    try { localStorage.setItem('xq-cid', id); } catch {}
  }
  return id;
}

export class Net {
  constructor(handlers) {
    this.h = handlers;            // { state(msg), move(msg), presence(msg), rematch(msg), status(text) }
    this.ws = null; this.code = null; this.closed = true; this.retry = 0;
  }

  connect(code) {
    this.close();
    this.code = code.toUpperCase(); this.closed = false; this.retry = 0;
    this._open();
  }

  _open() {
    if (this.closed) return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = this.ws = new WebSocket(`${proto}//${location.host}/api/room/${encodeURIComponent(this.code)}?cid=${encodeURIComponent(clientId())}`);
    this.h.status && this.h.status('connecting');
    ws.onopen = () => { this.retry = 0; this.h.status && this.h.status('open'); this._ping = setInterval(() => this.send({ t: 'ping' }), 25000); };
    ws.onmessage = e => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      const fn = this.h[m.t]; if (fn) fn(m);
    };
    ws.onclose = () => {
      clearInterval(this._ping);
      if (this.closed) return;
      this.h.status && this.h.status('reconnecting');
      const delay = Math.min(8000, 500 * 2 ** this.retry++);
      setTimeout(() => this._open(), delay);
    };
    ws.onerror = () => {};
  }

  send(obj) { if (this.ws && this.ws.readyState === 1) { this.ws.send(JSON.stringify(obj)); return true; } return false; }

  close() {
    this.closed = true;
    if (this.ws) { try { this.ws.close(); } catch {} }
    this.ws = null;
  }

  get link() { return `${location.origin}/?room=${this.code}`; }
}
