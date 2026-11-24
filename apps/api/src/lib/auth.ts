import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Sql } from "../db.ts";

export const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

/** Constant-time comparison that doesn't leak length. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function bearer(req: FastifyRequest): string | null {
  const h = req.headers.authorization;
  return h?.startsWith("Bearer ") ? h.slice(7).trim() : null;
}

export function requireAdmin(adminToken: string) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const tok = bearer(req);
    if (!tok || !safeEqual(tok, adminToken)) {
      return reply.code(401).send({ error: "unauthorized" });
    }
  };
}

/** Generate a push-ingest API key. Only its SHA-256 is stored; the plaintext is shown once. */
export function newApiKey() {
  const key = `smk_${randomBytes(32).toString("base64url")}`;
  return { key, prefix: key.slice(0, 10), hash: sha256(key) };
}

export async function verifyApiKey(sql: Sql, key: string | undefined) {
  if (!key || !key.startsWith("smk_") || key.length > 100) return null;
  const [row] = await sql<{ id: string; name: string }[]>`
    UPDATE api_keys SET last_used = now()
    WHERE key_hash = ${sha256(key)} AND active RETURNING id, name`;
  return row ?? null;
}
