/**
 * Upload hardening for citizen photos.
 *  1. Sniff the real format from bytes (never trust filename / Content-Type).
 *  2. Read GPS + capture time from EXIF *before* stripping it.
 *  3. Re-encode to a fresh JPEG: removes ALL metadata (device serials, owner names,
 *     embedded thumbnails) and neutralises polyglot / malformed-file payloads.
 *  4. Store under a random name outside any web-served directory.
 */
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import exifr from "exifr";
import sharp, { type Metadata } from "sharp";
import { sha256 } from "./auth.ts";

const ALLOWED = new Set(["jpeg", "png", "webp", "heif", "avif"]);
const MAX_PIXELS = 60_000_000; // decompression-bomb guard (~60 MP)

export class ImageRejected extends Error {}

export interface ProcessedImage {
  file: string;
  sha256: string;
  gps: { lat: number; lon: number } | null;
  takenAt: Date | null;
}

export async function readExif(buf: Buffer) {
  try {
    const pos = await exifr.gps(buf).catch(() => undefined);
    const ex = await exifr.parse(buf, { pick: ["DateTimeOriginal", "CreateDate"] }).catch(() => undefined);
    const lat = pos?.latitude;
    const lon = pos?.longitude;
    const gps =
      typeof lat === "number" && typeof lon === "number" && Number.isFinite(lat) &&
      Number.isFinite(lon) && !(lat === 0 && lon === 0)
        ? { lat, lon }
        : null;
    const t = ex?.DateTimeOriginal ?? ex?.CreateDate;
    const takenAt = t instanceof Date && !Number.isNaN(t.getTime()) ? t : null;
    return { gps, takenAt };
  } catch {
    return { gps: null, takenAt: null };
  }
}

export async function processUpload(buf: Buffer, mediaDir: string): Promise<ProcessedImage> {
  let meta: Metadata;
  try {
    meta = await sharp(buf, { limitInputPixels: MAX_PIXELS }).metadata();
  } catch {
    throw new ImageRejected("not a valid image");
  }
  if (!meta.format || !ALLOWED.has(meta.format)) {
    throw new ImageRejected(`unsupported image format: ${meta.format ?? "unknown"}`);
  }
  if (!meta.width || !meta.height || meta.width < 200 || meta.height < 200) {
    throw new ImageRejected("image too small (min 200×200)");
  }
  const { gps, takenAt } = await readExif(buf);

  const clean = await sharp(buf, { limitInputPixels: MAX_PIXELS })
    .rotate() // apply EXIF orientation, then metadata is dropped on output
    .resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer();

  const file = `${randomUUID()}.jpg`;
  await mkdir(mediaDir, { recursive: true, mode: 0o750 });
  await writeFile(path.join(mediaDir, file), clean, { mode: 0o640, flag: "wx" });
  return { file, sha256: sha256(buf), gps, takenAt };
}

/** Only ever resolve names we generated — blocks path traversal. */
export function mediaPath(mediaDir: string, file: string): string | null {
  return /^[0-9a-f-]{36}\.jpg$/.test(file) ? path.join(mediaDir, file) : null;
}
