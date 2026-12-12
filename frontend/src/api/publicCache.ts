/**
 * Tiny persistent cache for public, read-only API data (menu, categories).
 *
 * - Fresh copy (younger than `ttlMs`): returned instantly, no network.
 * - Older copy: the network is asked first, but if it hasn't answered within `staleAfterMs`
 *   (e.g. the hosted backend is waking up) the saved copy is shown and the request keeps
 *   running in the background to refresh the cache for next time.
 * - Network failed: the saved copy is used, whatever its age.
 *
 * Only for data that is safe to show slightly out of date; orders and payments are always
 * checked by the server.
 */
const PREFIX = 'tablely:cache:v1:';

type Entry<T> = { at: number; data: T };

const read = <T>(key: string): Entry<T> | null => {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as Entry<T>) : null;
  } catch {
    return null;
  }
};

const write = <T>(key: string, data: T) => {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify({ at: Date.now(), data }));
  } catch {
    // Storage full or blocked (private mode): just skip caching
  }
};

const inflight = new Map<string, Promise<unknown>>();

export function cachedGet<T>(
  key: string,
  fetcher: () => Promise<T>,
  { ttlMs = 2 * 60_000, staleAfterMs = 2500 }: { ttlMs?: number; staleAfterMs?: number } = {}
): Promise<T> {
  const saved = read<T>(key);
  if (saved && Date.now() - saved.at < ttlMs) return Promise.resolve(saved.data);

  let network = inflight.get(key) as Promise<T> | undefined;
  if (!network) {
    network = fetcher()
      .then((data) => {
        write(key, data);
        return data;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, network);
  }
  if (!saved) return network;

  // Have an older copy: race the network against a short timer, fall back on errors
  return new Promise<T>((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        resolve(saved.data);
      }
    }, staleAfterMs);
    network!
      .then((data) => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve(data);
        }
      })
      .catch(() => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve(saved.data);
        }
      });
  });
}

/** Stable cache key for request params */
export const cacheKey = (name: string, params: Record<string, unknown> = {}) =>
  `${name}:${JSON.stringify(Object.keys(params).sort().map((k) => [k, params[k] ?? null]))}`;
