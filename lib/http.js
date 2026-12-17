// Router + sesi cookie terenkripsi + CSRF + parser body. Tanpa framework (cocok untuk Vercel Node runtime).
const { seal, unseal, safeEqual, token } = require('./security');
const { HttpError } = require('./util');
const { Raw } = require('./html');

const COOKIE = 'ksid';
const MAX_BODY = 4 * 1024 * 1024;

function parseCookies(h) {
  const out = {};
  for (const part of String(h || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

async function readStream(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new HttpError(413, 'Data terlalu besar (maks 4 MB).');
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readBody(req) {
  const type = String(req.headers['content-type'] || '');
  let raw;
  let pre; // Vercel membuat req.body secara lazy; di Node biasa undefined
  try { pre = req.body; } catch { pre = undefined; }
  if (pre !== undefined && pre !== null) {
    if (Buffer.isBuffer(pre)) raw = pre.toString('utf8');
    else if (typeof pre === 'string') raw = pre;
    else if (typeof pre === 'object') return pre;
  } else {
    raw = await readStream(req);
  }
  if (!raw) return {};
  if (type.includes('application/json')) {
    try { return JSON.parse(raw); } catch { throw new HttpError(400, 'JSON tidak valid.'); }
  }
  if (type.includes('application/x-www-form-urlencoded')) {
    const o = {};
    for (const [k, v] of new URLSearchParams(raw)) o[k] = v;
    return o;
  }
  return {};
}

function compile(pattern) {
  const names = [];
  const re = pattern.replace(/\/:([A-Za-z_]+)/g, (_, n) => { names.push(n); return '/([^/]+)'; });
  return { re: new RegExp('^' + re + '/?$'), names };
}

function createApp() {
  const routes = [];
  const add = (method, pattern, handlers) => routes.push({ method, ...compile(pattern), handlers });
  const app = {
    get: (p, ...h) => add('GET', p, h),
    post: (p, ...h) => add('POST', p, h),
  };

  app.handle = async function handle(req, res) {
    const c = new Ctx(req, res);
    try {
      await c.init();
      const route = routes.find((r) => {
        if (r.method !== req.method && !(r.method === 'GET' && req.method === 'HEAD')) return false;
        const m = r.re.exec(c.path);
        if (!m) return false;
        c.params = {};
        r.names.forEach((n, i) => { c.params[n] = decodeURIComponent(m[i + 1]); });
        return true;
      });
      if (!route) throw new HttpError(404, 'Halaman tidak ditemukan.');
      if (req.method === 'POST') {
        const sent = (c.body && c.body._csrf) || req.headers['x-csrf-token'] || '';
        if (!c.session.csrf || !safeEqual(sent, c.session.csrf)) {
          throw new HttpError(403, 'Sesi formulir kedaluwarsa. Muat ulang halaman lalu coba lagi.');
        }
      }
      for (const h of route.handlers) {
        await h(c);
        if (res.writableEnded || res.headersSent) break;
      }
      if (!res.writableEnded) throw new HttpError(500, 'Handler tidak mengirim respons.');
    } catch (err) {
      await c.fail(err);
    }
  };
  return app;
}

class Ctx {
  constructor(req, res) {
    this.req = req; this.res = res;
    const u = new URL(req.url, 'http://localhost');
    this.path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, '') : u.pathname;
    this.query = Object.fromEntries(u.searchParams);
    this.params = {};
    this.body = {};
    this.user = null; this.store = null;
    this.cookies = parseCookies(req.headers.cookie);
  }
  async init() {
    const s = this.cookies[COOKIE] ? unseal(this.cookies[COOKIE]) : null;
    const valid = s && typeof s === 'object' && s.exp > Date.now();
    this.session = valid ? s : { csrf: token(18) };
    if (!this.session.csrf) { this.session.csrf = token(18); this._force = true; }
    if (!valid) this._force = true; // sesi baru -> kirim cookie
    this._sess0 = JSON.stringify(this.session);
    if (this.req.method === 'POST') this.body = await readBody(this.req);
  }
  get csrf() { return this.session.csrf; }
  get https() { return (this.req.headers['x-forwarded-proto'] || '').split(',')[0] === 'https' || !!process.env.VERCEL; }
  flash(type, msg) { (this.session.flash ||= []).push({ type, msg }); }
  takeFlash() { const f = this.session.flash || []; delete this.session.flash; return f; }

  _cookieHeader() {
    const now = JSON.stringify(this.session);
    if (now === this._sess0 && !this._force) return null;
    this.session.exp = Date.now() + 7 * 24 * 3600 * 1000;
    const flags = ['Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${7 * 24 * 3600}`];
    if (this.https) flags.push('Secure');
    return `${COOKIE}=${seal(this.session)}; ${flags.join('; ')}`;
  }
  send(status, body, type = 'text/html; charset=utf-8', headers = {}) {
    if (this.res.headersSent) return;
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
    const h = { 'Content-Type': type, 'Content-Length': buf.length, 'X-Content-Type-Options': 'nosniff', ...headers };
    if (!h['Cache-Control']) h['Cache-Control'] = 'no-store';
    if (!headers['X-No-Session']) { const ck = this._cookieHeader(); if (ck) h['Set-Cookie'] = ck; }
    delete h['X-No-Session'];
    this.res.writeHead(status, h);
    this.res.end(this.req.method === 'HEAD' ? undefined : buf);
  }
  html(content, status = 200) { this.send(status, content instanceof Raw ? content.s : String(content)); }
  json(obj, status = 200) { this.send(status, JSON.stringify(obj), 'application/json; charset=utf-8'); }
  redirect(url, status = 302) { this.send(status, '', 'text/plain', { Location: url }); }
  file(buf, type, headers = {}) { this.send(200, buf, type, { 'X-No-Session': '1', ...headers }); }
  async fail(err) {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    const msg = err.status ? err.message : 'Terjadi kesalahan pada server.' + (process.env.APP_DEBUG === 'true' ? ' ' + err.message : '');
    const wantsJson = String(this.req.headers.accept || '').includes('application/json') || this.path.endsWith('/checkout');
    try {
      if (wantsJson) return this.json({ ok: false, message: msg }, status);
      const { errorPage } = require('../views/layout');
      return this.html(errorPage(status, msg), status);
    } catch (e2) {
      if (!this.res.headersSent) { this.res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }); }
      this.res.end(msg);
    }
  }
}

module.exports = { createApp, HttpError };
