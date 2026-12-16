// End-to-end: a real browser goes through the site the way a customer and the owner would.
import { test, expect, type Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

const ADMIN = { username: 'owner', password: 'e2e-password' };

// Shared between the steps below
let bookedDay = '';
let ref = '';
let statusPath = '';

async function pickFirstFreeDay(page: Page): Promise<string> {
  const day = page.locator('#cal button.day:not([disabled])').first();
  await expect(day).toBeVisible();
  const d = (await day.getAttribute('data-d'))!;
  await day.click();
  await expect(page.locator('#chosen')).toContainText('1 day');
  return d;
}

test('homepage shows the business, prices from settings and the booking form', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/Test Party Hire/);
  await expect(page.locator('.topbar [data-biz]')).toHaveText('Test Party Hire');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Tables & chairs for your party');
  // TABLE_PRICE=8 in the test settings, so the page must show £8.00, not the £7.50 default
  await expect(page.locator('[data-price=table]').first()).toHaveText('£8.00');
  await expect(page.locator('#footer')).toContainText('07000 000000');

  await page.getByRole('link', { name: 'Check availability' }).click();
  await expect(page.locator('#book')).toBeInViewport();
});

test('submitting an empty form shows what is missing', async ({ page }) => {
  await page.goto('/#book');
  await page.getByRole('button', { name: 'Send booking request' }).click();
  const errors = page.locator('#errors');
  await expect(errors).toContainText('Please choose your dates.');
  await expect(errors).toContainText('Please add at least one table or chair.');
  await expect(errors).toContainText('Please choose cash or bank transfer.');
  await expect(errors).toContainText('Please enter your name.');
});

test('customer books 2 tables and 10 chairs for collection', async ({ page }) => {
  await page.goto('/#book');
  bookedDay = await pickFirstFreeDay(page);

  await page.getByRole('button', { name: 'More tables' }).click();
  await page.getByRole('button', { name: 'More tables' }).click();
  await page.locator('#chairs').fill('10');
  await page.getByText("I'll collect").click();

  // 2 x £8 + 10 x £1.50 = £31, + £1.50 booking fee = £32.50; deposit 10% of £31 = £3.10 -> £3.50
  const quote = page.locator('#summary');
  await expect(quote).toContainText('2 tables × 1 day');
  await expect(quote).toContainText('10 chairs × 1 day');
  await expect(quote.locator('tr.total')).toContainText('£32.50');
  await expect(quote).toContainText('£3.50');
  await expect(quote).toContainText('£36.00');

  await page.getByLabel('Name').fill('Playwright Tester');
  await page.getByLabel('Phone (WhatsApp if possible)').fill('07123 456789');
  await page.getByText('Cash', { exact: true }).click();
  await page.getByRole('button', { name: 'Send booking request' }).click();

  await expect(page.locator('#success-view')).toBeVisible();
  await expect(page.locator('#success-view')).toBeInViewport(); // scrolled to the confirmation, not the top of the page
  await expect(page.locator('#form-view')).toBeHidden();
  ref = (await page.locator('#s-ref').textContent())!;
  expect(ref).toMatch(/^PH-[0-9A-F]{6}$/);
  statusPath = (await page.locator('#s-link').getAttribute('href'))!;

  await page.locator('#s-link').click();
  await expect(page.locator('#out')).toContainText('Hi Playwright');
  await expect(page.locator('#out .badge')).toHaveText('pending');
  await expect(page.locator('#out')).toContainText(ref);
  await expect(page.locator('#out tr.total')).toContainText('£32.50');
});

test('a pending request does not block the calendar yet', async ({ page }) => {
  await page.goto('/#book');
  await expect(page.locator(`#cal button[data-d="${bookedDay}"]`)).toHaveAttribute('title', '10 tables, 60 chairs free');
});

test('admin page asks for a password', async ({ browser }) => {
  const ctx = await browser.newContext({ httpCredentials: { username: 'owner', password: 'wrong' } });
  const res = await (await ctx.newPage()).goto('/admin');
  expect(res?.status()).toBe(401);
  await ctx.close();
});

