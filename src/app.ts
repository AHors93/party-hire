// The Express app: routes and logic, without starting a server (so tests can start it themselves).
import path from 'path';
import crypto from 'crypto';
import express, { type Request, type RequestHandler } from 'express';
import cfg from './lib/config';
import Store from './lib/store';
import RangeStore from './lib/ranges';
import ListStore from './lib/list';
import { photoProblem, MAX_PHOTO_BYTES, MAX_PHOTOS } from './lib/photos';
import { bankDetailsProblems } from './lib/bank';
import { renderHome, robotsTxt, sitemapXml } from './lib/seo';
import { canonicalRedirect } from './lib/redirect';
import fs from 'fs';
import { isValidDate, todayUK, addDays, dayCount, eachDay, prettyRange } from './lib/dates';
import { lookupPostcode, drivingMiles, type Place } from './lib/distance';
import { hireQuote, deliveryQuote, round2 } from './lib/pricing';
import { bookingsToCsv } from './lib/export';
import { sendTelegram, recentChats, telegramReady } from './lib/telegram';
import type {
  AdminBookingsResponse,
  AdminPatchBody,
  AvailabilityResponse,
  Booking,
  BlockedDates,
  DayAvailability,
  PeakDates,
  Photo,
  Review,
  BookingStatus,
  CreateBookingResponse,
  DeliveryQuote,
  DeliveryQuoteOk,
  DepositStatus,
  PaymentMethod,
  PublicBooking,
  PublicBookingResponse,
  PublicConfig,
  QuoteResponse,
  Stock,
} from './shared/types';

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const store = new Store(cfg.dataFile);
const blocks = new RangeStore<BlockedDates>(RangeStore.fileFor(cfg.dataFile, 'blocked-dates')); // keep this file name: live data
const peaks = new RangeStore<PeakDates>(RangeStore.fileFor(cfg.dataFile, 'peak-dates'));
// Photos and reviews for the homepage. Photo files live in a folder next to the data file (the Railway volume).
const photos = new ListStore<Photo>(ListStore.fileFor(cfg.dataFile, 'photos'));
const reviews = new ListStore<Review>(ListStore.fileFor(cfg.dataFile, 'reviews'));
const PHOTO_DIR = path.join(path.dirname(cfg.dataFile), 'photos');
fs.mkdirSync(PHOTO_DIR, { recursive: true });
const isBlocked = (day: string): boolean => blocks.on(day).length > 0;
// % extra on a peak date (the highest, if two ranges overlap)
const peakPercent = (day: string): number => Math.max(0, ...peaks.on(day).map((p) => p.percent));
export const app = express();
app.set('trust proxy', cfg.trustProxy);
app.use((req, res, next) => {
  const to = canonicalRedirect(cfg.publicUrl, req.get('host'), req.method, req.originalUrl);
  if (to) return res.redirect(301, to);
  next();
});
app.use(express.json({ limit: '20kb' }));

const STATUSES: readonly BookingStatus[] = ['pending', 'confirmed', 'declined', 'completed', 'cancelled'];
const BLOCKING = new Set<BookingStatus>(['confirmed']); // only confirmed bookings use up stock
const PAYMENT_METHODS: Record<PaymentMethod, string> = { cash: 'Cash', bank_transfer: 'Bank transfer' };
const DEPOSIT_STATUSES: readonly DepositStatus[] = ['due', 'received', 'returned', 'kept'];

const isPaymentMethod = (v: unknown): v is PaymentMethod => typeof v === 'string' && v in PAYMENT_METHODS;
const isStatus = (v: unknown): v is BookingStatus => STATUSES.includes(v as BookingStatus);
const isDepositStatus = (v: unknown): v is DepositStatus => DEPOSIT_STATUSES.includes(v as DepositStatus);
const isPriced = (q: DeliveryQuote | null): q is DeliveryQuoteOk => !!q && q.error === undefined;
const paymentLabel = (m: string): string => PAYMENT_METHODS[m as PaymentMethod] || m;

// ---------- helpers ----------
function usageByDay(from: string, to: string, excludeId?: string): Record<string, Stock> {
  const usage: Record<string, Stock> = {};
  for (const b of store.all()) {
    if (!BLOCKING.has(b.status) || b.id === excludeId) continue;
    if (b.end < from || b.start > to) continue;
    for (const d of eachDay(b.start > from ? b.start : from, b.end < to ? b.end : to)) {
      usage[d] = usage[d] || { tables: 0, chairs: 0 };
      usage[d].tables += b.tables;
      usage[d].chairs += b.chairs;
    }
  }
  return usage;
}

