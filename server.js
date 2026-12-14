// Kaugummiautomat Server, ohne externe Pakete. Start: node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const PRIVATE = path.join(__dirname, 'private-files');
const codes = JSON.parse(fs.readFileSync(path.join(__dirname, 'codes.json'), 'utf8'));

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };

const tokens = new Map();   // token -> { file, name, expires }
const attempts = new Map(); // ip -> { count, resetAt }

function tooManyAttempts(ip) {
  const now = Date.now();
  let a = attempts.get(ip);
  if (!a || a.resetAt < now) a = { count: 0, resetAt: now + 10 * 60 * 1000 };
  a.count++;
  attempts.set(ip, a);
  return a.count > 10; // max. 10 Versuche pro 10 Minuten
}

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function safeEqual(a, b) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const ip = req.socket.remoteAddress;

  if (req.method === 'POST' && url.pathname === '/api/redeem') {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 1000) req.destroy(); });
    req.on('end', () => {
      if (tooManyAttempts(ip)) return send(res, 429, { ok: false, error: 'Zu viele Versuche. Bitte warte ein paar Minuten.' });
      let code = '';
      try { code = String(JSON.parse(data).code || '').trim().toUpperCase(); } catch (e) {}
      const entry = Object.keys(codes).find(k => safeEqual(k.toUpperCase(), code));
      if (!entry) return send(res, 200, { ok: false, error: 'Dieser Code ist ungültig.' });
      const files = codes[entry].map(f => {
        const token = crypto.randomBytes(16).toString('hex');
        tokens.set(token, { file: f.file, name: f.name || f.file, expires: Date.now() + 10 * 60 * 1000 });
        return { name: f.name || f.file, url: '/download/' + token };
      });
      send(res, 200, { ok: true, files });
    });
    return;
  }

  if (req.method === 'GET' && url.pathname.startsWith('/download/')) {
    const t = tokens.get(url.pathname.slice('/download/'.length));
    if (!t || t.expires < Date.now()) return send(res, 410, 'Link abgelaufen. Bitte Code erneut eingeben.', 'text/plain; charset=utf-8');
    const full = path.join(PRIVATE, path.basename(t.file));
    if (!fs.existsSync(full)) return send(res, 404, 'Datei fehlt.', 'text/plain; charset=utf-8');
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="' + encodeURIComponent(path.basename(t.file)) + '"'
    });
    return fs.createReadStream(full).pipe(res);
  }

  if (req.method === 'GET') {
    let p = url.pathname === '/' ? '/index.html' : url.pathname;
    const full = path.normalize(path.join(PUBLIC, p));
    if (!full.startsWith(PUBLIC) || !fs.existsSync(full) || fs.statSync(full).isDirectory())
      return send(res, 404, 'Nicht gefunden', 'text/plain; charset=utf-8');
    return send(res, 200, fs.readFileSync(full), MIME[path.extname(full)] || 'application/octet-stream');
  }
  send(res, 405, 'Nicht erlaubt', 'text/plain');
});

setInterval(() => { const n = Date.now(); for (const [k, v] of tokens) if (v.expires < n) tokens.delete(k); }, 60000);
server.listen(PORT, () => console.log('Kaugummiautomat läuft auf http://localhost:' + PORT));
