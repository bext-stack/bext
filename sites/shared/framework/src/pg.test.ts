import { afterEach, describe, expect, test } from "bun:test";
import { createSession } from "./auth";
import {
  PgError,
  buildTenantContextStatement,
  isVerifiedTenantContext,
  pgClient,
  tenantContextFromRequest,
  tenantContextFromSession,
  verifyTenantContext,
  type VerifiedTenantSession,
} from "./pg";
import { sql } from "./sql";

const realFetch = globalThis.fetch;
const g = globalThis as unknown as {
  __bextCacheGet?: (hi: number, lo: number) => string | null;
  __bextCacheSet?: (hi: number, lo: number, json: string, ttlMs: number, tagsJson: string) => void;
};

afterEach(() => {
  globalThis.fetch = realFetch;
  delete g.__bextCacheGet;
  delete g.__bextCacheSet;
});

function capture(response: unknown, status = 200) {
  const calls: { url: string; body: any; headers: Record<string, string> }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> });
    return new Response(JSON.stringify(response), { status });
  }) as typeof fetch;
  return calls;
}

function captureRouter(
  handler: (path: string, body: any, headers: Record<string, string>, index: number) => { status?: number; body: unknown },
) {
  const calls: { path: string; url: string; body: any; headers: Record<string, string> }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const u = new URL(String(url));
    const idx = u.pathname.indexOf("/pg/");
    const path = idx >= 0 ? u.pathname.slice(idx + 4) : u.pathname;
    const body = JSON.parse(String(init.body));
    const headers = init.headers as Record<string, string>;
    const callIndex = calls.length;
    calls.push({ path, url: String(url), body, headers });
    const out = handler(path, body, headers, callIndex);
    return new Response(JSON.stringify(out.body), { status: out.status ?? 200 });
  }) as typeof fetch;
  return calls;
}

// ---------------------------------------------------------------------------
// Backward-compatible core query / execute / batch transaction tests

test("compiles the sql tag to $N placeholders and wire values", async () => {
  const calls = capture({ columns: [], rows: [{ id: 1 }], rowCount: 1 });
  const db = pgClient({ appId: "shop" });
  const when = new Date("2026-12-02T10:00:00Z");
  const rows = await db.all(
    sql`SELECT * FROM t WHERE id IN (${[1, 2]}) AND at > ${when} AND blob = ${new Uint8Array([0, 1, 255])} AND n = ${10n}`,
  );
  expect(rows).toEqual([{ id: 1 }]);
  expect(calls[0].url).toBe("http://127.0.0.1/__bext/sdk/pg/query");
  expect(calls[0].headers["x-bext-app-id"]).toBe("shop");
  expect(calls[0].body.sql).toBe("SELECT * FROM t WHERE id IN ($1, $2) AND at > $3 AND blob = $4 AND n = $5");
  expect(calls[0].body.params).toEqual([1, 2, "2026-12-02T10:00:00.000Z", { $bytes: "AAH/" }, "10"]);
});

test("transaction sends every statement in one request", async () => {
  const calls = capture({ results: [{ rowCount: 1 }, { rowCount: 1 }] });
  const out = await pgClient({ appId: "shop" }).transaction([
    sql`UPDATE s SET q = q - ${2} WHERE id = ${7}`,
    { text: "INSERT INTO m (d) VALUES ($1)", params: [-2] },
  ]);
  expect(out).toHaveLength(2);
  expect(calls[0].url.endsWith("/pg/transaction")).toBe(true);
  expect(calls[0].body.statements).toEqual([
    { sql: "UPDATE s SET q = q - $1 WHERE id = $2", params: [2, 7] },
    { sql: "INSERT INTO m (d) VALUES ($1)", params: [-2] },
  ]);
});