// Stock you have on a day: nothing on days you've blocked out
function capacityOn(day: string): Stock {
  return isBlocked(day) ? { tables: 0, chairs: 0 } : { tables: cfg.totalTables, chairs: cfg.totalChairs };
}

function remainingForRange(start: string, end: string, excludeId?: string): Stock {
  const usage = usageByDay(start, end, excludeId);
  let tables = cfg.totalTables;
  let chairs = cfg.totalChairs;
  for (const d of eachDay(start, end)) {
    const u = usage[d] || { tables: 0, chairs: 0 };
    const cap = capacityOn(d);
    tables = Math.min(tables, cap.tables - u.tables);
    chairs = Math.min(chairs, cap.chairs - u.chairs);
  }
  return { tables: Math.max(0, tables), chairs: Math.max(0, chairs) };
}

interface ValidatedItems {
  errors: string[];
  tables: number;
  chairs: number;
  start: string;
  end: string;
}

function validateItems(body: Record<string, unknown>): ValidatedItems {
  const errors: string[] = [];
  const start = isValidDate(body.start) ? body.start : '';
  const end = isValidDate(body.end) ? body.end : '';
  const tables = Number(body.tables);
  const chairs = Number(body.chairs);
  if (!start || !end) errors.push('Please choose your dates.');
  else {
    if (start < todayUK()) errors.push('Start date is in the past.');
    if (end < start) errors.push('End date is before start date.');
    if (dayCount(start, end) > cfg.maxHireDays) errors.push(`Maximum hire is ${cfg.maxHireDays} days.`);
  }
  if (!Number.isInteger(tables) || tables < 0 || tables > cfg.totalTables) errors.push('Invalid number of tables.');
  if (!Number.isInteger(chairs) || chairs < 0 || chairs > cfg.totalChairs) errors.push('Invalid number of chairs.');
  if (tables + chairs === 0) errors.push('Please add at least one table or chair.');
  return { errors, tables, chairs, start, end };
}

async function buildDeliveryQuote(postcode: unknown): Promise<DeliveryQuote> {
  if (!cfg.homePostcode) return { error: 'Delivery pricing not set up yet – we will quote you directly.' };
  let home: Place | null;
  let dest: Place | null;
  try {
    [home, dest] = await Promise.all([lookupPostcode(cfg.homePostcode), lookupPostcode(postcode)]);
  } catch {
    return { error: "Couldn't check that postcode right now – we'll confirm the delivery cost with you." };
  }
  if (!dest) return { error: "That postcode doesn't look right.", badPostcode: true };
  if (!home) return { error: 'Delivery pricing not set up yet – we will quote you directly.' };
  const route = await drivingMiles(home, dest);
  return { postcode: dest.postcode, area: dest.area, method: route.method, ...deliveryQuote(route.miles, cfg) };
}

const str = (v: unknown, max = 200): string => String(v ?? '').trim().slice(0, max);

function publicView(b: Booking): PublicBooking {
  return {
    id: b.id, ref: b.ref, status: b.status, name: b.name.split(' ')[0],
    start: b.start, end: b.end, dates: prettyRange(b.start, b.end), days: b.days,
    tables: b.tables, chairs: b.chairs, delivery: b.delivery,
    paymentMethod: paymentLabel(b.paymentMethod),
    hireTotal: b.hireTotal, deliveryFee: b.deliveryFee, bookingFee: b.bookingFee || 0, total: b.total,
    deposit: b.deposit || 0, depositStatus: b.depositStatus, amountDue: round2(b.total + (b.deposit || 0)),
    createdAt: b.createdAt,
  };
}

function baseUrl(req: Request): string {
  return cfg.publicUrl || `${req.protocol}://${req.get('host')}`;
}

function bookingUrl(req: Request, b: Booking): string {
  return `${baseUrl(req)}/b/${b.id}`;
}

