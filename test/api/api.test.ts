// Starts the real app on a random port with a throwaway data file, then talks to it over HTTP.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Settings must be in place before the app (and its config) is loaded
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'party-hire-test-'));
Object.assign(process.env, {
  DATA_FILE: path.join(dir, 'bookings.json'),
  ADMIN_PASSWORD: 'test-password',
  BANK_DETAILS: 'Name: SECRET BANK DETAILS',
  COLLECTION_ADDRESS: '9 SECRET Lane',
  TOTAL_TABLES: '10',
  TOTAL_CHAIRS: '60',
  TABLE_PRICE: '7.5',
  CHAIR_PRICE: '1.5',
  BOOKING_FEE: '1.5',
  DEPOSIT_PERCENT: '10',
  HOME_POSTCODE: '', // keep tests offline: no postcode lookups
  SERVICE_AREA: 'Didsbury & South Manchester',
  AREAS_COVERED: 'Didsbury, Chorlton, Stockport',
  BUSINESS_NAME: 'Test Hire',
  CONTACT_PHONE: '07000 111222',
  TELEGRAM_BOT_TOKEN: 'test-token',
  TELEGRAM_CHAT_ID: '4242',
});

let server: Server;
let base = '';
let ipCounter = 0;

// A fake Telegram API, so we can see exactly what would be sent without contacting Telegram
let telegram: Server;
const telegramSent: { path: string; body: { chat_id: string; text: string } }[] = [];
let telegramUpdates: unknown[] = [];

before(async () => {
  telegram = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/bottest-token/sendMessage') {
        telegramSent.push({ path: req.url, body: JSON.parse(raw) });
        res.end(JSON.stringify({ ok: true, result: {} }));
      } else if (req.url === '/bottest-token/getUpdates') {
        res.end(JSON.stringify({ ok: true, result: telegramUpdates }));
      } else {
        res.statusCode = 401;
        res.end(JSON.stringify({ ok: false, description: 'Unauthorized' }));
      }
    });
  });
  telegram.listen(0);
  await new Promise((r) => telegram.once('listening', r));
  process.env.TELEGRAM_API_URL = `http://127.0.0.1:${(telegram.address() as AddressInfo).port}`;

  const { app } = await import('../../src/app');
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server.close();
  telegram.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

