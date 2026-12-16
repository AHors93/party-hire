// All settings come from environment variables (Replit "Secrets", or a .env file locally).
import path from 'path';

const num = (v: string | undefined, d: number): number =>
  v === undefined || v === '' || isNaN(Number(v)) ? d : Number(v);

// TRUST_PROXY: how many proxies sit in front of the app (a number), "true"/"false", or a list of proxy IPs/ranges.
// Decides which visitor IP the rate limiter sees. Check /admin/api/whoami on the live site to pick it.
function trustProxy(v: string | undefined): boolean | number | string {
  if (v === undefined || v.trim() === '') return true; // previous behaviour
  const t = v.trim();
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (/^\d+$/.test(t)) return Number(t);
  return t;
}

// PUBLIC_URL: accept "mysite.up.railway.app" as well as "https://mysite.up.railway.app/"
function publicUrl(v: string | undefined): string {
  const t = (v || '').trim().replace(/\/+$/, '');
  if (!t) return '';
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

const config = {
  port: num(process.env.PORT, 3000),
  businessName: process.env.BUSINESS_NAME || 'Party Table & Chair Hire',
  contactPhone: process.env.CONTACT_PHONE || '',
  // Where you are and who you deliver to, for Google, e.g. SERVICE_AREA="Didsbury & South Manchester"
  serviceArea: (process.env.SERVICE_AREA || '').trim(),
  areasCovered: (process.env.AREAS_COVERED || '').split(',').map((a) => a.trim()).filter(Boolean),
  publicUrl: publicUrl(process.env.PUBLIC_URL),

  // Prices (per item, per day)
  tablePrice: num(process.env.TABLE_PRICE, 7.5),
  chairPrice: num(process.env.CHAIR_PRICE, 1.5),
  // Each day after the first costs this % of a normal day (50 = half price), so a Friday–Monday hire isn't 4× the price
  extraDayPercent: num(process.env.EXTRA_DAY_PERCENT, 50),
  // Big orders: this % off the hire when someone books at least this many tables. 0% turns it off.
  bulkDiscountTables: num(process.env.BULK_DISCOUNT_TABLES, 4),
  bulkDiscountPercent: num(process.env.BULK_DISCOUNT_PERCENT, 10),

  // Stock you own – used to stop double booking
  totalTables: num(process.env.TOTAL_TABLES, 10),
  totalChairs: num(process.env.TOTAL_CHAIRS, 60),
  maxHireDays: num(process.env.MAX_HIRE_DAYS, 14),

  // Delivery estimate
  homePostcode: (process.env.HOME_POSTCODE || '').trim(),
  mpg: num(process.env.MPG, 40),
  fuelPricePerLitre: num(process.env.FUEL_PRICE_PER_LITRE, 1.4),
  deliveryTrips: num(process.env.DELIVERY_TRIPS, 2), // drop-off + collection = 2 return trips
  deliveryBaseFee: num(process.env.DELIVERY_BASE_FEE, 0), // added on top of fuel
  minDeliveryFee: num(process.env.MIN_DELIVERY_FEE, 0),
  freeDeliveryMiles: num(process.env.FREE_DELIVERY_MILES, 0),
  maxDeliveryMiles: num(process.env.MAX_DELIVERY_MILES, 30),

  // Flat fee per booking – covers site running costs, deposit returns, card fees. 0 turns it off.
  bookingFee: num(process.env.BOOKING_FEE, 1.5),

  // Refundable deposit, as a % of the hire cost (not delivery). 0 turns it off.
  depositPercent: num(process.env.DEPOSIT_PERCENT, 10),

  // Payment – bank details are only ever put in YOUR confirmation message, never on the public site
  bankDetails: process.env.BANK_DETAILS || '',
  // Where customers collect from – like bank details, only ever put in YOUR confirmation message
  collectionAddress: (process.env.COLLECTION_ADDRESS || '').trim(),
  // Your Google Business Profile's "Ask for reviews" link, added to the thank-you message when set
  googleReviewUrl: (process.env.GOOGLE_REVIEW_URL || '').trim(),

  // Admin + notifications
  adminPassword: process.env.ADMIN_PASSWORD || '',
  telegramBotToken: (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
  telegramChatId: (process.env.TELEGRAM_CHAT_ID || '').trim(),
  telegramApiUrl: (process.env.TELEGRAM_API_URL || 'https://api.telegram.org').replace(/\/+$/, ''), // tests point this at a fake
  trustProxy: trustProxy(process.env.TRUST_PROXY),

  // Where bookings are saved. On Railway, the attached volume is used automatically.
  // Otherwise data/bookings.json in the project (compiled file lives in dist/lib, so root is two levels up).
  dataFile:
    process.env.DATA_FILE ||
    (process.env.RAILWAY_VOLUME_MOUNT_PATH
      ? path.join(process.env.RAILWAY_VOLUME_MOUNT_PATH, 'bookings.json')
      : path.join(__dirname, '..', '..', 'data', 'bookings.json')),
};

export type Config = typeof config;
export default config;