async function notifyOwner(req: Request, b: Booking): Promise<void> {
  if (!telegramReady()) return;
  const dq = b.deliveryQuote;
  const miles = isPriced(dq) && dq.oneWayMiles ? ` (~${dq.oneWayMiles} mi)` : '';
  const text = [
    `🪑 New booking request ${b.ref}`,
    '',
    `${b.name} · ${b.phone}`,
    `${b.tables} tables, ${b.chairs} chairs`,
    `${prettyRange(b.start, b.end)} (${b.days} day${b.days > 1 ? 's' : ''})`,
    b.delivery ? `Delivery to ${b.postcode}${miles}` : 'Collection',
    `Est. total £${b.total.toFixed(2)}${b.deposit ? ` + £${b.deposit.toFixed(2)} deposit` : ''} · ${PAYMENT_METHODS[b.paymentMethod]}`,
    ...(b.notes ? ['', `Notes: ${b.notes}`] : []),
    '',
    `Confirm or decline: ${baseUrl(req)}/admin`,
  ].join('\n');
  const r = await sendTelegram(text);
  if (r.ok) console.log(`Telegram alert sent for ${b.ref}`);
  else console.warn(`Telegram alert failed for ${b.ref}: ${r.error}`);
}

// Very small in-memory rate limiter for public POSTs
const hits = new Map<string, number[]>();
function rateLimit(max: number, windowMs: number): RequestHandler {
  return (req, res, next) => {
    const key = req.ip + req.path;
    const now = Date.now();
    const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (arr.length >= max) {
      res.status(429).json({ error: 'Too many requests – please try again later.' });
      return;
    }
    arr.push(now);
    hits.set(key, arr);
    next();
  };
}

const adminAuth: RequestHandler = (req, res, next) => {
  if (!cfg.adminPassword) {
    res.status(503).send('Set ADMIN_PASSWORD to use the admin page.');
    return;
  }
  const [type, encoded] = (req.headers.authorization || '').split(' ');
  if (type === 'Basic' && encoded) {
    const pass = Buffer.from(encoded, 'base64').toString().split(':').slice(1).join(':');
    const a = Buffer.from(pass);
    const b = Buffer.from(cfg.adminPassword);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
  }
  res.set('WWW-Authenticate', 'Basic realm="Bookings admin"').status(401).send('Login required');
};

// ---------- public API ----------
app.get('/api/config', (req, res) => {
  const body: PublicConfig = {
    businessName: cfg.businessName,
    contactPhone: cfg.contactPhone,
    tablePrice: cfg.tablePrice,
    chairPrice: cfg.chairPrice,
    totalTables: cfg.totalTables,
    totalChairs: cfg.totalChairs,
    maxHireDays: cfg.maxHireDays,
    deliveryEnabled: Boolean(cfg.homePostcode),
    maxDeliveryMiles: cfg.maxDeliveryMiles,
    depositPercent: cfg.depositPercent,
    bookingFee: cfg.bookingFee,
    extraDayPercent: cfg.extraDayPercent,
    bulkDiscountTables: cfg.bulkDiscountTables,
    bulkDiscountPercent: cfg.bulkDiscountPercent,
    paymentMethods: PAYMENT_METHODS,
    today: todayUK(),
  };
  res.json(body);
});

app.get('/api/availability', (req, res) => {
  const from = isValidDate(req.query.from) ? req.query.from : todayUK();
  let to = isValidDate(req.query.to) ? req.query.to : addDays(from, 41);
  if (dayCount(from, to) > 120) to = addDays(from, 119);
  const usage = usageByDay(from, to);
  const days: AvailabilityResponse['days'] = {};
  for (const d of eachDay(from, to)) {
    const u = usage[d] || { tables: 0, chairs: 0 };
    const cap = capacityOn(d);
    const day: DayAvailability = { tables: Math.max(0, cap.tables - u.tables), chairs: Math.max(0, cap.chairs - u.chairs) };
    const peak = peakPercent(d);
    if (peak) day.peak = peak;
    days[d] = day;
  }
  res.json({ days } satisfies AvailabilityResponse);
});

app.post('/api/quote', rateLimit(60, 60_000), async (req, res) => {
  const body: Record<string, unknown> = req.body || {};
  const v = validateItems(body);
  const out: QuoteResponse = { errors: v.errors };
  if (!v.errors.length) {
    Object.assign(out, hireQuote(v, cfg, peakPercent));
    out.remaining = remainingForRange(v.start, v.end);
  }
  if (body.delivery && body.postcode) out.delivery = await buildDeliveryQuote(body.postcode);
  res.json(out);
});

