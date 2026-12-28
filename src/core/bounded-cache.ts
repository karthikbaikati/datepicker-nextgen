/**
 * Bounded insert for the module-level memo tables (formatters, locale data, time
 * zones). Their keys are strings a host may take from a request. Without a limit
 * a server that renders the picker would keep one entry per distinct string for
 * the life of the process.
 *
 * This file has no imports, so any core module can use it without a cycle.
 */

/**
 * Store `value` under `key` and return it. When `cache` already holds `max`
 * entries the oldest one is dropped first, so the table never grows past `max`.
 * Use it only for values that can be rebuilt from their key. Eviction then
 * costs time and never changes a result.
 */
export function remember<K, V>(cache: Map<K, V>, key: K, value: V, max: number): V {
  if (cache.size >= max) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(key, value);
  return value;
}