test('owner confirms the booking, and WhatsApp opens with the confirmation message', async ({ browser }) => {
  const ctx = await browser.newContext({ httpCredentials: ADMIN });
  // Catch the WhatsApp link instead of really going to wa.me
  await ctx.route('https://wa.me/**', (route) => route.fulfill({ body: 'whatsapp stub', contentType: 'text/plain' }));
  const page = await ctx.newPage();
  await page.goto('/admin');

  const card = page.locator('.bk', { hasText: ref });
  await expect(card).toBeVisible();
  await expect(card.locator('.badge')).toHaveText('pending');

  const popupPromise = page.waitForEvent('popup');
  await card.getByRole('button', { name: 'Confirm & message' }).click();
  const popup = await popupPromise;
  await popup.waitForURL(/wa\.me/);
  const url = new URL(popup.url());
  expect(url.pathname).toBe('/447123456789'); // UK number converted for WhatsApp
  const message = url.searchParams.get('text')!;
  expect(message).toContain(`Your booking ${ref} is confirmed`);
  expect(message).toContain('Payment in cash on collection');
  expect(message).toContain('Collect from: 1 Test Street, Didsbury');
  expect(message).toMatch(/Pick up: \w{3} \d{1,2} \w{3} · Bring back: \w{3} \d{1,2} \w{3}/);
  expect(message).toContain("returned once everything's back");
  expect(message).toContain('Total to pay: £36.00');

  await page.getByRole('button', { name: /Upcoming/ }).click();
  await expect(page.locator('.bk', { hasText: ref }).locator('.badge')).toHaveText('confirmed');
  await ctx.close();
});

test('customer status page now says confirmed', async ({ page }) => {
  await page.goto(statusPath);
  await expect(page.locator('#out .badge')).toHaveText('confirmed');
  await expect(page.locator('#out')).toContainText("You're booked in!");
});

test('confirmed booking reduces stock on the calendar', async ({ page }) => {
  await page.goto('/#book');
  await expect(page.locator(`#cal button[data-d="${bookedDay}"]`)).toHaveAttribute('title', '8 tables, 50 chairs free');

  // and the customer can't add more tables than are left on that day
  await page.locator(`#cal button[data-d="${bookedDay}"]`).click();
  await page.locator('#tables').fill('9');
  await expect(page.locator('#tables')).toHaveValue('8');
  await expect(page.locator('#t-left')).toHaveText('8 available');
});

