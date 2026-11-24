export class LruCache<K, V> {
  private readonly entries = new Map<K, V>();

  constructor(private readonly maxEntries = 16) {
    if (!Number.isSafeInteger(maxEntries) || maxEntries <= 0)
      throw new RangeError('maxEntries must be a positive integer');
  }

  get size() { return this.entries.size; }

  get(key: K): V | undefined {
    const value = this.entries.get(key);
    if (this.entries.delete(key)) this.entries.set(key, value as V);
    return value;
  }

  set(key: K, value: V) {
    this.entries.delete(key);
    this.entries.set(key, value);
    if (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (!oldest.done) this.entries.delete(oldest.value);
    }
  }

  delete(key: K) { return this.entries.delete(key); }
  clear() { this.entries.clear(); }
}
