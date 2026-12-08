// Date ranges the owner sets in admin (blocked dates, peak pricing), each saved in its own file next to the bookings.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export interface DateRange {
  id: string;
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD, inclusive
  createdAt: string;
}

export default class RangeStore<T extends DateRange> {
  private items: T[];

  constructor(private readonly file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      this.items = JSON.parse(fs.readFileSync(file, 'utf8')) as T[];
    } catch {
      this.items = [];
    }
  }

  // ("bookings.json", "blocked-dates") -> bookings-blocked-dates.json, in the same folder (the Railway volume in production)
  static fileFor(dataFile: string, name: string): string {
    return path.join(path.dirname(dataFile), `${path.basename(dataFile, '.json')}-${name}.json`);
  }

  private save(): void {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.items, null, 2));
    fs.renameSync(tmp, this.file);
  }

  all(): T[] {
    return [...this.items].sort((a, b) => a.start.localeCompare(b.start));
  }

  add(fields: Omit<T, 'id' | 'createdAt'>): T {
    const item = { ...fields, id: crypto.randomBytes(6).toString('hex'), createdAt: new Date().toISOString() } as T;
    this.items.push(item);
    this.save();
    return item;
  }

  remove(id: string): boolean {
    const i = this.items.findIndex((x) => x.id === id);
    if (i === -1) return false;
    this.items.splice(i, 1);
    this.save();
    return true;
  }

  // Every range that includes this day
  on(day: string): T[] {
    return this.items.filter((x) => x.start <= day && day <= x.end);
  }
}