test('owner downloads the bookings spreadsheet', async ({ browser }) => {
  const ctx = await browser.newContext({ httpCredentials: ADMIN, acceptDownloads: true });
  const page = await ctx.newPage();
  await page.goto('/admin');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('link', { name: '⬇ Download bookings' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^bookings-\d{4}-\d{2}-\d{2}\.csv$/);
  const fs = await import('node:fs');
  const text = fs.readFileSync((await download.path())!, 'utf8');
  expect(text).toContain('Reference,Status');
  expect(text).toContain(ref);
  expect(text).toContain('Playwright Tester');
  await ctx.close();
});

test('owner deletes the test booking, freeing the stock', async ({ browser }) => {
  const ctx = await browser.newContext({ httpCredentials: ADMIN });
  const page = await ctx.newPage();
  await page.goto('/admin');
  await page.getByRole('button', { name: /^All/ }).click();
  const card = page.locator('.bk', { hasText: ref });
  page.once('dialog', (d) => {
    expect(d.message()).toContain(`Permanently delete ${ref}`);
    expect(d.message()).toContain('will be freed up');
    void d.accept();
  });
  await card.getByRole('button', { name: 'Delete' }).click();
  await expect(card).toHaveCount(0);
  await ctx.close();

  const customer = await browser.newPage();
  await customer.goto('/#book');
  await expect(customer.locator(`#cal button[data-d="${bookedDay}"]`)).toHaveAttribute('title', '10 tables, 60 chairs free');
  const res = await customer.goto(statusPath);
  await expect(customer.locator('#out')).toContainText("couldn't find that booking");
  expect(res?.status()).toBe(200);
  await customer.close();
});

test('cancelling the delete dialog keeps the booking', async ({ browser, page }) => {
  // make a fresh booking through the API, then refuse the confirm dialog
  const day = await (async () => { await page.goto('/#book'); return pickFirstFreeDay(page); })();
  const r = await page.request.post('/api/bookings', { data: {
    start: day, end: day, tables: 1, chairs: 0, name: 'Keep Me', phone: '07123 456789', paymentMethod: 'cash', delivery: false,
  } });
  const { ref: keepRef } = await r.json();
  const ctx = await browser.newContext({ httpCredentials: ADMIN });
  const admin = await ctx.newPage();
  await admin.goto('/admin');
  const card = admin.locator('.bk', { hasText: keepRef });
  admin.once('dialog', (d) => void d.dismiss());
  await card.getByRole('button', { name: 'Delete' }).click();
  await admin.reload();
  await expect(admin.locator('.bk', { hasText: keepRef })).toBeVisible();
  await ctx.close();
});

test('owner blocks out dates taken elsewhere, and customers see them as fully booked', async ({ browser, page }) => {
  await page.goto('/#book');
  const day = page.locator('#cal button.day:not([disabled])').first();
  const d = (await day.getAttribute('data-d'))!;

  const ctx = await browser.newContext({ httpCredentials: ADMIN });
  const admin = await ctx.newPage();
  await admin.goto('/admin');
  await admin.getByText('Blocked dates (0)').click();
  const box = admin.locator('#blocks-card');
  await box.getByLabel('From').fill(d);
  await box.getByLabel('To').fill(d);
  await box.getByLabel('Note').fill('Facebook booking');
  await box.getByRole('button', { name: 'Block dates' }).click();
  await expect(admin.getByText('Blocked dates (1)')).toBeVisible();
  await expect(box.locator('.block-row')).toContainText('Facebook booking');

  await page.reload();
  const blocked = page.locator(`#cal button[data-d="${d}"]`);
  await expect(blocked).toBeDisabled();
  await expect(blocked).toHaveAttribute('title', 'Fully booked');

  admin.once('dialog', (dlg) => void dlg.accept());
  await admin.getByRole('button', { name: 'Unblock' }).click();
  await expect(admin.getByText('Blocked dates (0)')).toBeVisible();
  await page.reload();
  await expect(page.locator(`#cal button[data-d="${d}"]`)).toBeEnabled();
  await ctx.close();
});

test('owner adds peak pricing, and customers see the higher price on those days', async ({ browser, page }) => {
  await page.goto('/#book');
  const d = (await page.locator('#cal button.day:not([disabled])').first().getAttribute('data-d'))!;

  const ctx = await browser.newContext({ httpCredentials: ADMIN });
  const admin = await ctx.newPage();
  await admin.goto('/admin');
  await admin.getByText('Peak dates (0)').click();
  const box = admin.locator('#peaks-card');
  await box.getByLabel('From').fill(d);
  await box.getByLabel('To').fill(d);
  await box.getByLabel('Extra').fill('50');
  await box.getByLabel('Peak note').fill("New Year's Eve");
  await box.getByRole('button', { name: 'Add peak dates' }).click();
  await expect(admin.getByText('Peak dates (1)')).toBeVisible();
  await expect(box.locator('.block-row')).toContainText("+50% · New Year's Eve");

  // TABLE_PRICE is £8 in the tests: 2 tables on a +50% day = £24, plus £1.50 booking fee
  await page.reload();
  const day = page.locator(`#cal button[data-d="${d}"]`);
  await expect(day).toHaveClass(/\bpeak\b/);
  await expect(day).toHaveAttribute('title', /peak date \(\+50%\)/);
  await expect(page.locator('#peak-legend')).toBeVisible();
  await day.click();
  await page.getByRole('button', { name: 'More tables' }).click();
  await page.getByRole('button', { name: 'More tables' }).click();
  const quote = page.locator('#summary');
  await expect(quote).toContainText('2 tables × 1 day');
  await expect(quote).toContainText('£24.00');
  await expect(quote).toContainText('Includes peak-date pricing (+50%) on this day');
  await expect(quote.locator('tr.total')).toContainText('£25.50');

  // the server charges exactly what the page showed
  const r = await page.request.post('/api/quote', { data: { start: d, end: d, tables: 2, chairs: 0 } });
  expect((await r.json()).hireTotal).toBe(24);

  admin.once('dialog', (dlg) => void dlg.accept());
  await box.getByRole('button', { name: 'Remove' }).click();
  await expect(admin.getByText('Peak dates (0)')).toBeVisible();
  await page.reload();
  await expect(page.locator(`#cal button[data-d="${d}"]`)).not.toHaveClass(/\bpeak\b/);
  await ctx.close();
});

test('delivery estimate appears in the quote', async ({ page }) => {
  // The real estimate calls postcode/route services; here we fake that answer to test the page itself
  await page.route('**/api/quote', (route) =>
    route.fulfill({
      json: {
        errors: [],
        delivery: { postcode: 'M20 2RN', area: 'Manchester', method: 'road', oneWayMiles: 6.2, totalMiles: 24.8, fuelCost: 3.94, fee: 4, outOfArea: false },
      },
    }),
  );
  await page.goto('/#book');
  await pickFirstFreeDay(page);
  await page.getByRole('button', { name: 'More tables' }).click();
  await page.getByLabel('Postcode').fill('M20 2RN');
  await expect(page.locator('#delivery-note')).toContainText('about 6.2 miles away');
  await expect(page.locator('#summary')).toContainText('Delivery & collection (estimate)');
  await expect(page.locator('#summary')).toContainText('£4.00');
});

test('works on a phone screen without sideways scrolling', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 800 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Book now' }).first()).toBeVisible();
  await expect(page.locator('.nav-links')).toBeHidden();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  // "Book now" in the top bar takes you to the booking form, with the heading not hidden under the bar
  await page.locator('.topbar').getByRole('link', { name: 'Book now' }).click();
  await expect(page.getByRole('heading', { name: 'Book your hire' })).toBeInViewport();
  await expect(page.locator('#cal')).toBeInViewport({ ratio: 0.3 });
  await ctx.close();
});

