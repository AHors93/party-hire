import { eachDay } from './dates';
import type { Config } from './config';
import type { DeliveryEstimate, HireQuote } from '../shared/types';

export const round2 = (n: number): number => Math.round(n * 100) / 100;
const roundUpTo50p = (n: number): number => Math.ceil(n * 2) / 2;
const LITRES_PER_UK_GALLON = 4.546;

type PricingConfig = Pick<Config, 'tablePrice' | 'chairPrice' | 'depositPercent' | 'extraDayPercent' | 'bulkDiscountTables' | 'bulkDiscountPercent'>;
type DeliveryConfig = Pick<
  Config,
  'deliveryTrips' | 'mpg' | 'fuelPricePerLitre' | 'freeDeliveryMiles' | 'minDeliveryFee' | 'deliveryBaseFee' | 'maxDeliveryMiles'
>;

// The first day is full price; each day after costs extraDayPercent of it. Peak dates add their % on top
// of that day's price. Then big orders (bulkDiscountTables+ tables) get bulkDiscountPercent off the lot.
// peakPercent(day): % extra charged on that day (0 for a normal day)
export function hireQuote(
  { tables, chairs, start, end }: { tables: number; chairs: number; start: string; end: string },
  cfg: PricingConfig,
  peakPercent: (day: string) => number = () => 0,
): HireQuote {
  const dayList = eachDay(start, end);
  let tablesCost = 0;
  let chairsCost = 0;
  let peakDays = 0;
  let peakExtra = 0;
  dayList.forEach((d, i) => {
    const dayRate = i === 0 ? 1 : cfg.extraDayPercent / 100;
    const pct = peakPercent(d);
    const m = dayRate * (1 + pct / 100);
    tablesCost += tables * cfg.tablePrice * m;
    chairsCost += chairs * cfg.chairPrice * m;
    if (pct > 0) {
      peakDays++;
      peakExtra += (tables * cfg.tablePrice + chairs * cfg.chairPrice) * dayRate * (pct / 100);
    }
  });
  tablesCost = round2(tablesCost);
  chairsCost = round2(chairsCost);
  const discountPercent = bulkDiscountFor(tables, cfg);
  const discount = round2(((tablesCost + chairsCost) * discountPercent) / 100);
  const hireTotal = round2(tablesCost + chairsCost - discount);
  const deposit = cfg.depositPercent > 0 ? roundUpTo50p((hireTotal * cfg.depositPercent) / 100) : 0;
  return {
    days: dayList.length, peakDays, peakExtra: round2(peakExtra), tablesCost, chairsCost, discountPercent, discount, hireTotal, deposit,
  };
}

// % off for a big order (0 if it isn't one, or the discount is turned off)
export function bulkDiscountFor(tables: number, cfg: Pick<Config, 'bulkDiscountTables' | 'bulkDiscountPercent'>): number {
  return cfg.bulkDiscountPercent > 0 && cfg.bulkDiscountTables > 0 && tables >= cfg.bulkDiscountTables ? cfg.bulkDiscountPercent : 0;
}

// oneWayMiles: home -> customer by road
export function deliveryQuote(oneWayMiles: number, cfg: DeliveryConfig): DeliveryEstimate {
  const totalMiles = oneWayMiles * 2 * cfg.deliveryTrips;
  const fuelCost = (totalMiles / cfg.mpg) * LITRES_PER_UK_GALLON * cfg.fuelPricePerLitre;
  let fee: number;
  if (oneWayMiles <= cfg.freeDeliveryMiles) fee = 0;
  else fee = roundUpTo50p(Math.max(cfg.minDeliveryFee, fuelCost + cfg.deliveryBaseFee));
  return {
    oneWayMiles: round2(oneWayMiles),
    totalMiles: round2(totalMiles),
    fuelCost: round2(fuelCost),
    fee,
    outOfArea: cfg.maxDeliveryMiles > 0 && oneWayMiles > cfg.maxDeliveryMiles,
  };
}
