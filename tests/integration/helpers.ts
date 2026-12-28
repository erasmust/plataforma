import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { getActor } from "@ea/identity";
import pg from "pg";

export const PASSWORD = "correct horse battery staple";

let pool: pg.Pool | undefined;
/** Administrative SQL for assertions and fixtures. App code uses DATABASE_URL. */
export function sql(): pg.Pool {
  pool ??= new pg.Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
  return pool;
}

export async function closeSql(): Promise<void> {
  const current = pool;
  pool = undefined;
  await current?.end();
}

/** Fictitious address: nothing here is a real person. */
export function newEmail(): string {
  return `student-${randomUUID()}@example.test`;
}

/**
 * Stores the account of a fictitious actor: every write of student data first
 * checks that its account still exists. Returns the same actor.
 */
export async function persistAccount<T extends { userId: string }>(
  actor: T,
): Promise<T> {
  await sql().query(
    'INSERT INTO identity."user" (id, name, email) VALUES ($1, $2, $3)',
    [actor.userId, "", newEmail()],
  );
  return actor;
}

export type OutboxMessage = { to: string; subject: string; text: string };

export function readOutbox(): OutboxMessage[] {
  let raw: string;
  try {
    raw = readFileSync(process.env.EMAIL_OUTBOX_FILE ?? "", "utf8");
  } catch {
    return [];
  }
  return raw
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as OutboxMessage);
}

export function verificationTokenFor(email: string): string {
  const message = readOutbox()
    .filter((m) => m.to === email)
    .at(-1);
  const url = message?.text.match(/https?:\/\/\S+/)?.[0];
  const token = url ? new URL(url).searchParams.get("token") : null;
  if (!token) throw new Error("no verification email found");
  return token;
}

/** Builds request headers carrying the session cookie of a Better Auth response. */
export function cookieHeaders(responseHeaders: Headers): Headers {
  const cookie = responseHeaders
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return new Headers({ cookie });
}

/** The same headers as sent by a page drawn for the account of the session. */
export async function pageHeaders(headers: Headers): Promise<Headers> {
  const actor = await getActor(headers);
  if (actor.kind !== "user") throw new Error("no session");
  const sent = new Headers(headers);
  sent.set("x-page-account", actor.userId);
  return sent;
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** RFC 6238 TOTP (SHA-1, 30 s, 6 digits) from a base32 secret. */
export function totp(base32Secret: string, at = Date.now()): string {
  let bits = "";
  for (const ch of base32Secret.replace(/=+$/, "").toUpperCase()) {
    bits += BASE32.indexOf(ch).toString(2).padStart(5, "0");
  }
  const bytes = Buffer.from(
    bits.match(/.{8}/g)?.map((b) => Number.parseInt(b, 2)) ?? [],
  );
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const hmac = createHmac("sha1", bytes).update(counter).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0xf;
  const code = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, "0");
}
