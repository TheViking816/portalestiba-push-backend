const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const source = fs.readFileSync(require('node:path').join(__dirname, '../api/auth/app-cpe-recovery-email.js'), 'utf8');
function setup(overrides = {}) {
  const sent = [];
  const sandbox = { module: { exports: {} }, Buffer, console: { error() {} }, process: { env: { APP_CPE_RECOVERY_RELAY_SECRET: 'relay-secret', GMAIL_USER: 'sender@example.test', GMAIL_APP_PASSWORD: 'test-secret', ...overrides } }, require(name) {
    if (name === 'node:crypto') return crypto;
    if (name === 'nodemailer') return { createTransport() { return { async sendMail(message) { sent.push(message); return { accepted: [message.to] }; }, close() {} }; } };
    throw new Error(name);
  } };
  vm.runInNewContext(source, sandbox);
  const res = { statusCode: 200, body: null, setHeader() {}, status(n) { this.statusCode = n; return this; }, json(value) { this.body = value; return this; } };
  const req = { method: 'POST', headers: { authorization: 'Bearer relay-secret' }, body: { email: 'owner@example.test', token: 'a'.repeat(64) } };
  return { run: sandbox.module.exports, req, res, sent };
}
test('relay rejects unauthenticated calls and methods without sending', async () => {
  for (const patch of [{ method: 'GET' }, { headers: {} }, { headers: { authorization: 'Bearer wrong' } }]) {
    const s = setup(); await s.run({ ...s.req, ...patch }, s.res);
    assert.ok([401,405].includes(s.res.statusCode)); assert.equal(s.sent.length, 0);
  }
});
test('relay rejects invalid recipients and tokens', async () => {
  for (const body of [{ email: 'owner@example.test', token: '<script>' }, { email: 'bad\n@example.test', token: 'a'.repeat(64) }]) {
    const s = setup(); await s.run({ ...s.req, body }, s.res);
    assert.equal(s.res.statusCode, 400); assert.equal(s.sent.length, 0);
  }
});
test('relay sends a fixed App CPE template using existing Gmail account', async () => {
  const s = setup(); await s.run(s.req, s.res);
  assert.equal(s.res.statusCode, 200); assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0].to, s.req.body.email);
  assert.match(s.sent[0].html, /https:\/\/cpe-app-flax\.vercel\.app\/#\/recuperar\?token=/);
  assert.match(s.sent[0].from, /App CPE/);
});
test('relay reports a configuration failure instead of a false send', async () => {
  const s = setup({ GMAIL_APP_PASSWORD: '' }); await s.run(s.req, s.res);
  assert.equal(s.res.statusCode, 502); assert.equal(s.sent.length, 0);
});