test("surfaces SQLSTATE on errors", async () => {
  capture({ error: "duplicate key value violates unique constraint (SQLSTATE 23505)" }, 400);
  const err = await pgClient({ appId: "shop" }).execute(sql`INSERT INTO t VALUES (${1})`).catch((e) => e);
  expect(err).toBeInstanceOf(PgError);
  expect(err.status).toBe(400);
  expect(err.code).toBe("23505");
});

test("sql.param binds an array as one Postgres value", async () => {
  const calls = capture({ columns: [], rows: [], rowCount: 0 });
  await pgClient({ appId: "shop" }).all(
    sql`SELECT * FROM t WHERE id = ANY(${sql.param([1, 2, 3])}) AND tags = ${sql.param(["a"])} AND x IN (${[4, 5]})`,
  );
  expect(calls[0].body.sql).toBe("SELECT * FROM t WHERE id = ANY($1) AND tags = $2 AND x IN ($3, $4)");
  expect(calls[0].body.params).toEqual([[1, 2, 3], ["a"], 4, 5]);
});

// ---------------------------------------------------------------------------
// Interactive transactions (DAT-08)

describe("interactive transactions", () => {
  const verifiedSession: VerifiedTenantSession = {
    verified: true,
    tenantId: "tenant-acme",
    siteId: "site-main",
    userId: "user-42",
  };

  test("runs interactive multi-step read -> conditional write -> commit on one pinned txId", async () => {
    const calls = captureRouter((path, body) => {
      if (path === "tx/begin") {
        return { body: { txId: "tx_0123456789abcdef", tenantContextApplied: true } };
      }
      if (path === "tx/query") {
        expect(body.txId).toBe("tx_0123456789abcdef");
        if (String(body.sql).includes("SELECT stock")) {
          return { body: { columns: [], rows: [{ stock: 5 }], rowCount: 1 } };
        }
        return { body: { columns: [], rows: [{ id: "ord-99" }], rowCount: 1 } };
      }
      if (path === "tx/execute") {
        expect(body.txId).toBe("tx_0123456789abcdef");
        return { body: { columns: [], rows: [], rowCount: 1 } };
      }
      if (path === "tx/commit") {
        expect(body.txId).toBe("tx_0123456789abcdef");
        return { body: { committed: true } };
      }
      throw new Error(`unexpected path: ${path}`);
    });

    const db = pgClient({ appId: "cm" });
    let leakedTx: any = null;
    const orderId = await db.withTenantTransaction(verifiedSession, async (tx) => {
      leakedTx = tx;
      expect(tx.txId).toBe("tx_0123456789abcdef");
      expect(tx.tenantContext?.tenantId).toBe("tenant-acme");

      const item = await tx.queryOne<{ stock: number }>(sql`SELECT stock FROM inventory WHERE sku = ${"SKU-1"} FOR UPDATE`);
      expect(item?.stock).toBe(5);
      if (!item || item.stock < 2) throw new Error("out of stock");

      const updated = await tx.execute(sql`UPDATE inventory SET stock = stock - ${2} WHERE sku = ${"SKU-1"}`);
      expect(updated).toBe(1);

      const created = await tx.query<{ id: string }>(
        sql`INSERT INTO orders (sku, qty) VALUES (${"SKU-1"}, ${2}) RETURNING id`,
      );
      return created.rows[0].id;
    });

    expect(orderId).toBe("ord-99");
    expect(calls.map((c) => c.path)).toEqual(["tx/begin", "tx/query", "tx/execute", "tx/query", "tx/commit"]);
    expect(calls[0].body.tenantContext).toEqual({
      tenantId: "tenant-acme",
      siteId: "site-main",
      userId: "user-42",
    });

    // Guard against use-after-close on leaked tx handle
    const afterErr = await leakedTx.query(sql`SELECT 1`).catch((e: unknown) => e);
    expect(afterErr).toBeInstanceOf(PgError);
    expect((afterErr as PgError).code).toBe("25P01");
    expect(calls).toHaveLength(5);
  });

  test("automatically sends ROLLBACK when callback throws mid-transaction", async () => {
    const calls = captureRouter((path) => {
      if (path === "tx/begin") return { body: { txId: "tx_fail_01", tenantContextApplied: true } };
      if (path === "tx/execute") return { body: { columns: [], rows: [], rowCount: 1 } };
      if (path === "tx/rollback") return { body: { rolledBack: true } };
      throw new Error(`unexpected path: ${path}`);
    });

    const db = pgClient({ appId: "cm" });
    const boom = new Error("insufficient credit");
    const err = await db
      .withTenantTransaction(verifiedSession, async (tx) => {
        await tx.execute(sql`UPDATE wallet SET balance = balance - ${100} WHERE id = ${1}`);
        throw boom;
      })
      .catch((e) => e);

    expect(err).toBe(boom);
    expect(calls.map((c) => c.path)).toEqual(["tx/begin", "tx/execute", "tx/rollback"]);
    expect(calls[2].body.txId).toBe("tx_fail_01");
  });

  test("preserves original error even if ROLLBACK request itself fails", async () => {
    captureRouter((path) => {
      if (path === "tx/begin") return { body: { txId: "tx_fail_02", tenantContextApplied: true } };
      if (path === "tx/rollback") return { status: 408, body: { error: "transaction expired" } };
      throw new Error(`unexpected path: ${path}`);
    });

    const db = pgClient({ appId: "cm" });
    const original = new Error("domain invariant violated");
    const caught = await db
      .withTenantTransaction(verifiedSession, async () => {
        throw original;
      })
      .catch((e) => e);
    expect(caught).toBe(original);
  });

  test("nested savepoint rolls back cleanly without aborting outer transaction", async () => {
    const calls = captureRouter((path, body) => {
      if (path === "tx/begin") return { body: { txId: "tx_sp_01", tenantContextApplied: true } };
      if (path === "tx/execute") {
        if (String(body.sql).includes("INSERT INTO audit_bad")) {
          return { status: 400, body: { error: "unique violation (SQLSTATE 23505)" } };
        }
        return { body: { columns: [], rows: [], rowCount: 1 } };
      }
      if (path === "tx/commit") return { body: { committed: true } };
      throw new Error(`unexpected path: ${path}`);
    });

    const db = pgClient({ appId: "cm" });
    const outcome = await db.withTenantTransaction(verifiedSession, async (tx) => {
      await tx.execute(sql`INSERT INTO lead (id) VALUES (${"L1"})`);

      // Failing savepoint caught by outer transaction
      let caughtCode: string | undefined;
      try {
        await tx.savepoint("sp_optional_audit", async (inner) => {
          await inner.execute(sql`INSERT INTO audit_bad (id) VALUES (${"L1"})`);
        });
      } catch (e) {
        caughtCode = (e as PgError).code;
      }

      // Successful savepoint
      const okVal = await tx.savepoint("sp_notes", async (inner) => {
        await inner.execute(sql`INSERT INTO notes (lead_id) VALUES (${"L1"})`);
        return "saved";
      });

      return { caughtCode, okVal };
    });

    expect(outcome).toEqual({ caughtCode: "23505", okVal: "saved" });
    const sqlSequence = calls
      .filter((c) => c.path === "tx/execute")
      .map((c) => c.body.sql);
    expect(sqlSequence).toEqual([
      "INSERT INTO lead (id) VALUES ($1)",
      'SAVEPOINT "sp_optional_audit"',
      "INSERT INTO audit_bad (id) VALUES ($1)",
      'ROLLBACK TO SAVEPOINT "sp_optional_audit"',
      'RELEASE SAVEPOINT "sp_optional_audit"',
      'SAVEPOINT "sp_notes"',
      "INSERT INTO notes (lead_id) VALUES ($1)",
      'RELEASE SAVEPOINT "sp_notes"',
    ]);
    expect(calls[calls.length - 1].path).toBe("tx/commit");
  });

  test("rejects invalid savepoint identifier fail-closed before touching DB", async () => {
    const calls = captureRouter((path) => {
      if (path === "tx/begin") return { body: { txId: "tx_sp_bad", tenantContextApplied: true } };
      if (path === "tx/rollback") return { body: { rolledBack: true } };
      throw new Error(`unexpected path: ${path}`);
    });

    const db = pgClient({ appId: "cm" });
    const err = await db
      .withTenantTransaction(verifiedSession, async (tx) => {
        await tx.savepoint('bad"; DROP TABLE lead; --', async () => "nope");
      })
      .catch((e) => e);

    expect(err).toBeInstanceOf(PgError);
    expect((err as PgError).code).toBe("42602");
    expect(calls.map((c) => c.path)).toEqual(["tx/begin", "tx/rollback"]);
  });
});