// Each call looks like a different visitor, so the booking rate limit doesn't get in the way
function call(method: string, url: string, body?: unknown, opts: { auth?: string; ip?: string } = {}) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Forwarded-For': opts.ip ?? `10.0.0.${++ipCounter}`,
  };
  if (opts.auth !== undefined) headers.Authorization = 'Basic ' + Buffer.from(opts.auth).toString('base64');
  return fetch(base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
const admin = (method: string, url: string, body?: unknown) => call(method, url, body, { auth: 'owner:test-password' });

const todayUK = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
function daysFromNow(n: number): string {
  const d = new Date(todayUK() + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function bookingBody(over: Record<string, unknown> = {}) {
  return {
    start: daysFromNow(20), end: daysFromNow(21), tables: 2, chairs: 10,
    name: 'Sam Tester', phone: '07123 456789', email: 'sam@example.com',
    delivery: false, paymentMethod: 'cash', notes: '', ...over,
  };
}

async function book(over: Record<string, unknown> = {}) {
  const res = await call('POST', '/api/bookings', bookingBody(over));
  const json = await res.json();
  assert.equal(res.status, 200, JSON.stringify(json));
  return json as { id: string; ref: string };
}

async function availability(day: string) {
  const res = await call('GET', `/api/availability?from=${day}&to=${day}`);
  return ((await res.json()) as { days: Record<string, { tables: number; chairs: number }> }).days[day];
}

// ---------------------------------------------------------------------------

test('public config shows prices but never your bank details', async () => {
  const res = await call('GET', '/api/config');
  const text = await res.text();
  assert.equal(res.status, 200);
  const cfg = JSON.parse(text);
  assert.equal(cfg.tablePrice, 7.5);
  assert.equal(cfg.totalTables, 10);
  assert.ok(!text.includes('SECRET BANK DETAILS'));
});

test('quote endpoint prices a hire', async () => {
  const res = await call('POST', '/api/quote', { start: daysFromNow(30), end: daysFromNow(31), tables: 2, chairs: 10 });
  const q = await res.json();
  assert.deepEqual(q.errors, []);
  assert.equal(q.hireTotal, 45); // £30 for day 1, day 2 at half price
  assert.equal(q.deposit, 4.5);
});

test('big orders get the discount, and the booking remembers it', async () => {
  const cfg = (await (await call('GET', '/api/config')).json()) as { extraDayPercent: number; bulkDiscountTables: number; bulkDiscountPercent: number };
  assert.deepEqual([cfg.extraDayPercent, cfg.bulkDiscountTables, cfg.bulkDiscountPercent], [50, 4, 10]);
  const day = daysFromNow(130);
  const q = (await (await call('POST', '/api/quote', { start: day, end: day, tables: 4, chairs: 24 })).json()) as { hireTotal: number; discount: number };
  assert.deepEqual([q.hireTotal, q.discount], [59.4, 6.6]); // £66 less 10%
  const { id } = await book({ start: day, end: day, tables: 4, chairs: 24 });
  const { booking } = (await (await call('GET', `/api/bookings/${id}`)).json()) as { booking: { hireTotal: number; total: number } };
  assert.equal(booking.hireTotal, 59.4);
  assert.equal(booking.total, 60.9); // + £1.50 booking fee
  const list = (await (await admin('GET', '/admin/api/bookings')).json()) as { bookings: { id: string; discount?: number }[] };
  assert.equal(list.bookings.find((b) => b.id === id)!.discount, 6.6);
});

test('a booking with missing details is rejected with helpful errors', async () => {
  const res = await call('POST', '/api/bookings', { tables: 0, chairs: 0 });
  assert.equal(res.status, 400);
  const { errors } = await res.json();
  assert.ok(errors.includes('Please choose your dates.'));
  assert.ok(errors.includes('Please enter your name.'));
  assert.ok(errors.includes('Please choose how you would like to pay.'));
});

test('dates in the past and hires longer than the max are rejected', async () => {
  let res = await call('POST', '/api/bookings', bookingBody({ start: daysFromNow(-3), end: daysFromNow(-2) }));
  assert.ok((await res.json()).errors.includes('Start date is in the past.'));
  res = await call('POST', '/api/bookings', bookingBody({ start: daysFromNow(5), end: daysFromNow(30) }));
  assert.ok((await res.json()).errors.some((e: string) => e.startsWith('Maximum hire')));
});

test('delivery bookings need an address and postcode', async () => {
  const res = await call('POST', '/api/bookings', bookingBody({ delivery: true }));
  assert.equal(res.status, 400);
  assert.ok((await res.json()).errors.includes('Please enter your delivery address and postcode.'));
});

test('a valid booking is saved as pending with the right totals', async () => {
  const { id, ref } = await book({ start: daysFromNow(40), end: daysFromNow(41) });
  assert.match(ref, /^PH-[0-9A-F]{6}$/);
  const res = await call('GET', `/api/bookings/${id}`);
  const { booking } = await res.json();
  assert.equal(booking.status, 'pending');
  assert.equal(booking.hireTotal, 45); // 2 days, the second at half price
  assert.equal(booking.total, 46.5); // + £1.50 booking fee, collection is free
  assert.equal(booking.deposit, 4.5);
  assert.equal(booking.amountDue, 51);
});

test("the customer's status page only shows their first name, not their phone or email", async () => {
  const { id } = await book({ start: daysFromNow(42), end: daysFromNow(42) });
  const text = await (await call('GET', `/api/bookings/${id}`)).text();
  assert.ok(text.includes('"name":"Sam"'));
  assert.ok(!text.includes('Tester'));
  assert.ok(!text.includes('07123'));
  assert.ok(!text.includes('sam@example.com'));
});

test('unknown booking ids return 404', async () => {
  assert.equal((await call('GET', '/api/bookings/does-not-exist')).status, 404);
});

test('bots that fill the hidden field are ignored', async () => {
  const before = (await (await admin('GET', '/admin/api/bookings')).json()).bookings.length;
  const res = await call('POST', '/api/bookings', bookingBody({ website: 'http://spam.example' }));
  assert.equal(res.status, 200);
  const afterCount = (await (await admin('GET', '/admin/api/bookings')).json()).bookings.length;
  assert.equal(afterCount, before);
});

test('admin needs the right password', async () => {
  assert.equal((await call('GET', '/admin/api/bookings')).status, 401);
  assert.equal((await call('GET', '/admin/api/bookings', undefined, { auth: 'owner:wrong' })).status, 401);
  assert.equal((await admin('GET', '/admin/api/bookings')).status, 200);
  assert.equal((await call('GET', '/admin')).status, 401);
});

test('only CONFIRMED bookings use up stock', async () => {
  const day = daysFromNow(50);
  const { id } = await book({ start: day, end: day, tables: 3, chairs: 20 });
  assert.deepEqual(await availability(day), { tables: 10, chairs: 60 }); // pending: nothing reserved

  const res = await admin('PATCH', `/admin/api/bookings/${id}`, { status: 'confirmed' });
  assert.equal(res.status, 200);
  assert.deepEqual(await availability(day), { tables: 7, chairs: 40 });

  await admin('PATCH', `/admin/api/bookings/${id}`, { status: 'cancelled' });
  assert.deepEqual(await availability(day), { tables: 10, chairs: 60 }); // cancelling frees it again
});

test('customers cannot request more than is left', async () => {
  const day = daysFromNow(55);
  const { id } = await book({ start: day, end: day, tables: 8, chairs: 0 });
  await admin('PATCH', `/admin/api/bookings/${id}`, { status: 'confirmed' });
  const res = await call('POST', '/api/bookings', bookingBody({ start: day, end: day, tables: 5, chairs: 0 }));
  assert.equal(res.status, 400);
  assert.ok((await res.json()).errors[0].includes('only 2 tables'));
});

test('confirming a booking that would overbook warns first, and can be forced', async () => {
  const day = daysFromNow(60);
  const a = await book({ start: day, end: day, tables: 8, chairs: 0 });
  const b = await book({ start: day, end: day, tables: 8, chairs: 0 }); // allowed: a is only pending
  assert.equal((await admin('PATCH', `/admin/api/bookings/${a.id}`, { status: 'confirmed' })).status, 200);

  const warn = await admin('PATCH', `/admin/api/bookings/${b.id}`, { status: 'confirmed' });
  assert.equal(warn.status, 409);
  assert.equal((await warn.json()).canForce, true);

  const forced = await admin('PATCH', `/admin/api/bookings/${b.id}`, { status: 'confirmed', force: true });
  assert.equal(forced.status, 200);
});

test('admin can set the delivery fee and the total updates', async () => {
  const { id } = await book({ start: daysFromNow(65), end: daysFromNow(65), tables: 1, chairs: 0 });
  const res = await admin('PATCH', `/admin/api/bookings/${id}`, { deliveryFee: '12.5' });
  const { booking } = await res.json();
  assert.equal(booking.deliveryFee, 12.5);
  assert.equal(booking.total, 7.5 + 12.5 + 1.5);
  assert.equal((await admin('PATCH', `/admin/api/bookings/${id}`, { deliveryFee: -1 })).status, 400);
});

test('deposit can be marked received then returned', async () => {
  const { id } = await book({ start: daysFromNow(70), end: daysFromNow(70) });
  await admin('PATCH', `/admin/api/bookings/${id}`, { status: 'confirmed' });
  await admin('PATCH', `/admin/api/bookings/${id}`, { depositStatus: 'received' });
  const { booking } = await (await admin('PATCH', `/admin/api/bookings/${id}`, { depositStatus: 'returned' })).json();
  assert.equal(booking.depositStatus, 'returned');
  assert.ok(booking.depositReturnedAt);
  assert.equal((await admin('PATCH', `/admin/api/bookings/${id}`, { depositStatus: 'lost' })).status, 400);
});

test('bookings are saved to the data file', async () => {
  const { id } = await book({ start: daysFromNow(75), end: daysFromNow(75) });
  const saved = JSON.parse(fs.readFileSync(process.env.DATA_FILE!, 'utf8'));
  assert.ok(saved.some((b: { id: string }) => b.id === id));
});

test('the same visitor is limited to 5 booking attempts an hour', async () => {
  const ip = '10.99.99.99';
  for (let i = 0; i < 5; i++) await call('POST', '/api/bookings', {}, { ip });
  const res = await call('POST', '/api/bookings', {}, { ip });
  assert.equal(res.status, 429);
});

test('whoami (admin only) shows the IP the rate limiter uses', async () => {
  assert.equal((await call('GET', '/admin/api/whoami')).status, 401);
  const res = await call('GET', '/admin/api/whoami', undefined, { auth: 'owner:test-password', ip: '203.0.113.7' });
  const info = await res.json();
  assert.equal(info.forwardedFor, '203.0.113.7');
  assert.equal(info.ip, '203.0.113.7'); // TRUST_PROXY unset = trust the header (current behaviour)
});

test('admin can delete a booking, which frees its stock', async () => {
  const day = daysFromNow(80);
  const { id } = await book({ start: day, end: day, tables: 4, chairs: 0 });
  await admin('PATCH', `/admin/api/bookings/${id}`, { status: 'confirmed' });
  assert.equal((await availability(day)).tables, 6);

  assert.equal((await call('DELETE', `/admin/api/bookings/${id}`)).status, 401); // needs the password
  assert.equal((await admin('DELETE', `/admin/api/bookings/${id}`)).status, 200);
  assert.equal((await availability(day)).tables, 10);
  assert.equal((await call('GET', `/api/bookings/${id}`)).status, 404);
  assert.equal((await admin('DELETE', `/admin/api/bookings/${id}`)).status, 404);
});

test('admin can download all bookings as CSV and as a JSON backup', async () => {
  const { ref } = await book({ start: daysFromNow(85), end: daysFromNow(85), name: 'Export Person' });
  assert.equal((await call('GET', '/admin/api/export.csv')).status, 401);
  assert.equal((await call('GET', '/admin/api/export.json')).status, 401);

  const csv = await admin('GET', '/admin/api/export.csv');
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type')!, /text\/csv/);
  assert.match(csv.headers.get('content-disposition')!, /attachment; filename="bookings-\d{4}-\d{2}-\d{2}\.csv"/);
  const text = await csv.text();
  assert.ok(text.includes(ref) && text.includes('Export Person'));

  const backup = await admin('GET', '/admin/api/export.json');
  assert.match(backup.headers.get('content-disposition')!, /bookings-backup-/);
  const all = (await backup.json()) as { ref: string }[];
  assert.ok(all.some((b) => b.ref === ref));
});

// ---------- Telegram alerts ----------

async function waitFor<T>(get: () => T | undefined): Promise<T> {
  for (let i = 0; i < 50; i++) {
    const v = get();
    if (v !== undefined) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timed out');
}

test('a new booking sends a Telegram alert to the owner\'s chat', async () => {
  const r = await call('POST', '/api/bookings', bookingBody({ name: 'Telly Alert', notes: 'Back gate please' }));
  assert.equal(r.status, 200);
  const { ref } = (await r.json()) as { ref: string };
  const sent = await waitFor(() => telegramSent.find((m) => m.body.text.includes(ref)));
  assert.equal(sent.body.chat_id, '4242');
  const text = sent.body.text;
  assert.match(text, /New booking request PH-/);
  assert.match(text, /Telly Alert · 07123 456789/);
  assert.match(text, /2 tables, 10 chairs/);
  assert.match(text, /Collection/);
  assert.match(text, /Notes: Back gate please/);
  assert.match(text, /\/admin$/);
  assert.doesNotMatch(text, /SECRET BANK DETAILS/);
});

test('telegram setup page needs the admin password', async () => {
  assert.equal((await call('GET', '/admin/api/telegram')).status, 401);
  assert.equal((await call('GET', '/admin/api/telegram/test')).status, 401);
});

test('telegram setup page lists who has messaged the bot', async () => {
  telegramUpdates = [
    { update_id: 1, message: { chat: { id: 4242, first_name: 'Sam', last_name: 'Owner' } } },
    { update_id: 2, message: { chat: { id: 4242, first_name: 'Sam', last_name: 'Owner' } } },
    { update_id: 3, message: { chat: { id: 99, username: 'someone' } } },
  ];
  const r = await admin('GET', '/admin/api/telegram');
  assert.equal(r.status, 200);
  const body = (await r.json()) as { botTokenSet: boolean; chatIdSet: string; chatsThatMessagedTheBot: { id: number; name: string }[] };
  assert.equal(body.botTokenSet, true);
  assert.equal(body.chatIdSet, '4242');
  assert.deepEqual(body.chatsThatMessagedTheBot, [{ id: 4242, name: 'Sam Owner' }, { id: 99, name: 'someone' }]);
  assert.doesNotMatch(JSON.stringify(body), /test-token/); // never echo the secret token
});

test('telegram test button sends a test message', async () => {
  const before = telegramSent.length;
  const r = await admin('GET', '/admin/api/telegram/test');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true });
  assert.equal(telegramSent.length, before + 1);
  assert.match(telegramSent.at(-1)!.body.text, /booking alerts are working/);
});

// ---------- Blocked dates ----------

test('blocking dates needs the admin password', async () => {
  assert.equal((await call('POST', '/admin/api/blocks', { start: daysFromNow(90) })).status, 401);
  assert.equal((await call('DELETE', '/admin/api/blocks/abc')).status, 401);
});

test('bad blocked dates are rejected', async () => {
  assert.equal((await admin('POST', '/admin/api/blocks', { start: 'tomorrow' })).status, 400);
  const r = await admin('POST', '/admin/api/blocks', { start: daysFromNow(92), end: daysFromNow(91) });
  assert.equal(r.status, 400);
  assert.match(((await r.json()) as { error: string }).error, /end date is before the start/);
});

test('blocked dates show as fully booked and cannot be booked, until unblocked', async () => {
  const [d90, d91, d92, d93, d94] = [90, 91, 92, 93, 94].map(daysFromNow);
  const r = await admin('POST', '/admin/api/blocks', { start: d91, end: d93, note: 'Facebook booking' });
  assert.equal(r.status, 200);
  const { block } = (await r.json()) as { block: { id: string; start: string; end: string; note: string } };
  assert.deepEqual([block.start, block.end, block.note], [d91, d93, 'Facebook booking']);

  // the calendar: blocked days have nothing free, the days either side are untouched
  const avail = (await (await call('GET', `/api/availability?from=${d90}&to=${d94}`)).json()) as { days: Record<string, { tables: number; chairs: number }> };
  assert.deepEqual(avail.days[d90], { tables: 10, chairs: 60 });
  for (const d of [d91, d92, d93]) assert.deepEqual(avail.days[d], { tables: 0, chairs: 0 });
  assert.deepEqual(avail.days[d94], { tables: 10, chairs: 60 });

  // booking a blocked day, or a range across one, is refused with a clear message
  for (const [start, end] of [[d92, d92], [d90, d94]]) {
    const b = await call('POST', '/api/bookings', bookingBody({ start, end }));
    assert.equal(b.status, 400);
    assert.match(((await b.json()) as { errors: string[] }).errors.join(), /fully booked on some of those dates/);
  }
  // the day after is fine
  assert.equal((await call('POST', '/api/bookings', bookingBody({ start: d94, end: d94 }))).status, 200);

  // the admin page lists the block
  const list = (await (await admin('GET', '/admin/api/bookings')).json()) as { blocks: { id: string }[] };
  assert.ok(list.blocks.some((b) => b.id === block.id));

  // unblocking frees the days again
  assert.equal((await admin('DELETE', `/admin/api/blocks/${block.id}`)).status, 200);
  assert.equal((await admin('DELETE', `/admin/api/blocks/${block.id}`)).status, 404);
  const after = (await (await call('GET', `/api/availability?from=${d92}&to=${d92}`)).json()) as { days: Record<string, { tables: number }> };
  assert.equal(after.days[d92].tables, 10);
  assert.equal((await call('POST', '/api/bookings', bookingBody({ start: d92, end: d92 }))).status, 200);
});

test('admin page warns about bank details that look wrong', async () => {
  // the test settings use BANK_DETAILS without a sort code or account number
  const list = (await (await admin('GET', '/admin/api/bookings')).json()) as { warnings: string[] };
  assert.ok(list.warnings.some((w) => /sort code/.test(w)));
  assert.ok(list.warnings.some((w) => /account number/.test(w)));
});

// ---------- Peak dates ----------

test('peak dates need the admin password, and bad values are rejected', async () => {
  assert.equal((await call('POST', '/admin/api/peaks', { start: daysFromNow(100), percent: 50 })).status, 401);
  assert.equal((await call('DELETE', '/admin/api/peaks/abc')).status, 401);
  for (const percent of [0, -10, 2.5, 301, 'lots']) {
    const r = await admin('POST', '/admin/api/peaks', { start: daysFromNow(100), percent });
    assert.equal(r.status, 400, `percent ${percent}`);
  }
});

test('peak dates raise the price of new bookings on those days only', async () => {
  const [d99, d100, d101] = [99, 100, 101].map(daysFromNow);
  const r = await admin('POST', '/admin/api/peaks', { start: d100, end: d100, percent: 50, note: "New Year's Eve" });
  assert.equal(r.status, 200);
  const { peak } = (await r.json()) as { peak: { id: string; percent: number } };
  assert.equal(peak.percent, 50);

  // the calendar knows which days are peak
  const avail = (await (await call('GET', `/api/availability?from=${d99}&to=${d101}`)).json()) as { days: Record<string, { peak?: number }> };
  assert.equal(avail.days[d99].peak, undefined);
  assert.equal(avail.days[d100].peak, 50);
  assert.equal(avail.days[d101].peak, undefined);

  // 3 days, 2 tables + 10 chairs (£30/day), days 2-3 half price, middle day +50%: £30 + £22.50 + £15 = £67.50
  const q = (await (await call('POST', '/api/quote', { start: d99, end: d101, tables: 2, chairs: 10 })).json()) as { hireTotal: number; peakDays: number; peakExtra: number };
  assert.deepEqual([q.hireTotal, q.peakDays, q.peakExtra], [67.5, 1, 7.5]);

  const b = await call('POST', '/api/bookings', bookingBody({ start: d99, end: d101 }));
  assert.equal(b.status, 200);
  const { id } = (await b.json()) as { id: string };
  const saved = (await (await call('GET', `/api/bookings/${id}`)).json()) as { booking: { hireTotal: number; total: number; deposit: number } };
  assert.equal(saved.booking.hireTotal, 67.5);
  assert.equal(saved.booking.total, 69); // + £1.50 booking fee
  assert.equal(saved.booking.deposit, 7); // 10% of £67.50 = £6.75, rounded up to 50p

  // the admin page lists it; removing it puts prices back, but the existing booking keeps its price
  const list = (await (await admin('GET', '/admin/api/bookings')).json()) as { peaks: { id: string }[] };
  assert.ok(list.peaks.some((p) => p.id === peak.id));
  assert.equal((await admin('DELETE', `/admin/api/peaks/${peak.id}`)).status, 200);
  assert.equal((await admin('DELETE', `/admin/api/peaks/${peak.id}`)).status, 404);
  const q2 = (await (await call('POST', '/api/quote', { start: d99, end: d101, tables: 2, chairs: 10 })).json()) as { hireTotal: number };
  assert.equal(q2.hireTotal, 60);
  const still = (await (await call('GET', `/api/bookings/${id}`)).json()) as { booking: { hireTotal: number } };
  assert.equal(still.booking.hireTotal, 67.5);
});

// ---------- What Google sees ----------

test('homepage has the business name and area in the page itself', async () => {
  const r = await call('GET', '/');
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /<title>Test Hire \| Table &amp; Chair Hire in Didsbury &amp; South Manchester<\/title>/);
  assert.match(html, /<meta name="description" content="Table and chair hire for parties, workshops and events in Didsbury &amp; South Manchester\. Tables from £7\.50/);
  assert.match(html, /Party table &amp; chair hire in Didsbury &amp; South Manchester<\/p>/);
  assert.match(html, /Which areas do you cover\?/);
  assert.match(html, /deliver to Didsbury, Chorlton, Stockport/);
  assert.match(html, /<span data-biz>Test Hire<\/span>/);
  assert.doesNotMatch(html, /<!--(SEO_HEAD|AREA_)/);

  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1]);
  assert.equal(ld['@type'], 'LocalBusiness');
  assert.equal(ld.name, 'Test Hire');
  assert.equal(ld.telephone, '07000 111222');
  assert.deepEqual(ld.areaServed.map((p: { name: string }) => p.name), ['Didsbury', 'Chorlton', 'Stockport']);
  assert.ok(!JSON.stringify(ld).includes('SECRET BANK'));
});

