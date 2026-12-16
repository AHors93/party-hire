import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hireQuote, deliveryQuote, round2 } from '../../src/lib/pricing';

// Flat per-day pricing (no extra-day or big-order discounts), so the older tests below stay simple
const prices = { tablePrice: 7.5, chairPrice: 1.5, depositPercent: 10, extraDayPercent: 100, bulkDiscountTables: 4, bulkDiscountPercent: 0 };
// The live defaults: day 2 onwards half price, 10% off 4+ tables
const live = { ...prices, extraDayPercent: 50, bulkDiscountPercent: 10 };
const delivery = {
  deliveryTrips: 2, mpg: 40, fuelPricePerLitre: 1.4, freeDeliveryMiles: 0,
  minDeliveryFee: 0, deliveryBaseFee: 0, maxDeliveryMiles: 30,
};

test('hire is priced per item, per day', () => {
  const q = hireQuote({ tables: 2, chairs: 10, start: '2026-12-05', end: '2026-12-06' }, prices);
  assert.deepEqual(q, { days: 2, peakDays: 0, peakExtra: 0, tablesCost: 30, chairsCost: 30, discountPercent: 0, discount: 0, hireTotal: 60, deposit: 6 });
});

test('a one-day hire counts as 1 day', () => {
  const q = hireQuote({ tables: 1, chairs: 0, start: '2026-12-05', end: '2026-12-05' }, prices);
  assert.equal(q.days, 1);
  assert.equal(q.hireTotal, 7.5);
});

test('deposit rounds UP to the nearest 50p', () => {
  // 10% of £7.50 is 75p, which rounds up to £1
  const q = hireQuote({ tables: 1, chairs: 0, start: '2026-12-05', end: '2026-12-05' }, prices);
  assert.equal(q.deposit, 1);
});

test('no deposit when the deposit percent is 0', () => {
  const q = hireQuote({ tables: 5, chairs: 20, start: '2026-12-05', end: '2026-12-05' }, { ...prices, depositPercent: 0 });
  assert.equal(q.deposit, 0);
});

test('delivery fee is fuel for two return trips, rounded up to 50p', () => {
  // 6 miles each way x 2 x 2 trips = 24 miles; 24/40 gal x 4.546 L x £1.40 = £3.82 -> £4.00
  const q = deliveryQuote(6, delivery);
  assert.equal(q.totalMiles, 24);
  assert.equal(q.fuelCost, 3.82);
  assert.equal(q.fee, 4);
  assert.equal(q.outOfArea, false);
});

test('delivery is free inside the free-delivery radius', () => {
  assert.equal(deliveryQuote(2, { ...delivery, freeDeliveryMiles: 3 }).fee, 0);
});

test('minimum delivery fee and base fee apply', () => {
  assert.equal(deliveryQuote(1, { ...delivery, minDeliveryFee: 5 }).fee, 5);
  assert.equal(deliveryQuote(6, { ...delivery, deliveryBaseFee: 5 }).fee, 9); // £3.82 + £5 -> £9.00
});

test('beyond the max delivery distance is flagged out of area (0 = no limit)', () => {
  assert.equal(deliveryQuote(31, delivery).outOfArea, true);
  assert.equal(deliveryQuote(31, { ...delivery, maxDeliveryMiles: 0 }).outOfArea, false);
});

test('round2 rounds to pennies', () => {
  assert.equal(round2(3.81864), 3.82);
  assert.equal(round2(10), 10);
});

test('peak dates add their percentage to that day only', () => {
  // 2-day hire, the second day is +50%: tables 2 × £7.50 × 2.5 day-units = £37.50, chairs 10 × £1.50 × 2.5 = £37.50
  const peak = (d: string) => (d === '2026-12-24' ? 50 : 0);
  const q = hireQuote({ tables: 2, chairs: 10, start: '2026-12-23', end: '2026-12-24' }, prices, peak);
  assert.equal(q.days, 2);
  assert.equal(q.peakDays, 1);
  assert.equal(q.tablesCost, 37.5);
  assert.equal(q.chairsCost, 37.5);
  assert.equal(q.hireTotal, 75);
  assert.equal(q.peakExtra, 15); // (2 × 7.50 + 10 × 1.50) × 50%
  assert.equal(q.deposit, 7.5); // 10% of the peak-priced hire
});

test('no peak dates means normal prices', () => {
  const q = hireQuote({ tables: 1, chairs: 0, start: '2026-12-05', end: '2026-12-05' }, prices);
  assert.equal(q.peakDays, 0);
  assert.equal(q.peakExtra, 0);
  assert.equal(q.hireTotal, 7.5);
});

test('day 2 onwards is half price, so a Friday-to-Monday hire costs 2.5 days, not 4', () => {
  // Fri, Sat, Sun, Mon: 1 + 0.5 + 0.5 + 0.5 = 2.5 days. 2 tables + 12 chairs = £33/day -> £82.50
  const q = hireQuote({ tables: 2, chairs: 12, start: '2027-01-08', end: '2027-01-11' }, live);
  assert.equal(q.days, 4);
  assert.equal(q.tablesCost, 37.5);
  assert.equal(q.chairsCost, 45);
  assert.equal(q.hireTotal, 82.5);
  // a single day is still full price
  assert.equal(hireQuote({ tables: 2, chairs: 12, start: '2027-01-08', end: '2027-01-08' }, live).hireTotal, 33);
});

test('4 or more tables get 10% off the hire, fewer do not', () => {
  const four = hireQuote({ tables: 4, chairs: 24, start: '2027-01-08', end: '2027-01-08' }, live);
  assert.equal(four.discountPercent, 10);
  assert.equal(four.discount, 6.6); // 10% of £66
  assert.equal(four.hireTotal, 59.4);
  assert.equal(four.deposit, 6); // 10% of £59.40 = £5.94 -> £6
  const three = hireQuote({ tables: 3, chairs: 30, start: '2027-01-08', end: '2027-01-08' }, live);
  assert.equal(three.discount, 0);
  assert.equal(three.hireTotal, 67.5);
});

test('a big order over a long weekend with a peak day gets everything applied', () => {
  // 5 tables + 30 chairs = £82.50/day. Fri full, Sat +20% at half price, Sun half price:
  // 82.5 × (1 + 0.5 × 1.2 + 0.5) = £173.25, then 10% off (£17.33) = £155.92
  const peak = (d: string) => (d === '2027-01-09' ? 20 : 0);
  const q = hireQuote({ tables: 5, chairs: 30, start: '2027-01-08', end: '2027-01-10' }, live, peak);
  assert.equal(q.tablesCost + q.chairsCost, 173.25);
  assert.equal(q.peakExtra, 8.25); // 82.50 × 0.5 × 20%
  assert.equal(q.discount, 17.33);
  assert.equal(q.hireTotal, 155.92);
});

test('the big-order discount can be turned off', () => {
  const q = hireQuote({ tables: 8, chairs: 0, start: '2027-01-08', end: '2027-01-08' }, { ...live, bulkDiscountPercent: 0 });
  assert.equal(q.discount, 0);
  assert.equal(q.hireTotal, 60);
});
