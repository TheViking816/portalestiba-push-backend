const { timingSafeEqual } = require('node:crypto');
const nodemailer = require('nodemailer');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  const expected = process.env.APP_CPE_RECOVERY_RELAY_SECRET;
  const actual = Buffer.from(req.headers.authorization || '');
  const wanted = Buffer.from(`Bearer ${expected || ''}`);
  if (!expected || actual.length !== wanted.length || !timingSafeEqual(actual, wanted)) return res.status(401).json({ ok: false });
  const { email, token } = req.body || {};
  if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return res.status(400).json({ ok: false });
  const link = `https://cpe-app-flax.vercel.app/#/recuperar?token=${token}`;
  const message = {
    to: email,
    subject: 'Recupera tu contraseña de App CPE',
    text: `Has solicitado recuperar tu contraseña de App CPE. Abre este enlace: ${link}\nCaduca en una hora y solo se puede usar una vez. Si no lo has solicitado, ignora este mensaje.`,
    html: `<h2>Recuperar contraseña de App CPE</h2><p>Abre el siguiente enlace para elegir una nueva contraseña:</p><p><a href="${link}">Cambiar mi contraseña</a></p><p>Caduca en una hora y solo se puede usar una vez.</p><p>Si no lo has solicitado, ignora este mensaje.</p>`
  };
  try {
    if (process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL) {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...message, from: process.env.RESEND_FROM_EMAIL, reply_to: 'portalestibavlc@gmail.com' }),
        signal: AbortSignal.timeout(7000)
      });
      if (!response.ok || !(await response.json()).id) throw new Error('Email not accepted');
    } else {
      if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) throw new Error('Email not configured');
      const transport = nodemailer.createTransport({ service: 'gmail', auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD }, connectionTimeout: 5000, socketTimeout: 7000 });
      try {
        const result = await transport.sendMail({ ...message, from: `App CPE <${process.env.GMAIL_USER}>`, replyTo: 'portalestibavlc@gmail.com' });
        if (!result.accepted?.length) throw new Error('Email not accepted');
      } finally { transport.close(); }
    }
    return res.status(200).json({ ok: true });
  } catch {
    console.error('App CPE recovery email delivery failed');
    return res.status(502).json({ ok: false });
  }
};