test('robots.txt and sitemap.xml point Google at the homepage and away from private pages', async () => {
  const robots = await (await call('GET', '/robots.txt')).text();
  for (const line of ['Disallow: /admin', 'Disallow: /b/', 'Disallow: /api/']) assert.ok(robots.includes(line), line);
  assert.match(robots, /Sitemap: http:\/\/127\.0\.0\.1:\d+\/sitemap\.xml/);
  const sitemap = await call('GET', '/sitemap.xml');
  assert.match(sitemap.headers.get('content-type')!, /xml/);
  assert.match(await sitemap.text(), /<loc>http:\/\/127\.0\.0\.1:\d+\/<\/loc>/);
});

test('the collection address is only given to the owner, never shown publicly', async () => {
  const pages = ['/', '/api/config', `/api/availability?from=${daysFromNow(1)}&to=${daysFromNow(5)}`];
  for (const url of pages) assert.doesNotMatch(await (await call('GET', url)).text(), /SECRET Lane/, url);
  const r = await call('POST', '/api/bookings', bookingBody({ start: daysFromNow(110), end: daysFromNow(110) }));
  const { id } = (await r.json()) as { id: string };
  assert.doesNotMatch(await (await call('GET', `/api/bookings/${id}`)).text(), /SECRET Lane/);
  const list = (await (await admin('GET', '/admin/api/bookings')).json()) as { collectionAddress: string };
  assert.equal(list.collectionAddress, '9 SECRET Lane');
});

