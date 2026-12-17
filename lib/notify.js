const { normalizePhone } = require('./util');

async function sendEmail(to, subject, text) {
  const from = process.env.MAIL_FROM || 'KasirKu <onboarding@resend.dev>';
  if (process.env.RESEND_API_KEY) {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, text }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error('Resend ' + r.status + ': ' + (await r.text()).slice(0, 200));
    return;
  }
  if (process.env.SMTP_HOST) {
    const nodemailer = require('nodemailer');
    const port = Number(process.env.SMTP_PORT) || 587;
    const t = nodemailer.createTransport({
      host: process.env.SMTP_HOST, port,
      secure: process.env.SMTP_SECURE === 'true' || port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
    await t.sendMail({ from, to, subject, text });
    return;
  }
  throw new Error('Email belum dikonfigurasi (isi SMTP_HOST atau RESEND_API_KEY).');
}

async function sendWhatsApp(phone, message) {
  const token = process.env.WA_TOKEN;
  if (!token) throw new Error('WhatsApp belum dikonfigurasi (isi WA_TOKEN).');
  const r = await fetch(process.env.WA_API_URL || 'https://api.fonnte.com/send', {
    method: 'POST',
    headers: { Authorization: token },
    body: new URLSearchParams({ target: normalizePhone(phone), message }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.status === false) throw new Error('WhatsApp gagal: ' + (j.reason || r.status));
}

// Mengirim ke email dan WhatsApp; tidak pernah melempar error (hasil dikembalikan).
async function notify({ email, phone, subject, message }) {
  const res = { email: false, whatsapp: false, errors: [] };
  if (email) { try { await sendEmail(email, subject, message); res.email = true; } catch (e) { res.errors.push('Email: ' + e.message); } }
  if (phone) { try { await sendWhatsApp(phone, message); res.whatsapp = true; } catch (e) { res.errors.push('WhatsApp: ' + e.message); } }
  if (phone) res.waLink = `https://wa.me/${normalizePhone(phone)}?text=${encodeURIComponent(message)}`;
  if (email) res.mailto = `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`;
  return res;
}
module.exports = { notify, sendEmail, sendWhatsApp };