app.post('/api/bookings', rateLimit(5, 60 * 60_000), async (req, res) => {
  const body: Record<string, unknown> = req.body || {};
  if (body.website) {
    res.json({ ok: true } satisfies CreateBookingResponse); // honeypot – bots fill hidden fields
    return;
  }

  const v = validateItems(body);
  const errors = [...v.errors];
  const name = str(body.name, 80);
  const phone = str(body.phone, 30);
  const email = str(body.email, 120);
  const delivery = Boolean(body.delivery);
  const address = str(body.address, 300);
  const postcode = str(body.postcode, 10);
  const notes = str(body.notes, 1000);
  const paymentMethod = body.paymentMethod;

  if (name.length < 2) errors.push('Please enter your name.');
  if (phone.replace(/\D/g, '').length < 10) errors.push('Please enter a valid phone number.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('That email address looks wrong.');
  if (!isPaymentMethod(paymentMethod)) errors.push('Please choose how you would like to pay.');
  if (delivery && (!postcode || !address)) errors.push('Please enter your delivery address and postcode.');

  if (!errors.length) {
    const left = remainingForRange(v.start, v.end);
    if (eachDay(v.start, v.end).some(isBlocked))
      errors.push("Sorry, we're fully booked on some of those dates. Please choose different dates.");
    else if (v.tables > left.tables || v.chairs > left.chairs)
      errors.push(`Sorry, only ${left.tables} tables and ${left.chairs} chairs are free for those dates.`);
  }
  if (errors.length || !isPaymentMethod(paymentMethod)) {
    res.status(400).json({ errors });
    return;
  }

  const hire = hireQuote(v, cfg, peakPercent);
  let dq: DeliveryQuote | null = null;
  if (delivery) {
    dq = await buildDeliveryQuote(postcode);
    if (dq.badPostcode) {
      res.status(400).json({ errors: ["That postcode doesn't look right."] });
      return;
    }
  }
  const deliveryFee = isPriced(dq) && !dq.outOfArea ? dq.fee : null;

  const now = new Date().toISOString();
  const booking: Booking = {
    id: crypto.randomBytes(9).toString('base64url'),
    ref: 'PH-' + crypto.randomBytes(3).toString('hex').toUpperCase(),
    status: 'pending',
    name, phone, email,
    start: v.start, end: v.end, days: hire.days,
    tables: v.tables, chairs: v.chairs,
    delivery, address, postcode: (isPriced(dq) ? dq.postcode : '') || postcode,
    paymentMethod,
    notes,
    tablesCost: hire.tablesCost, chairsCost: hire.chairsCost, discount: hire.discount, hireTotal: hire.hireTotal,
    deliveryQuote: dq,
    deliveryFee,
    bookingFee: cfg.bookingFee,
    total: round2(hire.hireTotal + (deliveryFee || 0) + cfg.bookingFee),
    deposit: hire.deposit,
    depositStatus: hire.deposit > 0 ? 'due' : null,
    adminNotes: '',
    createdAt: now,
    updatedAt: now,
  };
  store.insert(booking);
  void notifyOwner(req, booking);
  res.json({ ok: true, id: booking.id, ref: booking.ref, statusUrl: bookingUrl(req, booking) } satisfies CreateBookingResponse);
});

app.get('/api/bookings/:id', (req, res) => {
  const b = store.get(req.params.id);
  if (!b) {
    res.status(404).json({ error: 'Booking not found' });
    return;
  }
  res.json({ booking: publicView(b), contactPhone: cfg.contactPhone, businessName: cfg.businessName } satisfies PublicBookingResponse);
});

// ---------- admin ----------
app.get('/admin', adminAuth, (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'admin.html')));
app.use('/admin/api', adminAuth);

// Shows how the server sees your connection, to choose TRUST_PROXY (see README)
app.get('/admin/api/whoami', (req, res) => {
  res.json({
    ip: req.ip,
    ips: req.ips,
    forwardedFor: req.headers['x-forwarded-for'] ?? null,
    socketAddress: req.socket.remoteAddress ?? null,
    trustProxy: cfg.trustProxy,
  });
});

// Telegram setup helpers: find your chat ID, then send yourself a test message
app.get('/admin/api/telegram', async (_req, res) => {
  const { chats, error } = await recentChats();
  res.json({
    botTokenSet: !!cfg.telegramBotToken,
    chatIdSet: cfg.telegramChatId || null,
    chatsThatMessagedTheBot: chats,
    ...(error ? { error } : {}),
    help: !cfg.telegramBotToken
      ? 'Add TELEGRAM_BOT_TOKEN in your settings first.'
      : chats.length === 0 && !cfg.telegramChatId
        ? 'Open your bot in Telegram, press Start (or send it any message), then reload this page.'
        : !cfg.telegramChatId
          ? 'Copy your id from chatsThatMessagedTheBot into TELEGRAM_CHAT_ID.'
          : 'All set. Visit /admin/api/telegram/test to send yourself a test message.',
  });
});

