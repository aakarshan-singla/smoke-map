import { useCallback, useEffect, useState } from "react";
import { adminApi, type PendingReport } from "../api.ts";

const TOKEN_KEY = "smokemap.adminToken";

function readToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Moderation queue. Token lives in sessionStorage only (cleared when the tab closes). */
export function Admin() {
  const [token, setToken] = useState(readToken);
  const [draft, setDraft] = useState("");
  const [items, setItems] = useState<(PendingReport & { blob?: string })[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    const a = adminApi(token);
    try {
      const list = await a.pending();
      setError(null);
      setItems(await Promise.all(list.map(async (r) => ({ ...r, blob: await a.imageBlobUrl(r.imageUrl).catch(() => undefined) }))));
    } catch (e) {
      setError((e as Error).message);
      if ((e as Error).message === "unauthorized") {
        setToken("");
        try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
      }
    }
  }, [token]);

  useEffect(() => void load(), [load]);

  async function decide(id: number, decision: "approve" | "reject") {
    await adminApi(token).moderate(id, decision);
    setItems((xs) => xs.filter((x) => x.id !== id));
  }

  if (!token) {
    return (
      <main className="admin">
        <h1>Moderation</h1>
        <form onSubmit={(e) => {
          e.preventDefault();
          try { sessionStorage.setItem(TOKEN_KEY, draft); } catch { /* ignore */ }
          setToken(draft);
        }}>
          <label>Admin token <input type="password" autoComplete="off" value={draft} onChange={(e) => setDraft(e.target.value)} /></label>
          <button className="primary">Sign in</button>
        </form>
        {error && <p className="error">{error}</p>}
      </main>
    );
  }

  return (
    <main className="admin">
      <h1>Moderation queue <small>({items.length} pending)</small></h1>
      <p><a href="/">← Back to map</a> · <button onClick={load}>Refresh</button></p>
      {error && <p className="error">{error}</p>}
      <div className="queue">
        {items.map((r) => (
          <article key={r.id} className="card">
            {r.blob && <img src={r.blob} alt={`Report ${r.id}`} />}
            <div>
              <strong>#{r.id} · {r.category.replaceAll("_", " ")}</strong>
              <p>{r.description}</p>
              <p className="muted small">
                {r.lat.toFixed(5)}, {r.lon.toFixed(5)} ({r.location_source}) ·{" "}
                <a href={`https://www.openstreetmap.org/?mlat=${r.lat}&mlon=${r.lon}#map=16/${r.lat}/${r.lon}`}
                  target="_blank" rel="noopener noreferrer">check map</a>
                <br />submitted {new Date(r.created_at).toLocaleString("en-IN")}
                {r.taken_at && <> · photo taken {new Date(r.taken_at).toLocaleString("en-IN")}</>}
              </p>
              <div className="row">
                <button className="primary" onClick={() => decide(r.id, "approve")}>Approve</button>
                <button onClick={() => decide(r.id, "reject")}>Reject</button>
              </div>
            </div>
          </article>
        ))}
        {!items.length && !error && <p className="muted">Nothing to review.</p>}
      </div>
    </main>
  );
}