// ---------------------------------------------------------------------------
// Photos and reviews on the homepage

// Smallest bytes that look like a JPEG (the server only checks the start and for hidden EXIF data)
const fakeJpeg = (extra = '') => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xdb]), Buffer.from('fake photo' + extra), Buffer.from([0xff, 0xd9])]);
const uploadPhoto = (bytes: Buffer, caption = '', auth = 'owner:test-password', type = 'image/jpeg') =>
  fetch(`${base}/admin/api/photos?caption=${encodeURIComponent(caption)}`, {
    method: 'POST',
    headers: { 'Content-Type': type, Authorization: 'Basic ' + Buffer.from(auth).toString('base64') },
    body: new Uint8Array(bytes),
  });

test('homepage has no gallery or reviews section until you add some, and links a share image', async () => {
  const html = await (await call('GET', '/')).text();
  assert.doesNotMatch(html, /id="gallery"|id="reviews"|<!--(GALLERY|REVIEWS)-->/);
  assert.match(html, /<meta property="og:image" content="http:\/\/127\.0\.0\.1:\d+\/img\/og\.png" \/>/);
  assert.equal((await call('GET', '/img/og.png')).status, 200);
  assert.equal((await call('GET', '/img/icon.svg')).status, 200);
});

test('uploading photos needs the admin password, and only clean JPEGs are accepted', async () => {
  assert.equal((await uploadPhoto(fakeJpeg(), '', 'owner:wrong')).status, 401);
  const png = await uploadPhoto(Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
  assert.equal(png.status, 400);
  assert.match(((await png.json()) as { error: string }).error, /JPEG/);
  // a phone photo with its GPS/camera data still in it is turned away
  const withExif = await uploadPhoto(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 20]), Buffer.from('Exif\0\0GPS...')]));
  assert.equal(withExif.status, 400);
  assert.match(((await withExif.json()) as { error: string }).error, /location data/);
  assert.equal((await uploadPhoto(Buffer.alloc(0))).status, 400);
});