// ---------------------------------------------------------------------------
// Verified-session tenant context & set_config(..., true) guarantees

describe("verified-session tenant context injection", () => {
  test("injects transaction-local set_config(..., true) as first statement when server does not pre-apply", async () => {
    const calls = captureRouter((path) => {
      if (path === "tx/begin") {
        // Simulate transport without tenantContextApplied: true
        return { body: { txId: "tx_local_cfg" } };
      }
      if (path === "tx/query") {
        return { body: { columns: [], rows: [{ ok: true }], rowCount: 1 } };
      }
      if (path === "tx/commit") {
        return { body: { committed: true } };
      }
      throw new Error(`unexpected path: ${path}`);
    });

    const sessionCodec = createSession<{ tenantId: string; siteId: string; userId: string }>({
      secret: "super-secret-signing-key",
    });
    const cookieVal = sessionCodec.cookie({
      tenantId: "tenant-123",
      siteId: "site-abc",
      userId: "user-9",
    });
    const req = new Request("https://app.example.test/api/leads", {
      headers: {
        cookie: cookieVal.split(";")[0],
        // Attacker tries to spoof a different tenant via raw client header — MUST be ignored!
        "x-tenant-id": "tenant-spoofed",
      },
    });

    const ctx = await tenantContextFromRequest(req, (r) => sessionCodec.read(r), { rlsMode: "strict" });
    expect(isVerifiedTenantContext(ctx)).toBe(true);
    expect(ctx.tenantId).toBe("tenant-123");
    expect(ctx.siteId).toBe("site-abc");
    expect(ctx.userId).toBe("user-9");
    expect(ctx.rlsMode).toBe("strict");

    const db = pgClient({ appId: "cm" });
    await db.transaction(
      async (tx) => {
        await tx.query(sql`SELECT id FROM lead`);
      },
      { tenantContext: ctx },
    );

    expect(calls.map((c) => c.path)).toEqual(["tx/begin", "tx/query", "tx/query", "tx/commit"]);
    // First statement inside BEGIN MUST be parameterized transaction-local set_config(..., true)
    expect(calls[1].body.sql).toBe(
      "SELECT set_config('app.tenant_id', $1, true), set_config('app.site_id', $2, true), set_config('app.user_id', $3, true), set_config('app.rls_mode', $4, true)",
    );
    expect(calls[1].body.params).toEqual(["tenant-123", "site-abc", "user-9", "strict"]);
    // Never session-level SET
    for (const c of calls) {
      if (typeof c.body?.sql === "string") {
        expect(c.body.sql.trim().toUpperCase().startsWith("SET ")).toBe(false);
      }
    }
  });

  test("buildTenantContextStatement emits local set_config with is_local=true only", () => {
    const ctx = tenantContextFromSession({ verified: true, tenantId: "t-1", userId: "u-2" });
    const stmt = buildTenantContextStatement(ctx);
    expect(stmt.text).toBe("SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)");
    expect(stmt.params).toEqual(["t-1", "u-2"]);
    expect(() => buildTenantContextStatement({ tenantId: "t-1" } as any)).toThrow(PgError);
  });

  test("fail-closed rejects missing, unverified, empty, expired, or header-spoofed sessions BEFORE opening a tx", async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;

    const db = pgClient({ appId: "cm" });
    const noop = async () => "never";

    // 1. No tenantContext and no allowUntenantedWrite
    await expect(db.transaction(noop, {})).rejects.toBeInstanceOf(PgError);

    // 2. Plain unverified object (e.g. raw request body without verified: true or brand)
    await expect(db.transaction(noop, { tenantContext: { tenantId: "t1" } as any })).rejects.toBeInstanceOf(PgError);
    await expect(db.withTenantTransaction({ tenantId: "t1" } as any, noop)).rejects.toBeInstanceOf(PgError);

    // 3. Raw Headers / Request object passed as session
    await expect(
      db.withTenantTransaction(new Headers({ "x-tenant-id": "t1" }) as any, noop),
    ).rejects.toBeInstanceOf(PgError);

    // 4. Empty / whitespace / control-character tenantId
    await expect(db.withTenantTransaction({ verified: true, tenantId: "" }, noop)).rejects.toBeInstanceOf(PgError);
    await expect(db.withTenantTransaction({ verified: true, tenantId: "   " }, noop)).rejects.toBeInstanceOf(PgError);
    await expect(db.withTenantTransaction({ verified: true, tenantId: "t1\0evil" }, noop)).rejects.toBeInstanceOf(
      PgError,
    );

    // 5. Expired session
    await expect(
      db.withTenantTransaction({ verified: true, tenantId: "t1", expired: true }, noop),
    ).rejects.toBeInstanceOf(PgError);
    await expect(
      db.withTenantTransaction({ verified: true, tenantId: "t1", exp: Math.floor(Date.now() / 1000) - 10 }, noop),
    ).rejects.toBeInstanceOf(PgError);

    // 6. Invalid rlsMode
    await expect(
      db.withTenantTransaction({ verified: true, tenantId: "t1", rlsMode: "bypass" as any }, noop),
    ).rejects.toBeInstanceOf(PgError);

    // 7. Tampered cookie in tenantContextFromRequest
    const sessionCodec = createSession<{ tenantId: string }>({ secret: "s3cr3t" });
    const tamperedReq = new Request("https://app.example.test/api/write", {
      headers: { cookie: "bext_session=forged.signature", "x-tenant-id": "spoof" },
    });
    await expect(tenantContextFromRequest(tamperedReq, (r) => sessionCodec.read(r))).rejects.toBeInstanceOf(PgError);

    // Zero network requests were ever made!
    expect(fetchCalls).toBe(0);
  });

  test("allows explicit allowUntenantedWrite: true for platform maintenance transactions", async () => {
    const calls = captureRouter((path) => {
      if (path === "tx/begin") return { body: { txId: "tx_platform_01", tenantContextApplied: false } };
      if (path === "tx/execute") return { body: { columns: [], rows: [], rowCount: 3 } };
      if (path === "tx/commit") return { body: { committed: true } };
      throw new Error(`unexpected path: ${path}`);
    });

    const db = pgClient({ appId: "cm" });
    const n = await db.transaction(
      async (tx) => {
        expect(tx.tenantContext).toBeNull();
        return tx.execute(sql`DELETE FROM expired_tokens WHERE exp < NOW()`);
      },
      { allowUntenantedWrite: true },
    );

    expect(n).toBe(3);
    expect(calls.map((c) => c.path)).toEqual(["tx/begin", "tx/execute", "tx/commit"]);
    expect(calls[0].body.allowUntenantedWrite).toBe(true);
    expect(calls[0].body.tenantContext).toBeUndefined();
  });

  test("forbids session-level SET and RESET client-side on pooled connections", async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;

    const db = pgClient({ appId: "cm" });
    await expect(db.execute({ text: "SET app.tenant_id = 'evil'" })).rejects.toBeInstanceOf(PgError);
    await expect(db.execute({ text: "/* sneaky */ SET SESSION statement_timeout = 1000" })).rejects.toBeInstanceOf(
      PgError,
    );
    await expect(db.execute({ text: "RESET ALL" })).rejects.toBeInstanceOf(PgError);
    expect(fetchCalls).toBe(0);
  });

  test("batch pg.transaction supports optional verified tenantContext", async () => {
    const calls = capture({ results: [{ rowCount: 1 }] });
    const ctx = verifyTenantContext({ verified: true, tenantId: "t-batch", siteId: "s-1" });
    await pgClient({ appId: "cm" }).transaction([sql`UPDATE lead SET status = ${"won"}`], { tenantContext: ctx });
    expect(calls[0].url.endsWith("/pg/transaction")).toBe(true);
    expect(calls[0].body.tenantContext).toEqual({ tenantId: "t-batch", siteId: "s-1" });
  });
});

