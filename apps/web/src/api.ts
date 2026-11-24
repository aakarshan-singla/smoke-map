import type {
  ReportCreated,
  SiteDetail,
  SiteFeatureCollection,
  SiteKind,
  SourceStatus,
} from "@smokemap/shared";

async function get<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

/** Same URL for every visitor (whole-India, no bbox) so a CDN can cache it. */
export function mapUrl(kinds: SiteKind[], sinceHours: number) {
  const qs = new URLSearchParams({ kinds: kinds.join(","), sinceHours: String(sinceHours) });
  return `/api/v1/map?${qs}`;
}

export const api = {
  map: (kinds: SiteKind[], sinceHours: number) => get<SiteFeatureCollection>(mapUrl(kinds, sinceHours)),
  site: (id: number) => get<SiteDetail>(`/api/v1/sites/${id}`),
  stats: () => get<Partial<Record<SiteKind, number>>>("/api/v1/stats"),
  sources: () => get<SourceStatus[]>("/api/v1/sources"),
  async report(form: FormData): Promise<ReportCreated> {
    const res = await fetch("/api/v1/reports", { method: "POST", body: form });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? `Upload failed (HTTP ${res.status})`);
    return body;
  },
};

export interface PendingReport {
  id: number;
  category: string;
  description: string | null;
  lat: number;
  lon: number;
  location_source: string;
  taken_at: string | null;
  created_at: string;
  imageUrl: string;
}

export function adminApi(token: string) {
  const headers = { authorization: `Bearer ${token}` };
  return {
    pending: () => get<PendingReport[]>("/api/v1/admin/reports?status=pending", { headers }),
    async imageBlobUrl(url: string) {
      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return URL.createObjectURL(await res.blob());
    },
    moderate: (id: number, decision: "approve" | "reject", note?: string) =>
      get(`/api/v1/admin/reports/${id}/moderate`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ decision, note }),
      }),
  };
}