test('an uploaded photo shows in the homepage gallery, and removing it deletes the file', async () => {
  const r = await uploadPhoto(fakeJpeg('one'), '60th birthday <b>in Sale</b>');
  assert.equal(r.status, 200);
  const { photo } = (await r.json()) as { photo: { id: string; file: string } };
  assert.match(photo.file, /^[0-9a-f]{16}\.jpg$/);

  const img = await call('GET', `/photos/${photo.file}`);
  assert.equal(img.status, 200);
  assert.match(img.headers.get('content-type')!, /image\/jpeg/);
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), fakeJpeg('one'));

  const html = await (await call('GET', '/')).text();
  assert.match(html, /id="gallery"/);
  assert.ok(html.includes(`src="/photos/${photo.file}"`));
  assert.ok(html.includes('60th birthday &lt;b&gt;in Sale&lt;/b&gt;'), 'captions are escaped');

  assert.equal((await admin('PATCH', `/admin/api/photos/${photo.id}`, { caption: 'Flower workshop' })).status, 200);
  assert.ok((await (await call('GET', '/')).text()).includes('<figcaption>Flower workshop</figcaption>'), 'caption can be changed');
  assert.equal((await call('PATCH', `/admin/api/photos/${photo.id}`, { caption: 'x' })).status, 401);
  assert.equal((await admin('PATCH', '/admin/api/photos/nope', { caption: 'x' })).status, 404);

  const list = (await (await admin('GET', '/admin/api/bookings')).json()) as { photos: { id: string }[] };
  assert.ok(list.photos.some((p) => p.id === photo.id));

  assert.equal((await admin('DELETE', `/admin/api/photos/${photo.id}`)).status, 200);
  assert.equal((await call('GET', `/photos/${photo.file}`)).status, 404);
  assert.doesNotMatch(await (await call('GET', '/')).text(), /id="gallery"/);
  assert.equal((await admin('DELETE', `/admin/api/photos/${photo.id}`)).status, 404);
});

