// Password hashing and PBKDF2 for PRISM sites (steal: Bun.password — see
// plan/bun-steals/). Under bext both run natively on a worker pool, off the
// isolate thread; measured 2026-10-09 against the pure-JS copies the sites
// carried: PBKDF2-SHA256 ×100 000 103 ms → 8.7 ms, ×12 000 61 ms → 1.1 ms.
//
// `password.hash` makes argon2id (19 MiB, t=2) unless told otherwise.
// `password.verify` also reads what imported accounts hold: bcrypt
// (`$2a$`/`$2b$`/`$2y$`), WordPress 6.8 (`$wp$2y$`), phpass (`$P$`/`$H$`)
// and bare MD5 hex. Under `bun test` the calls go to `Bun.password`, which
// knows argon2 and bcrypt only.

export type PasswordAlgorithm = "argon2id" | "argon2i" | "argon2d" | "bcrypt";

export interface PasswordHashOptions {
  algorithm?: PasswordAlgorithm;
  /** argon2 memory in KiB (default 19456). */
  memoryCost?: number;
  /** argon2 passes (default 2). */
  timeCost?: number;
  /** bcrypt cost, 4 to 15 (default 10). */
  cost?: number;
}

interface NativePassword {
  hash(password: string, options?: PasswordHashOptions): Promise<string>;
  verify(password: string, hash: string): Promise<boolean>;
}

function native(): NativePassword {
  const g = globalThis as { __bextPassword?: NativePassword; Bun?: { password?: NativePassword } };
  const impl = g.__bextPassword ?? g.Bun?.password;
  if (!impl) throw new Error("password: this runtime has no native password hashing (bext or Bun required)");
  return impl;
}

export const password = {
  hash(plain: string, options?: PasswordHashOptions): Promise<string> {
    return native().hash(plain, options);
  },
  verify(plain: string, hash: string): Promise<boolean> {
    return native().verify(plain, hash);
  },
};

export interface Pbkdf2Options {
  iterations: number;
  /** Default SHA-256. */
  hash?: "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512";
  /** Output length in bytes, default 32. */
  length?: number;
}

/** PBKDF2 through WebCrypto, so the same call runs under bext, Bun and Node. */
export async function pbkdf2(
  plain: string | Uint8Array,
  salt: string | Uint8Array,
  { iterations, hash = "SHA-256", length = 32 }: Pbkdf2Options,
): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const bytes = (v: string | Uint8Array) => (typeof v === "string" ? enc.encode(v) : v as Uint8Array<ArrayBuffer>);
  const key = await crypto.subtle.importKey("raw", bytes(plain), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash, salt: bytes(salt), iterations }, key, length * 8);
  return new Uint8Array(bits);
}