test('on a phone, sending a request shows the confirmation on screen', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 700 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto('/#book');
  await pickFirstFreeDay(page);
  await page.getByRole('button', { name: 'More chairs' }).click();
  await page.getByText("I'll collect").click();
  await page.getByLabel('Name').fill('Phone Tester');
  await page.getByLabel('Phone (WhatsApp if possible)').fill('07123 456789');
  await page.getByText('Cash', { exact: true }).click();
  await page.getByRole('button', { name: 'Send booking request' }).click();
  await expect(page.getByRole('heading', { name: 'Request sent!' })).toBeInViewport();
  await expect(page.locator('#s-ref')).toBeInViewport();
  await ctx.close();
});

test('after a hire, the owner thanks the customer and asks for photos and a review', async ({ browser, page }) => {
  await page.goto('/#book');
  const day = await pickFirstFreeDay(page);
  const r = await page.request.post('/api/bookings', { data: {
    start: day, end: day, tables: 1, chairs: 6, name: 'Photo Fan', phone: '07123 456789', paymentMethod: 'cash', delivery: false,
  } });
  const { ref: photoRef } = await r.json();
  const ctx = await browser.newContext({ httpCredentials: ADMIN });
  await ctx.route('https://wa.me/**', (route) => route.fulfill({ body: 'whatsapp stub', contentType: 'text/plain' }));
  const admin = await ctx.newPage();
  await admin.goto('/admin');
  const card = admin.locator('.bk', { hasText: photoRef });
  const confirmPopup = admin.waitForEvent('popup');
  await card.getByRole('button', { name: 'Confirm & message' }).click();
  await (await confirmPopup).close();
  await admin.getByRole('button', { name: /Upcoming/ }).click();
  await card.getByRole('button', { name: /Collected back/ }).click();
  // it jumps straight to the Completed tab, highlighting the booking
  await expect(admin.locator('#tabs button.on')).toContainText('Completed');
  await expect(card).toHaveClass(/just-done/);
  await expect(card.locator('.badge')).toHaveText('completed');

  const href = (await card.getByRole('link', { name: 'Say thanks & ask for photos + review' }).getAttribute('href'))!;
  const message = new URL(href).searchParams.get('text')!;
  expect(message).toContain('Hi Photo, thanks for hiring with Test Party Hire');
  expect(message).toContain("we'd love to see them");
  expect(message).toContain('happy for us to share them');
  expect(message).toContain('https://g.page/r/test-review/review');
  await ctx.close();
});

