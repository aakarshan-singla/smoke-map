/**
 * Connector framework.
 *
 * A connector turns one external feed into normalised SiteIn records. Connectors never
 * touch the database: `fetch()` returns records and the shared `persist()` does an
 * idempotent upsert keyed on (source, externalId). Each connector exports a pure
 * `parse()` so it can be unit-tested with recorded fixtures, offline.
 */
import type { SiteKind } from "@smokemap/shared";
import type { Config } from "../config.ts";

export interface ReadingIn {
  ts: Date;
  parameter: string;
  value: number;
  unit?: string | null;
}

export interface SiteIn {
  externalId: string;
  kind: SiteKind;
  lat: number;
  lon: number;
  name?: string | null;
  state?: string | null;
  city?: string | null;
  attributes?: Record<string, unknown>;
  /** 0..1 — how bad is it right now; drives marker colour. */
  severity?: number | null;
  observedAt?: Date | null;
  readings?: ReadingIn[];
}

export interface Connector {
  /** Stable id, persisted as sites.source. */
  readonly name: string;
  /** Licence-compliant attribution shown in the UI and in exports. */
  readonly attribution: string;
  readonly intervalMs: number;
  enabled(cfg: Config): boolean;
  fetch(cfg: Config, http: Http): Promise<SiteIn[]>;
}

/** Thin fetch wrapper (timeout + UA + status check) so connectors stay small and testable. */
export interface Http {
  text(url: string, init?: RequestInit & { timeoutMs?: number }): Promise<string>;
  json<T = unknown>(url: string, init?: RequestInit & { timeoutMs?: number }): Promise<T>;
}

export const USER_AGENT = "SmokeMapIndia/0.1 (+open air-pollution map; non-commercial)";

export function makeHttp(): Http {
  async function request(url: string, init: RequestInit & { timeoutMs?: number } = {}) {
    const { timeoutMs = 60_000, ...rest } = init;
    const host = new URL(url).host;
    let res: Response;
    try {
      res = await fetch(url, {
        ...rest,
        headers: { "user-agent": USER_AGENT, ...(rest.headers ?? {}) },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      const cause = (e as { cause?: { code?: string; message?: string } }).cause;
      throw new Error(`request to ${host} failed: ${cause?.code ?? cause?.message ?? (e as Error).message}`);
    }
    if (!res.ok) {
      // Never echo the URL: several APIs take the key as a query/path parameter.
      throw new Error(`HTTP ${res.status} from ${host}`);
    }
    return res;
  }
  return {
    text: async (url, init) => (await request(url, init)).text(),
    json: async (url, init) => (await request(url, init)).json(),
  };
}
