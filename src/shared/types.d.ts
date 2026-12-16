// Shapes shared by the server and the browser code. Types only – nothing here exists at runtime.

export type BookingStatus = 'pending' | 'confirmed' | 'declined' | 'completed' | 'cancelled';
export type DepositStatus = 'due' | 'received' | 'returned' | 'kept';
export type PaymentMethod = 'cash' | 'bank_transfer';
export type RouteMethod = 'road' | 'estimate';

export interface Stock {
  tables: number;
  chairs: number;
}

export interface DeliveryEstimate {
  oneWayMiles: number;
  totalMiles: number;
  fuelCost: number;
  fee: number;
  outOfArea: boolean;
}

export interface DeliveryQuoteOk extends DeliveryEstimate {
  postcode: string;
  area: string;
  method: RouteMethod;
  error?: undefined;
  badPostcode?: undefined;
}

export interface DeliveryQuoteError {
  error: string;
  badPostcode?: boolean;
}

export type DeliveryQuote = DeliveryQuoteOk | DeliveryQuoteError;

export interface Booking {
  id: string;
  ref: string;
  status: BookingStatus;
  name: string;
  phone: string;
  email: string;
  start: string;
  end: string;
  days: number;
  tables: number;
  chairs: number;
  delivery: boolean;
  address: string;
  postcode: string;
  paymentMethod: PaymentMethod;
  notes: string;
  tablesCost: number;
  chairsCost: number;
  discount?: number; // £ big-order discount already taken off hireTotal (older bookings don't have it)
  hireTotal: number;
  deliveryQuote: DeliveryQuote | null;
  deliveryFee: number | null;
  bookingFee: number;
  total: number;
  deposit: number;
  depositStatus: DepositStatus | null;
  depositReturnedAt?: string;
  paid?: boolean;
  adminNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface PublicConfig {
  businessName: string;
  contactPhone: string;
  tablePrice: number;
  chairPrice: number;
  totalTables: number;
  totalChairs: number;
  maxHireDays: number;
  deliveryEnabled: boolean;
  maxDeliveryMiles: number;
  depositPercent: number;
  bookingFee: number;
  extraDayPercent: number;
  bulkDiscountTables: number;
  bulkDiscountPercent: number;
  paymentMethods: Record<PaymentMethod, string>;
  today: string;
}

export interface DayAvailability extends Stock {
  peak?: number; // % extra on this day's hire price, if it's a peak date
}

export interface AvailabilityResponse {
  days: Record<string, DayAvailability>;
}

export interface HireQuote {
  days: number;
  peakDays: number; // how many of the days are peak dates
  peakExtra: number; // £ added by peak pricing (already included in the costs)
  tablesCost: number;
  chairsCost: number;
  discountPercent: number; // big-order discount, 0 if none
  discount: number; // £ taken off tablesCost + chairsCost
  hireTotal: number; // after the discount
  deposit: number;
}

export interface QuoteResponse extends Partial<HireQuote> {
  errors: string[];
  remaining?: Stock;
  delivery?: DeliveryQuote;
}

export interface CreateBookingResponse {
  ok: true;
  id?: string;
  ref?: string;
  statusUrl?: string;
}

export interface PublicBooking {
  id: string;
  ref: string;
  status: BookingStatus;
  name: string;
  start: string;
  end: string;
  dates: string;
  days: number;
  tables: number;
  chairs: number;
  delivery: boolean;
  paymentMethod: string;
  hireTotal: number;
  deliveryFee: number | null;
  bookingFee: number;
  total: number;
  deposit: number;
  depositStatus: DepositStatus | null;
  amountDue: number;
  createdAt: string;
}

export interface PublicBookingResponse {
  booking: PublicBooking;
  contactPhone: string;
  businessName: string;
}

export interface AdminBooking extends Booking {
  paymentLabel: string;
  dates: string;
  statusUrl: string;
  amountDue: number;
  wouldOverbook: boolean;
  stockLeft: Stock;
}

export interface BlockedDates {
  id: string;
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD, inclusive
  note: string;
  createdAt: string;
}

// Busy dates (e.g. Christmas) where hire prices go up by `percent`
export interface PeakDates {
  id: string;
  start: string;
  end: string;
  percent: number;
  note: string;
  createdAt: string;
}

// A photo of a real setup, shown in the homepage gallery
export interface Photo {
  id: string;
  file: string; // served at /photos/<file>
  caption: string;
  createdAt: string;
}

// A customer review the owner copies in, shown on the homepage
export interface Review {
  id: string;
  name: string;
  text: string;
  stars: number; // 1-5
  createdAt: string;
}

export interface AdminBookingsResponse {
  bookings: AdminBooking[];
  photos: Photo[];
  reviews: Review[];
  businessName: string;
  bankDetails: string;
  collectionAddress: string;
  reviewUrl: string;
  totals: Stock;
  blocks: BlockedDates[];
  peaks: PeakDates[];
  warnings: string[]; // settings problems to fix, e.g. a bad sort code
}

export interface AdminPatchBody {
  status?: BookingStatus;
  force?: boolean;
  deliveryFee?: number | string | null;
  adminNotes?: string;
  paid?: boolean;
  depositStatus?: DepositStatus;
}