test('reviews are added in admin, shown (escaped) on the homepage, and can be removed', async () => {
  assert.equal((await call('POST', '/admin/api/reviews', { name: 'X', text: 'Y' })).status, 401);
  assert.equal((await admin('POST', '/admin/api/reviews', { name: '', text: 'Great' })).status, 400);
  assert.equal((await admin('POST', '/admin/api/reviews', { name: 'Sam', text: 'Great', stars: 9 })).status, 400);

  const r = await admin('POST', '/admin/api/reviews', { name: 'Sarah, Sale', text: 'Brilliant service <script>x</script>', stars: '4' });
  assert.equal(r.status, 200);
  const { review } = (await r.json()) as { review: { id: string; stars: number } };
  assert.equal(review.stars, 4);

  const html = await (await call('GET', '/')).text();
  assert.match(html, /id="reviews"/);
  assert.ok(html.includes('Brilliant service &lt;script&gt;x&lt;/script&gt;'));
  assert.ok(html.includes('aria-label="4 out of 5 stars"'));
  assert.ok(html.includes('Sarah, Sale'));

  assert.equal((await admin('DELETE', `/admin/api/reviews/${review.id}`)).status, 200);
  assert.doesNotMatch(await (await call('GET', '/')).text(), /id="reviews"/);
});
