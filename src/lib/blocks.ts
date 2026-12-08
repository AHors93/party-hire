// Dates the owner has blocked out (e.g. booked up through Facebook), saved next to the bookings file.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { BlockedDates } from '../shared/types';

export default class BlockStore {
  private blocks: BlockedDates[];

  constructor(private readonly file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      this.blocks = JSON.parse(fs.readFileSync(file, 'utf8')) as BlockedDates[];
    } catch {
      this.blocks = [];
    }
  }

  // bookings.json -> bookings-blocked-dates.json, in the same folder (the Railway volume in production)
  static fileFor(dataFile: string): string {
    return path.join(path.dirname(dataFile), path.basename(dataFile, '.json') + '-blocked-dates.json');
  }

  private save(): void {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.blocks, null, 2));
    fs.renameSync(tmp, this.file);
  }

  all(): BlockedDates[] {
    return [...this.blocks].sort((a, b) => a.start.localeCompare(b.start));
  }

  add(start: string, end: string, note: string): BlockedDates {
    const block: BlockedDates = { id: crypto.randomBytes(6).toString('hex'), start, end, note, createdAt: new Date().toISOString() };
    this.blocks.push(block);
    this.save();
    return block;
  }

  remove(id: string): boolean {
    const i = this.blocks.findIndex((b) => b.id === id);
    if (i === -1) return false;
    this.blocks.splice(i, 1);
    this.save();
    return true;
  }

  isBlocked(day: string): boolean {
    return this.blocks.some((b) => b.start <= day && day <= b.end);
  }
}