app.get('/admin/api/telegram/test', async (_req, res) => {
  const r = await sendTelegram(`✅ Test from ${cfg.businessName}: booking alerts are working.`);
  res.status(r.ok ? 200 : 502).json(r);
});

app.get('/admin/api/bookings', (req, res) => {
  const list = [...store.all()].sort((a, b) =>
    a.start === b.start ? b.createdAt.localeCompare(a.createdAt) : a.start.localeCompare(b.start),
  );
  const body: AdminBookingsResponse = {
    bookings: list.map((b) => {
      const left = remainingForRange(b.start, b.end, b.id);
      return {
        ...b,
        paymentLabel: paymentLabel(b.paymentMethod),
        dates: prettyRange(b.start, b.end),
        statusUrl: bookingUrl(req, b),
        amountDue: round2(b.total + (b.deposit || 0)),
        wouldOverbook: b.status === 'pending' && (b.tables > left.tables || b.chairs > left.chairs),
        stockLeft: left,
      };
    }),
    businessName: cfg.businessName,
    bankDetails: cfg.bankDetails,
    collectionAddress: cfg.collectionAddress,
    reviewUrl: cfg.googleReviewUrl,
    totals: { tables: cfg.totalTables, chairs: cfg.totalChairs },
    blocks: blocks.all(),
    peaks: peaks.all(),
    photos: photos.all(),
    reviews: reviews.all(),
    warnings: bankDetailsProblems(cfg.bankDetails),
  };
  res.json(body);
});

// Start/end dates from an admin form, or an error message
function dateRange(body: Record<string, unknown>): { start: string; end: string } | { error: string } {
  const start = body.start;
  const end = body.end || body.start;
  if (!isValidDate(start) || !isValidDate(end)) return { error: 'Please choose valid dates.' };
  if (end < start) return { error: 'The end date is before the start date.' };
  if (dayCount(start, end) > 366) return { error: 'You can only set up to a year at a time.' };
  return { start, end };
}

// Blocked dates: days you can't take bookings (e.g. booked up through Facebook)
app.post('/admin/api/blocks', (req, res) => {
  const body: Record<string, unknown> = req.body || {};
  const range = dateRange(body);
  if ('error' in range) {
    res.status(400).json(range);
    return;
  }
  res.json({ block: blocks.add({ ...range, note: str(body.note, 200) }) });
});

// Peak dates: busy days (e.g. Christmas) where hire prices go up. Only affects new requests.
app.post('/admin/api/peaks', (req, res) => {
  const body: Record<string, unknown> = req.body || {};
  const range = dateRange(body);
  if ('error' in range) {
    res.status(400).json(range);
    return;
  }
  const percent = Number(body.percent);
  if (!Number.isInteger(percent) || percent < 1 || percent > 300) {
    res.status(400).json({ error: 'The extra charge should be a whole number between 1 and 300%.' });
    return;
  }
  res.json({ peak: peaks.add({ ...range, percent, note: str(body.note, 200) }) });
});

app.delete('/admin/api/peaks/:id', (req, res) => {
  if (!peaks.remove(req.params.id)) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  res.json({ ok: true });
});

app.delete('/admin/api/blocks/:id', (req, res) => {
  if (!blocks.remove(req.params.id)) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  res.json({ ok: true });
});

// Photos of real setups for the homepage gallery. The admin page sends each one as a shrunk JPEG.
app.post('/admin/api/photos', express.raw({ type: 'image/jpeg', limit: MAX_PHOTO_BYTES + 1 }), (req, res) => {
  const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const problem = photoProblem(buf);
  if (problem) {
    res.status(400).json({ error: problem });
    return;
  }
  if (photos.all().length >= MAX_PHOTOS) {
    res.status(400).json({ error: `You can have up to ${MAX_PHOTOS} photos. Remove one to add another.` });
    return;
  }
  const file = `${crypto.randomBytes(8).toString('hex')}.jpg`;
  fs.writeFileSync(path.join(PHOTO_DIR, file), buf);
  res.json({ photo: photos.add({ file, caption: str(req.query.caption, 120) }) });
});

app.patch('/admin/api/photos/:id', (req, res) => {
  const photo = photos.update(req.params.id, { caption: str((req.body || {}).caption, 120) });
  if (!photo) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  res.json({ photo });
});

