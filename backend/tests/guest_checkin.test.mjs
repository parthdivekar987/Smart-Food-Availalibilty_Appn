/**
 * Guest email check-in, offer opt-in, admin guest list/export/offers and unsubscribe.
 * Needs the backend running (default http://localhost:4000). Cleans up its own data.
 *   node tests/guest_checkin.test.mjs     # or: npm run test:guests
 */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const API = process.env.API_URL || 'http://localhost:4000/api/v1';
let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) { passed++; console.log(`  ✔ ${name}`); } else { failed++; console.log(`  ✘ ${name} ${detail}`); }
};
const call = async (method, path, { token, body, raw } = {}) => {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (raw) return { status: res.status, text: await res.text(), headers: res.headers };
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  return { status: res.status, data };
};
const login = async (email) => (await call('POST', '/auth/login', { body: { email, password: '123456' } })).data;

const stamp = Date.now();
const emailA = `checkin-e2e-${stamp}-a@gmail.com`;
const emailB = `checkin-e2e-${stamp}-b@gmail.com`;
let sessionId = null;

try {
  console.log(`\nGuest check-in against ${API}\n`);
  const admin = await login('admin@restaurant.com');
  const waiter = await login('waiter@restaurant.com');
  const freeBefore = (await call('GET', '/guest/tables')).data.data.filter((t) => !t.isOccupied).length;

  console.log('Email is required and validated before seating');
  const noEmail = await call('POST', '/guest/walk-in', { body: {} });
  check('no email → refused with EMAIL_REQUIRED', noEmail.status === 400 && noEmail.data?.code === 'EMAIL_REQUIRED', JSON.stringify(noEmail.data));
  const badFormat = await call('POST', '/guest/walk-in', { body: { guest: { email: 'not-an-email' } } });
  check('malformed email → refused', badFormat.status === 400 && /valid email/i.test(badFormat.data?.message));
  const typo = await call('POST', '/guest/walk-in', { body: { guest: { email: 'someone@gmial.com' } } });
  check('provider typo → "Did you mean gmail.com?"', typo.status === 400 && /gmail\.com/.test(typo.data?.message), typo.data?.message);
  const deadDomain = await call('POST', '/guest/walk-in', { body: { guest: { email: `x@no-such-domain-${stamp}.com` } } });
  check('domain that cannot receive mail → refused', deadDomain.status === 400 && /can't receive email/i.test(deadDomain.data?.message), deadDomain.data?.message);
  const freeAfterRejects = (await call('GET', '/guest/tables')).data.data.filter((t) => !t.isOccupied).length;
  check('rejected check-ins did not occupy any table', freeAfterRejects === freeBefore, `${freeBefore} → ${freeAfterRejects}`);

  console.log('Check-in, joining a table, consent');
  const walk = await call('POST', '/guest/walk-in', { body: { guest: { email: emailA.toUpperCase(), name: '  Asha   Rao ' } } });
  sessionId = walk.data?.session?.id;
  const tableId = walk.data?.table?.id;
  check('valid email → seated', walk.status === 201 && !!sessionId, JSON.stringify(walk.data));
  let a = await prisma.guestContact.findUnique({ where: { email: emailA } });
  check('email stored lower-case, name tidied', a?.email === emailA && a?.name === 'Asha Rao', JSON.stringify(a));
  check('first visit counted, NOT opted in by default', a?.visitCount === 1 && a?.marketingOptIn === false);

  const tables = await call('GET', '/tables', { token: admin.accessToken });
  const qr = new URL((tables.data.data || tables.data).find((t) => t.id === tableId).qrCodeUrl);
  const qrToken = qr.searchParams.get('token');

  const joinB = await call('POST', '/guest/session', { body: { tableId, token: qrToken, guest: { email: emailB, marketingOptIn: true } } });
  check('second diner scans the same table → joins the same session', joinB.status === 200 && joinB.data?.session?.id === sessionId);
  let b = await prisma.guestContact.findUnique({ where: { email: emailB } });
  check('ticking the box records consent with a timestamp', b?.marketingOptIn === true && !!b?.optInAt);

  await call('POST', '/guest/session', { body: { tableId, token: qrToken, guest: { email: emailA } } });
  a = await prisma.guestContact.findUnique({ where: { email: emailA } });
  check('re-scanning in the same visit does not double-count', a?.visitCount === 1, `visits=${a?.visitCount}`);

  await call('POST', '/guest/session', { body: { tableId, token: qrToken, guest: { email: emailB, marketingOptIn: false } } });
  b = await prisma.guestContact.findUnique({ where: { email: emailB } });
  check('an unticked box never silently unsubscribes someone', b?.marketingOptIn === true);

  const qrNoEmail = await call('POST', '/guest/session', { body: { tableId, token: qrToken } });
  check('QR scan without email is refused too', qrNoEmail.status === 400 && qrNoEmail.data?.code === 'EMAIL_REQUIRED');

  const customer = await login('customer@restaurant.com');
  const acct = await call('POST', '/guest/session', { token: customer.accessToken, body: { tableId, token: qrToken } });
  check('logged-in customer is checked in with their account email', acct.status === 200 && !!(await prisma.guestContact.findUnique({ where: { email: 'customer@restaurant.com' } })));

  const live = await call('GET', '/sessions/live', { token: admin.accessToken });
  const row = live.data.data.find((s) => s.id === sessionId);
  check('owner sees the checked-in guests on Live Tables', row?.guests?.some((g) => g.email === emailA) && row?.guests?.some((g) => g.email === emailB));
  const events = (await call('GET', `/sessions/${sessionId}/events`, { token: admin.accessToken })).data.data;
  check('timeline records each check-in', events.filter((e) => e.type === 'GUEST_CHECKED_IN').length >= 3);

  console.log('Admin guest list, export and offers');
  const list = await call('GET', `/guests?search=checkin-e2e-${stamp}`, { token: admin.accessToken });
  check('admin can search guests', list.status === 200 && list.data?.data?.length === 2, JSON.stringify(list.data?.pagination));
  const optedOnly = await call('GET', `/guests?search=checkin-e2e-${stamp}&optIn=true`, { token: admin.accessToken });
  check('filter: opted-in only', optedOnly.data?.data?.length === 1 && optedOnly.data.data[0].email === emailB);
  check('waiters cannot see the guest list', (await call('GET', '/guests', { token: waiter.accessToken })).status === 403);
  check('guests (no login) cannot see the guest list', (await call('GET', '/guests')).status === 401);
  const csv = await call('GET', '/guests/export', { token: admin.accessToken, raw: true });
  check('CSV export includes the guests', csv.status === 200 && csv.text.includes(emailA) && /text\/csv/.test(csv.headers.get('content-type')));

  const shortOffer = await call('POST', '/guests/offers', { token: admin.accessToken, body: { subject: 'Hi', message: 'short' } });
  check('offer with too-short subject/message is rejected', shortOffer.status === 400);
  const offer = await call('POST', '/guests/offers', { token: admin.accessToken, body: { subject: 'Weekend special', message: 'Twenty percent off all biryanis this weekend.', testTo: 'owner@gmail.com' } });
  if (process.env.SMTP_HOST) check('test offer email sent', offer.status === 200 && offer.data?.sent === 1, JSON.stringify(offer.data));
  else check('without SMTP configured, sending explains what to set up (503)', offer.status === 503 && /SMTP/.test(offer.data?.message), JSON.stringify(offer.data));
  check('waiters cannot send offers', (await call('POST', '/guests/offers', { token: waiter.accessToken, body: { subject: 'x', message: 'y' } })).status === 403);

  console.log('Unsubscribe');
  b = await prisma.guestContact.findUnique({ where: { email: emailB } });
  const page = await call('GET', `/guests/unsubscribe/${b.unsubscribeToken}`, { raw: true });
  b = await prisma.guestContact.findUnique({ where: { email: emailB } });
  check('opening the link shows a confirm button but changes nothing yet', page.status === 200 && /<form method="post">/.test(page.text) && b.marketingOptIn === true);
  const unsub = await call('POST', `/guests/unsubscribe/${b.unsubscribeToken}`, { raw: true });
  b = await prisma.guestContact.findUnique({ where: { email: emailB } });
  check('confirming unsubscribes and records when', unsub.status === 200 && b.marketingOptIn === false && !!b.optOutAt);
  const bogus = await call('POST', '/guests/unsubscribe/00000000-0000-0000-0000-000000000000', { raw: true });
  check('unknown unsubscribe link → 404 page', bogus.status === 404);
} catch (err) {
  failed++;
  console.error('Test crashed:', err);
} finally {
  // Cleanup: free the table and remove test guests
  if (sessionId) {
    await prisma.tableSession.update({ where: { id: sessionId }, data: { status: 'CLOSED', endedAt: new Date() } }).catch(() => {});
  }
  await prisma.guestContact.deleteMany({ where: { email: { startsWith: `checkin-e2e-${stamp}` } } }).catch(() => {});
  await prisma.guestContact.deleteMany({ where: { email: 'customer@restaurant.com', createdAt: { gte: new Date(stamp) } } }).catch(() => {});
  await prisma.$disconnect();
  console.log(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}
