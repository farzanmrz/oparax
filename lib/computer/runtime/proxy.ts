import { FILL_SECONDS, VIEW_GRANT_SECONDS, VIEW_SESSION_MINUTES } from "@/lib/limits";

// The bot computer's only public door, on port 6080 (carried from origin/main:lib/desktop-proxy.cjs).
// It answers exactly five things: the grant exchange (POST /session), the live view's socket
// (/socket), POST /fill, GET /shot and GET /activity. Its health check listens on this machine
// only (127.0.0.1:6081). The app's origin and the preview token's digest come from config.json,
// which the server rewrites each time it reaches the computer.
// The text is a TypeScript template, so the script spells no "$" followed by "{" of its own.

export const PROXY_CJS = String.raw`'use strict';
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const ws = require('/usr/share/nodejs/ws');
const driver = require('./driver.cjs');

const stateDir = path.join(os.homedir(), '.oparax');
const configPath = path.join(stateDir, 'config.json');
const grantsDir = path.join(stateDir, 'grants');
const controlPath = path.join(stateDir, 'owner-control');
const epochsDir = path.join(stateDir, 'epochs');
const release = path.basename(__dirname);
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const GRANT_MS = ${VIEW_GRANT_SECONDS} * 1000;
const SESSION_MS = ${VIEW_SESSION_MINUTES} * 60000;
const FILL_MS = ${FILL_SECONDS} * 1000;
const digest = (value) => crypto.createHash('sha256').update(value).digest('hex');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length &&
  crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const headers = {
  'cache-control': 'no-store, private, max-age=0',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
};

function validOrigin(origin) {
  try {
    const url = new URL(origin);
    return url.origin === origin && (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost'));
  } catch {
    return false;
  }
}
function config() {
  try {
    const data = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (validOrigin(data.origin) && /^[a-f0-9]{64}$/.test(data.shot) && Number.isSafeInteger(data.until)) return data;
  } catch {}
  return null;
}

// The newest control move's epoch: each take and hand back writes an empty file named by it.
function newestEpoch() {
  let newest = -1;
  try {
    for (const name of fs.readdirSync(epochsDir)) if (/^\d{1,15}$/.test(name)) newest = Math.max(newest, Number(name));
  } catch {}
  return newest;
}

// A grant is redeemed once: the rename takes its file away before it is read. A control grant
// from before the newest control move is refused.
function redeem(value, kinds) {
  if (!tokenPattern.test(value)) return null;
  const claim = path.join(stateDir, 'used-' + crypto.randomUUID());
  try { fs.renameSync(path.join(grantsDir, digest(value)), claim); } catch { return null; }
  try {
    const data = JSON.parse(fs.readFileSync(claim, 'utf8'));
    const now = Date.now();
    if (!kinds.includes(data.kind) || !Number.isSafeInteger(data.expiresAt) || data.expiresAt <= now || data.expiresAt > now + GRANT_MS + 5000) return null;
    if (data.kind === 'control' && !(Number.isSafeInteger(data.epoch) && data.epoch >= newestEpoch())) return null;
    return { kind: data.kind };
  } catch {
    return null;
  } finally {
    fs.rmSync(claim, { force: true });
  }
}

// Live view sessions. A session is observe or control, opens one socket, and ends when that socket
// closes, its time runs out, or (for control) the owner-control file is removed.
const sessions = new Map();
const links = new Set();
let paused = false;
let lastInput = 0;

function controlOpen() {
  for (const session of sessions.values()) if (session.kind === 'control') return true;
  return false;
}
function endSession(key) {
  const session = sessions.get(key);
  if (!session) return;
  sessions.delete(key);
  clearTimeout(session.timer);
  if (session.link) session.link.close();
  if (session.kind === 'control' && !controlOpen()) fs.rmSync(controlPath, { force: true });
}
function startSession(kind) {
  if (kind === 'control') {
    // The newest control session wins; the database's epoch keeps an older tab from taking over.
    for (const [key, session] of sessions) if (session.kind === 'control') endSession(key);
    fs.writeFileSync(controlPath, String(Date.now()), { mode: 0o600 });
  }
  const token = crypto.randomBytes(32).toString('base64url');
  const key = digest(token);
  const now = Date.now();
  const session = { kind, until: now + SESSION_MS, openBy: now + GRANT_MS, link: null, timer: null };
  session.timer = setTimeout(() => endSession(key), SESSION_MS);
  session.timer.unref();
  sessions.set(key, session);
  return { token, expiresAt: session.until };
}
setInterval(() => {
  const now = Date.now();
  for (const [key, session] of sessions) if (!session.link && session.openBy < now) endSession(key);
  const exists = fs.existsSync(controlPath);
  if (controlOpen() && !exists) {
    for (const [key, session] of sessions) if (session.kind === 'control') endSession(key);
  } else if (!controlOpen() && exists) {
    // Take control writes the file before the page opens its socket; one never opened expires.
    try { if (now - fs.statSync(controlPath).mtimeMs > GRANT_MS + 5000) fs.rmSync(controlPath, { force: true }); } catch {}
  }
}, 1000).unref();

const viewers = {
  pause() { paused = true; for (const link of links) link.pause(); },
  resume() { paused = false; for (const link of links) link.resume(); },
};

// Reads the viewer's side of the VNC protocol message by message. An observe session passes no
// keyboard, pointer or clipboard message; nothing passes while a sign-in is typed; encodings that
// would change the message format are removed, and any other message closes the socket.
const ENCODINGS = new Set([0, 1, 2, 5, 6, 7, 15, 16, 21, -223, -224, -239, -240, -260, -307]);
const encodingAllowed = (e) => ENCODINGS.has(e) || (e >= -32 && e <= -23) || (e >= -256 && e <= -247);
function viewerFilter(kind, forward) {
  let buffer = Buffer.alloc(0);
  let stage = 'version';
  let pendingUpdate = null;
  function length() {
    if (buffer.length < 1) return 0;
    switch (buffer[0]) {
      case 0: return buffer.length >= 20 ? 20 : 0;
      case 2: {
        if (buffer.length < 4) return 0;
        const size = 4 + 4 * buffer.readUInt16BE(2);
        return buffer.length >= size ? size : 0;
      }
      case 3: return buffer.length >= 10 ? 10 : 0;
      case 4: return buffer.length >= 8 ? 8 : 0;
      case 5: return buffer.length >= 6 ? 6 : 0;
      case 6: {
        if (buffer.length < 8) return 0;
        const text = Math.abs(buffer.readInt32BE(4));
        if (text > 1048576) throw new Error('clipboard too large');
        return buffer.length >= 8 + text ? 8 + text : 0;
      }
      default: throw new Error('unsupported message');
    }
  }
  function handle(message) {
    const type = message[0];
    if (type === 2) {
      const kept = [];
      for (let i = 0; i < message.readUInt16BE(2); i++) {
        const encoding = message.readInt32BE(4 + 4 * i);
        if (encodingAllowed(encoding)) kept.push(encoding);
      }
      const out = Buffer.alloc(4 + 4 * kept.length);
      out[0] = 2;
      out.writeUInt16BE(kept.length, 2);
      kept.forEach((encoding, i) => out.writeInt32BE(encoding, 4 + 4 * i));
      return forward(out);
    }
    if (type === 3) {
      if (paused) { pendingUpdate = message; return; }
      return forward(message);
    }
    if (type === 4 || type === 5 || type === 6) {
      if (kind !== 'control' || paused) return;
      lastInput = Date.now();
      return forward(message);
    }
    return forward(message);
  }
  return {
    push(chunk) {
      buffer = buffer.length ? Buffer.concat([buffer, chunk]) : Buffer.from(chunk);
      for (;;) {
        if (stage === 'version') {
          if (buffer.length < 12) return;
          const version = buffer.subarray(0, 12).toString('latin1');
          if (!/^RFB 003\.00[378]\n$/.test(version)) throw new Error('unsupported version');
          forward(buffer.subarray(0, 12));
          buffer = buffer.subarray(12);
          stage = version === 'RFB 003.003\n' ? 'init' : 'security';
        } else if (stage === 'security') {
          if (buffer.length < 1) return;
          // The local VNC server offers no password: only the "none" type is ever chosen.
          if (buffer[0] !== 1) throw new Error('unsupported security');
          forward(buffer.subarray(0, 1));
          buffer = buffer.subarray(1);
          stage = 'init';
        } else if (stage === 'init') {
          if (buffer.length < 1) return;
          // Always shared, so one viewer never disconnects another.
          forward(Buffer.from([1]));
          buffer = buffer.subarray(1);
          stage = 'messages';
        } else {
          const size = length();
          if (size === 0) return;
          const message = Buffer.from(buffer.subarray(0, size));
          buffer = buffer.subarray(size);
          handle(message);
        }
      }
    },
    release() {
      if (!pendingUpdate) return;
      // A full picture after a pause, so the view shows the screen as it is now.
      const request = Buffer.from(pendingUpdate);
      request[1] = 0;
      pendingUpdate = null;
      forward(request);
    },
  };
}

function connect(key, session, client) {
  const target = net.createConnection({ host: '127.0.0.1', port: 5900 });
  const stream = ws.createWebSocketStream(client);
  const filter = viewerFilter(session.kind, (bytes) => target.write(bytes));
  let blocked = false;
  const link = {
    pause() { target.pause(); },
    resume() { filter.release(); if (!blocked) target.resume(); },
    close() { stream.destroy(); target.destroy(); },
  };
  session.link = link;
  links.add(link);
  if (paused) link.pause();
  let closed = false;
  const done = () => {
    if (closed) return;
    closed = true;
    links.delete(link);
    link.close();
    endSession(key);
  };
  stream.on('data', (chunk) => { try { filter.push(chunk); } catch { done(); } });
  target.on('data', (data) => { if (!stream.write(data)) { blocked = true; target.pause(); } });
  stream.on('drain', () => { blocked = false; if (!paused) target.resume(); });
  stream.on('error', done);
  stream.on('close', done);
  target.on('error', done);
  target.on('close', done);
}

function reply(res, status, body = '', type = 'text/plain; charset=utf-8', extra = {}) {
  res.writeHead(status, { ...headers, 'content-type': type, ...extra });
  res.end(body);
}
async function readBody(req, max) {
  if (Number(req.headers['content-length']) > max) return null;
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > max) return null;
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}
function bearer(req) {
  const value = req.headers.authorization || '';
  return value.startsWith('Bearer ') ? value.slice(7) : '';
}
const mediaType = (req) => (req.headers['content-type'] || '').split(';')[0].trim();

async function handle(req, res) {
  const raw = req.url || '';
  if (!raw.startsWith('/') || raw.startsWith('//') || /[\\\r\n]/.test(raw)) return reply(res, 400);
  const route = raw.split('?')[0];
  const current = config();
  if (!current) return reply(res, 503);

  if (req.method === 'POST' && route === '/session') {
    // The live view's page exchanges its single-use grant for a session token it keeps in memory.
    const origin = req.headers.origin;
    if (origin !== current.origin) return reply(res, 403);
    const cors = { 'access-control-allow-origin': origin, vary: 'Origin' };
    if (mediaType(req) !== 'text/plain') return reply(res, 415, '', undefined, cors);
    const body = await readBody(req, 64);
    if (body === null) return reply(res, 413, '', undefined, cors);
    const grant = redeem(body.trim(), ['observe', 'control']);
    if (!grant) return reply(res, 403, '', undefined, cors);
    const session = startSession(grant.kind);
    return reply(res, 200, JSON.stringify({ token: session.token, kind: grant.kind, expiresAt: session.expiresAt }), 'application/json', cors);
  }

  if (req.method === 'POST' && route === '/fill') {
    if (mediaType(req) !== 'application/json') return reply(res, 415);
    const body = await readBody(req, 4096);
    if (body === null) return reply(res, 413);
    if (!redeem(bearer(req), ['fill'])) return reply(res, 401);
    let input;
    try { input = JSON.parse(body); } catch { return reply(res, 400); }
    const text = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
    if (!input || !text(input.site, 253) || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(input.site) || !text(input.username, 320) || !text(input.password, 1024)) {
      return reply(res, 400);
    }
    const result = await driver.fill({ site: input.site, username: input.username, password: input.password }, viewers);
    return reply(res, 200, JSON.stringify({ result }), 'application/json');
  }

  if (req.method === 'GET' && (route === '/shot' || route === '/activity')) {
    const token = bearer(req);
    if (!tokenPattern.test(token) || !same(digest(token), current.shot) || current.until <= Date.now()) return reply(res, 401);
    if (route === '/activity') return reply(res, 200, JSON.stringify({ lastInput }), 'application/json');
    const jpeg = await driver.shot().catch(() => null);
    if (!jpeg) return reply(res, 503);
    return reply(res, 200, jpeg, 'image/jpeg');
  }
  return reply(res, 404);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(() => { if (!res.headersSent) reply(res, 500); else res.destroy(); });
});
server.requestTimeout = FILL_MS + 15000;
server.headersTimeout = 10000;
const sockets = new ws.WebSocketServer({
  noServer: true,
  perMessageDeflate: false,
  maxPayload: 2 * 1024 * 1024,
  handleProtocols: (protocols) => (protocols.has('binary') ? 'binary' : false),
});
server.on('upgrade', (req, socket, head) => {
  const refuse = () => socket.end('HTTP/1.1 401 Unauthorized\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n');
  const current = config();
  if (!current || (req.url || '').split('?')[0] !== '/socket' || req.headers.origin !== current.origin) return refuse();
  // The session token rides in the socket's subprotocol list, never in its address or a cookie.
  const offered = String(req.headers['sec-websocket-protocol'] || '').split(',').map((p) => p.trim());
  const presented = offered.find((p) => p.startsWith('oparax.'));
  const token = presented ? presented.slice(7) : '';
  if (!tokenPattern.test(token)) return refuse();
  const key = digest(token);
  const session = sessions.get(key);
  if (!session || session.link || session.until <= Date.now()) return refuse();
  sockets.handleUpgrade(req, socket, head, (client) => connect(key, session, client));
});
server.listen(6080, '0.0.0.0');

http.createServer((req, res) => {
  if (req.url === '/healthz') return res.end('ready ' + release);
  res.statusCode = 404;
  res.end();
}).listen(6081, '127.0.0.1');
`;
