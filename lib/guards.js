const db = require('./db');
const { HttpError } = require('./util');

const STORE_COLS = 'id,name,address,phone,logo_mime,instagram,facebook,tiktok,whatsapp,website,footer_note,paper,auto_print,plan_id,expires_at,is_active';

async function loadUser(c) {
  if (c.user || !c.session.uid) return c.user;
  const u = await db.one('SELECT id,store_id,name,email,phone,role,is_active,last_seen_at FROM users WHERE id=$1', [c.session.uid]);
  if (!u || !u.is_active) { delete c.session.uid; return null; }
  c.user = u;
  if (!u.last_seen_at || Date.now() - u.last_seen_at > 60000) await db.q('UPDATE users SET last_seen_at=$1 WHERE id=$2', [Date.now(), u.id]).catch(() => {});  // untuk monitoring developer
  if (u.store_id) c.store = await db.one(`SELECT ${STORE_COLS} FROM stores WHERE id=$1`, [u.store_id]);
  return u;
}

async function requireLogin(c) {
  await loadUser(c);
  if (!c.user) { c.flash('info', 'Silakan masuk terlebih dahulu.'); return c.redirect('/login'); }
}
const homeFor = (u) => (u.role === 'developer' ? '/dev' : '/app');

const role = (...roles) => async (c) => {
  await requireLogin(c);
  if (c.res.writableEnded) return;
  if (!roles.includes(c.user.role)) {
    if (c.req.method === 'GET') { c.flash('error', 'Anda tidak punya akses ke halaman itu.'); return c.redirect(homeFor(c.user)); }
    throw new HttpError(403, 'Anda tidak punya akses.');
  }
  if (c.user.role === 'developer') {
    const o = await db.one("SELECT COUNT(*) AS n FROM orders WHERE status='review'");
    const p = await db.one("SELECT COUNT(*) AS n FROM password_requests WHERE status='pending'");
    c.badges = { orders: o.n, passwords: p.n };
  } else if (!c.store) throw new HttpError(403, 'Akun belum terhubung ke toko.');
};

const isExpired = (s) => !s.is_active || (s.expires_at && s.expires_at < Date.now());
async function subscribed(c) {
  if (c.user.role === 'developer') return;
  if (isExpired(c.store)) {
    if (c.user.role === 'owner') { c.flash('error', 'Langganan berakhir atau toko dinonaktifkan. Silakan perpanjang.'); return c.redirect('/app/langganan'); }
    throw new HttpError(403, 'Langganan toko berakhir. Hubungi pemilik toko.');
  }
}
module.exports = { loadUser, requireLogin, role, subscribed, homeFor, isExpired };
