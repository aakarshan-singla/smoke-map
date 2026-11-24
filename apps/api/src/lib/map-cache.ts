/**
 * Process-local cache for the hot /map endpoint. Any write that changes what the map shows
 * bumps the version, so new data appears immediately while repeated reads stay cheap.
 */
const TTL_MS = 60_000;
const MAX_ENTRIES = 200;
let version = 0;
const entries = new Map<string, { at: number; version: number; body: string }>();

export function invalidateMap(): void {
  version++;
}

export function getCached(key: string): string | undefined {
  const e = entries.get(key);
  return e && e.version === version && Date.now() - e.at < TTL_MS ? e.body : undefined;
}

export function setCached(key: string, body: string): void {
  if (entries.size >= MAX_ENTRIES) entries.clear();
  entries.set(key, { at: Date.now(), version, body });
}