app.delete('/admin/api/photos/:id', (req, res) => {
  const p = photos.get(req.params.id);
  if (!p || !photos.remove(p.id)) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  fs.rmSync(path.join(PHOTO_DIR, path.basename(p.file)), { force: true });
  res.json({ ok: true });
});

// Reviews customers have left (e.g. on Google), copied in by the owner
app.post('/admin/api/reviews', (req, res) => {
  const body: Record<string, unknown> = req.body || {};
  const name = str(body.name, 60);
  const text = str(body.text, 600);
  const stars = body.stars === undefined || body.stars === '' ? 5 : Number(body.stars);
  if (!name || !text) {
    res.status(400).json({ error: "Please add the customer's name and what they said." });
    return;
  }
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
    res.status(400).json({ error: 'Stars should be 1 to 5.' });
    return;
  }
  res.json({ review: reviews.add({ name, text, stars }) });
});

app.delete('/admin/api/reviews/:id', (req, res) => {
  if (!reviews.remove(req.params.id)) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  res.json({ ok: true });
});

app.patch('/admin/api/bookings/:id', (req, res) => {
  const b = store.get(req.params.id);
  if (!b) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  const body: AdminPatchBody = req.body || {};
  const patch: Partial<Booking> = {};
  if (body.status !== undefined) {
    if (!isStatus(body.status)) {
      res.status(400).json({ error: 'Bad status' });
      return;
    }
    if (body.status === 'confirmed' && b.status !== 'confirmed' && !body.force) {
      const left = remainingForRange(b.start, b.end, b.id);
      if (b.tables > left.tables || b.chairs > left.chairs) {
        res.status(409).json({ error: `Only ${left.tables} tables / ${left.chairs} chairs free on those dates.`, canForce: true });
        return;
      }
    }
    patch.status = body.status;
  }
  if (body.deliveryFee !== undefined) {
    const fee = body.deliveryFee === null || body.deliveryFee === '' ? null : Number(body.deliveryFee);
    if (fee !== null && (isNaN(fee) || fee < 0)) {
      res.status(400).json({ error: 'Bad delivery fee' });
      return;
    }
    patch.deliveryFee = fee === null ? null : round2(fee);
    patch.total = round2(b.hireTotal + (patch.deliveryFee || 0) + (b.bookingFee || 0));
  }
  if (body.adminNotes !== undefined) patch.adminNotes = str(body.adminNotes, 2000);
  if (body.paid !== undefined) patch.paid = Boolean(body.paid);
  if (body.depositStatus !== undefined) {
    if (!isDepositStatus(body.depositStatus)) {
      res.status(400).json({ error: 'Bad deposit status' });
      return;
    }
    patch.depositStatus = body.depositStatus;
    if (body.depositStatus === 'returned') patch.depositReturnedAt = new Date().toISOString();
  }
  res.json({ booking: store.update(b.id, patch) });
});

// Downloads: a spreadsheet of every booking, and a full JSON backup
app.get('/admin/api/export.csv', (req, res) => {
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.attachment(`bookings-${todayUK()}.csv`);
  res.send(bookingsToCsv(store.all()));
});

app.get('/admin/api/export.json', (req, res) => {
  res.attachment(`bookings-backup-${todayUK()}.json`);
  res.json(store.all());
});

// Permanently removes a booking (e.g. a test one). Frees any stock it was holding.
app.delete('/admin/api/bookings/:id', (req, res) => {
  if (!store.remove(req.params.id)) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  res.json({ ok: true });
});

// ---------- pages ----------
app.get('/b/:id', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'status.html')));
// The homepage gets your business name and area filled in on the server, so Google sees them
const HOME_TEMPLATE = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
app.get(['/', '/index.html'], (req, res) => {
  res.type('html').send(renderHome(HOME_TEMPLATE, cfg, baseUrl(req), { photos: photos.all(), reviews: reviews.all() }));
});
app.get('/robots.txt', (req, res) => res.type('text/plain').send(robotsTxt(baseUrl(req))));
app.get('/sitemap.xml', (req, res) => res.type('application/xml').send(sitemapXml(baseUrl(req))));

app.use('/photos', express.static(PHOTO_DIR, { index: false, maxAge: '30d', immutable: true }));
app.use(express.static(PUBLIC_DIR, { index: false, extensions: ['html'] }));
app.use((req, res) => {
  res.status(404).send('Not found');
});