test('choosing a party package fills in the booking form', async ({ page }) => {
  await page.goto('/');
  const garden = page.locator('.pkg', { hasText: 'Garden party' });
  await expect(garden.locator('[data-pkg-price]')).toHaveText('£34.00'); // 2 × £8 + 12 × £1.50 from test settings
  await garden.getByRole('button', { name: 'Choose this' }).click();
  await expect(page.locator('#tables')).toHaveValue('2');
  await expect(page.locator('#chairs')).toHaveValue('12');
  await expect(page.locator('#book .section-title')).toBeInViewport();
});

test('owner adds a photo and a review in admin, and they show on the homepage', async ({ browser, page }) => {
  const ctx = await browser.newContext({ httpCredentials: ADMIN });
  const admin = await ctx.newPage();
  await admin.goto('/admin');

  // a real (tiny) PNG: the admin page converts it to a clean JPEG before uploading
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const photos = admin.locator('#photos-card');
  await photos.locator('summary').click();
  await photos.locator('input[type=file]').setInputFiles({ name: 'party.png', mimeType: 'image/png', buffer: png });
  await photos.getByLabel('Caption').fill('Garden party in Chorlton');
  await photos.getByRole('button', { name: 'Upload' }).click();
  await expect(photos.locator('#photos-list img')).toHaveCount(1);
  await expect(photos.locator('summary')).toHaveText('Photos on your homepage (1)');

  const reviews = admin.locator('#reviews-card');
  await reviews.locator('summary').click();
  await reviews.getByLabel('Customer name').fill('Priya, Didsbury');
  await reviews.getByLabel('Review').fill('Tables were spotless and drop-off was bang on time!');
  await reviews.getByRole('button', { name: 'Add review' }).click();
  await expect(reviews.locator('#reviews-list')).toContainText('Priya, Didsbury');
  await ctx.close();

  await page.goto('/');
  await expect(page.locator('#gallery img')).toHaveAttribute('alt', 'Garden party in Chorlton');
  const loaded = await page.locator('#gallery img').evaluate((img: HTMLImageElement) => img.decode().then(() => img.naturalWidth));
  expect(loaded).toBe(1);
  await expect(page.locator('#reviews')).toContainText('Tables were spotless');
  await expect(page.locator('#reviews')).toContainText('Priya, Didsbury');
});

test('big orders show the discount, and day 2 is half price, matching the server', async ({ page }) => {
  await page.goto('/');
  const big = page.locator('.pkg', { hasText: 'Big birthday' });
  // test prices: 4 × £8 + 24 × £1.50 = £68, 10% off = £61.20
  await expect(big.locator('[data-pkg-price]')).toHaveText('£61.20');
  await expect(big.locator('[data-pkg-save]')).toHaveText('Save £6.80 (10% off 4+ tables)');
  await expect(page.locator('.pkg', { hasText: 'Garden party' }).locator('[data-pkg-save]')).toBeHidden();
  await expect(page.locator('.deals')).toContainText('Friday to Monday costs 2½ days');
  await big.getByRole('button', { name: 'Choose this' }).click();

  const day1 = await pickFirstFreeDay(page);
  const summary = page.locator('#summary');
  await expect(summary).toContainText('Big order: 10% off');
  await expect(summary).toContainText('−£6.80');
  await expect(summary.locator('tr.total')).toContainText('£62.70'); // £61.20 + £1.50 booking fee

  // add the next day: £68 × 1.5 = £102, 10% off = £91.80
  const next = new Date(day1 + 'T00:00:00Z');
  next.setUTCDate(next.getUTCDate() + 1);
  const day2 = next.toISOString().slice(0, 10);
  if (!(await page.locator(`#cal button[data-d="${day2}"]`).isVisible())) await page.locator('#next').click();
  await page.locator(`#cal button[data-d="${day2}"]`).click();
  await expect(summary).toContainText('Day 2 onwards at half price');
  await expect(summary.locator('tr.total')).toContainText('£93.30');
  const server = await (await page.request.post('/api/quote', { data: { start: day1, end: day2, tables: 4, chairs: 24 } })).json();
  expect(server.hireTotal).toBe(91.8);
});
