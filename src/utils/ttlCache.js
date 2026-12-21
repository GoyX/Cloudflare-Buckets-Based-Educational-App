/** Tiny bounded TTL cache (Map preserves insertion order => cheap oldest-first eviction). */
class TtlCache {
  constructor({ ttlMs, maxEntries = 1000, now = Date.now }) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.now = now;
    this.map = new Map();
  }

  get(key) {
    if (this.ttlMs <= 0) return undefined;
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.map.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key, value) {
    if (this.ttlMs <= 0) return;
    this.map.delete(key);
    if (this.map.size >= this.maxEntries) this.map.delete(this.map.keys().next().value);
    this.map.set(key, { value, expiresAt: this.now() + this.ttlMs });
  }

  delete(key) {
    this.map.delete(key);
  }

  deleteWhere(predicate) {
    for (const key of this.map.keys()) if (predicate(key)) this.map.delete(key);
  }

  clear() {
    this.map.clear();
  }

  get size() {
    return this.map.size;
  }
}

module.exports = { TtlCache };
