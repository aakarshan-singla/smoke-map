import { inIndia, REPORT_CATEGORIES, type ReportCategory, type ReportCreated } from "@smokemap/shared";
import exifr from "exifr";
import { type FormEvent, useEffect, useState } from "react";
import { api } from "../api.ts";

const CATEGORY_LABEL: Record<ReportCategory, string> = {
  garbage_burning: "Garbage / waste burning",
  crop_residue_burning: "Crop residue (stubble) burning",
  industrial_smoke: "Factory / industrial smoke",
  vehicle_smoke: "Smoky vehicle",
  construction_dust: "Construction dust",
  brick_kiln: "Brick kiln",
  other: "Other",
};

type Loc = { lat: number; lon: number; source: "exif" | "device" | "manual" };

interface Props {
  onClose(): void;
  /** Ask the map to let the user click a location. */
  requestPick(): void;
  picked: { lat: number; lon: number } | null;
  onLocation(loc: { lat: number; lon: number } | null): void;
}

export function ReportForm({ onClose, requestPick, picked, onLocation }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [category, setCategory] = useState<ReportCategory>("garbage_burning");
  const [description, setDescription] = useState("");
  const [loc, setLoc] = useState<Loc | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ReportCreated | null>(null);

  useEffect(() => {
    if (picked) setLoc({ ...picked, source: "manual" });
  }, [picked]);

  useEffect(() => {
    onLocation(loc ? { lat: loc.lat, lon: loc.lon } : null);
  }, [loc, onLocation]);

  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  async function onFile(f: File | null) {
    setFile(f);
    setError(null);
    setPreview(f ? URL.createObjectURL(f) : null);
    if (!f) return;
    // Read the photo's GPS tag locally just to preview the location; the server re-reads it.
    try {
      const gps = await exifr.gps(f);
      if (gps && inIndia(gps.latitude, gps.longitude)) {
        setLoc({ lat: gps.latitude, lon: gps.longitude, source: "exif" });
        return;
      }
    } catch {
      /* no EXIF — fall through */
    }
    setLoc((l) => (l?.source === "exif" ? null : l));
  }

  function useDevice() {
    setError(null);
    if (!navigator.geolocation) return setError("Location isn't available in this browser.");
    navigator.geolocation.getCurrentPosition(
      (p) => setLoc({ lat: p.coords.latitude, lon: p.coords.longitude, source: "device" }),
      () => setError("Couldn't get your location — drop a pin on the map instead."),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return setError("Add a photo first.");
    if (!loc) return setError("We need a location: use the photo's GPS, your device, or a map pin.");
    if (!inIndia(loc.lat, loc.lon)) return setError("That location is outside India.");
    const form = new FormData();
    form.set("category", category);
    if (description.trim()) form.set("description", description.trim());
    if (loc.source !== "exif") {
      form.set("lat", String(loc.lat));
      form.set("lon", String(loc.lon));
      form.set("locationSource", loc.source);
    }
    form.set("image", file);
    setBusy(true);
    setError(null);
    try {
      setDone(await api.report(form));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="panel report-panel">
        <button className="close" onClick={onClose} aria-label="Close">×</button>
        <h2>Thank you</h2>
        <p>
          Your report #{done.id} was received and will appear on the map once a moderator has
          reviewed it.
        </p>
        <button className="primary" onClick={onClose}>Back to map</button>
      </div>
    );
  }

  return (
    <form className="panel report-panel" onSubmit={submit}>
      <button type="button" className="close" onClick={onClose} aria-label="Close">×</button>
      <h2>Report a pollution source</h2>
      <p className="muted small">
        Anonymous: we don't ask who you are and don't store your IP address. Photo metadata
        (phone model etc.) is removed before saving.
      </p>

      <label className="file">
        <input type="file" accept="image/*" capture="environment"
          onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
        {preview ? <img src={preview} alt="Selected photo preview" /> : <span>📷 Take or choose a photo</span>}
      </label>

      <label>
        What is it?
        <select value={category} onChange={(e) => setCategory(e.target.value as ReportCategory)}>
          {REPORT_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
        </select>
      </label>

      <label>
        Details (optional)
        <textarea maxLength={1000} rows={3} value={description}
          placeholder="e.g. burns every evening around 7 pm"
          onChange={(e) => setDescription(e.target.value)} />
      </label>

      <fieldset>
        <legend>Location</legend>
        {loc ? (
          <p className="loc">
            📍 {loc.lat.toFixed(5)}, {loc.lon.toFixed(5)}{" "}
            <small>({loc.source === "exif" ? "from photo" : loc.source === "device" ? "from device" : "map pin"})</small>
          </p>
        ) : (
          <p className="muted small">Photos taken with location on are placed automatically.</p>
        )}
        <div className="row">
          <button type="button" onClick={useDevice}>Use my location</button>
          <button type="button" onClick={requestPick}>Pick on map</button>
        </div>
      </fieldset>

      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? "Uploading…" : "Submit report"}</button>
    </form>
  );
}
