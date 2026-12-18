// A small list of things the owner adds in admin (photos, reviews), saved as one JSON file
// next to the bookings (the Railway volume in production).
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export interface Listed {
  id: string;
  createdAt: string;
}

export default class ListStore<T extends Listed> {
  protected items: T[];

  constructor(private readonly file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      this.items = JSON.parse(fs.readFileSync(file, 'utf8')) as T[];
    } catch {
      this.items = [];
    }
  }

  // ("bookings.json", "photos") -> bookings-photos.json, in the same folder
  static fileFor(dataFile: string, name: string): string {
    return path.join(path.dirname(dataFile), `${path.basename(dataFile, '.json')}-${name}.json`);
  }

  private save(): void {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.items, null, 2));
    fs.renameSync(tmp, this.file);
  }

  // Newest first
  all(): T[] {
    return [...this.items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  get(id: string): T | undefined {
    return this.items.find((x) => x.id === id);
  }

  add(fields: Omit<T, 'id' | 'createdAt'>): T {
    const item = { ...fields, id: crypto.randomBytes(6).toString('hex'), createdAt: new Date().toISOString() } as T;
    this.items.push(item);
    this.save();
    return item;
  }

  update(id: string, fields: Partial<Omit<T, 'id' | 'createdAt'>>): T | undefined {
    const item = this.get(id);
    if (!item) return undefined;
    Object.assign(item, fields);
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
}
