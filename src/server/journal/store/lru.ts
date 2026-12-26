/**
 * 文件作用：提供有容量上限的进程内 LRU 缓存，供日刊读版复用近期读取结果。
 *
 * 模块调用关系：
 * - 上游调用方：journal/reader 与 journal/store。
 * - 下游依赖：Map 保存访问顺序，operations/telemetry 汇总读取命中数。
 */
import { recordCacheLookup } from '../../operations/telemetry';

export class LruCache<K, V> {
  private readonly entries = new Map<K, V>();

  constructor(private readonly maxEntries = 16) {
    if (!Number.isSafeInteger(maxEntries) || maxEntries <= 0)
      throw new RangeError('maxEntries must be a positive integer');
  }

  get size() { return this.entries.size; }

  get(key: K): V | undefined {
    const value = this.entries.get(key);
    recordCacheLookup(value !== undefined);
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