// ---------------------------------------------------------------------------
// Backward-compatible hot cacheable reads

describe("hot cacheable read path", () => {
  test("caches hot read queries in local fallback and isolates by scope", async () => {
    let seq = 0;
    const calls = captureRouter((path) => {
      expect(path).toBe("query");
      seq++;
      return { body: { columns: [{ name: "n", type: "int4" }], rows: [{ n: seq }], rowCount: 1 } };
    });

    const db = pgClient({ appId: "cm" });
    const q = sql`SELECT count(*)::int AS n FROM lead WHERE active = ${true}`;

    // First call hits server
    const r1 = await db.one<{ n: number }>(q, { cache: { ttlSeconds: 30, tags: ["leads"], scope: "tenant-a" } });
    // Second identical call hits cache (0 extra fetch)
    const r2 = await db.one<{ n: number }>(q, { cache: { ttlSeconds: 30, tags: ["leads"], scope: "tenant-a" } });
    // Different scope misses cache (prevents cross-tenant bleed)
    const r3 = await db.one<{ n: number }>(q, { cache: { ttlSeconds: 30, tags: ["leads"], scope: "tenant-b" } });
    // Uncached call always hits server (100% backward compatible)
    const r4 = await db.one<{ n: number }>(q);

    expect(r1).toEqual({ n: 1 });
    expect(r2).toEqual({ n: 1 });
    expect(r3).toEqual({ n: 2 });
    expect(r4).toEqual({ n: 3 });
    expect(calls).toHaveLength(3);
  });

  test("uses PRISM process-wide __bextCacheGet/__bextCacheSet bridge when available", async () => {
    const store = new Map<string, { json: string; ttlMs: number; tags: string[] }>();
    g.__bextCacheGet = (hi, lo) => store.get(`${hi}:${lo}`)?.json ?? null;
    g.__bextCacheSet = (hi, lo, json, ttlMs, tagsJson) => {
      store.set(`${hi}:${lo}`, { json, ttlMs, tags: JSON.parse(tagsJson) });
    };

    const calls = capture({ columns: [], rows: [{ slug: "home" }], rowCount: 1 });
    const db = pgClient({ appId: "cm" });
    const q = sql`SELECT slug FROM pages WHERE id = ${1}`;

    const first = await db.all<{ slug: string }>(q, {
      cache: { ttlSeconds: 60, tags: ["pages", "site:1"], scope: "site:1" },
    });
    const second = await db.all<{ slug: string }>(q, {
      cache: { ttlSeconds: 60, tags: ["pages", "site:1"], scope: "site:1" },
    });

    expect(first).toEqual([{ slug: "home" }]);
    expect(second).toEqual([{ slug: "home" }]);
    expect(calls).toHaveLength(1);
    expect(store.size).toBe(1);
    const stored = Array.from(store.values())[0];
    expect(stored.ttlMs).toBe(60_000);
    expect(stored.tags).toEqual(["pages", "site:1"]);
  });
});
