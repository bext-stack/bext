// Tests for the injection-safe `sql` tagged template (steal #3 from Bun.SQL).
// Pure compile() semantics — no __dbQuery / native bridge needed.

import { describe, expect, test } from "bun:test";
import { sql, SQLITE_DIALECT, POSTGRES_DIALECT } from "./sql";

describe("sql`` tagged template", () => {
  test("scalars become positional placeholders, never concatenated", () => {
    const { text, params } = sql`SELECT * FROM users WHERE id = ${42} AND name = ${"o'brien"}`.compile();
    expect(text).toBe("SELECT * FROM users WHERE id = ? AND name = ?");
    expect(params).toEqual([42, "o'brien"]);
  });

  test("injection attempt stays a bound param (data, not SQL)", () => {
    const evil = "1; DROP TABLE users;--";
    const { text, params } = sql`SELECT * FROM t WHERE id = ${evil}`.compile();
    expect(text).toBe("SELECT * FROM t WHERE id = ?");
    expect(params).toEqual([evil]);
  });

  test("identifiers are escaped, not parameterized", () => {
    const { text, params } = sql`SELECT * FROM ${sql.id("user table")} ORDER BY ${sql.id('a"b')}`.compile();
    expect(text).toBe('SELECT * FROM "user table" ORDER BY "a""b"');
    expect(params).toEqual([]);
  });

  test("array expands for IN (...)", () => {
    const { text, params } = sql`SELECT * FROM t WHERE id IN (${[1, 2, 3]})`.compile();
    expect(text).toBe("SELECT * FROM t WHERE id IN (?, ?, ?)");
    expect(params).toEqual([1, 2, 3]);
  });

  test("null binds as a NULL param, not concatenated", () => {
    const { text, params } = sql`UPDATE t SET note = ${null} WHERE id = ${1}`.compile();
    expect(text).toBe("UPDATE t SET note = ? WHERE id = ?");
    expect(params).toEqual([null, 1]);
  });

  test("nested fragments thread params in source order", () => {
    const cond = sql`AND status = ${"active"}`;
    const { text, params } = sql`SELECT * FROM t WHERE org = ${7} ${cond} LIMIT ${10}`.compile();
    expect(text).toBe("SELECT * FROM t WHERE org = ? AND status = ? LIMIT ?");
    expect(params).toEqual([7, "active", 10]);
  });

  test("sql.if includes / omits a fragment with its params", () => {
    const on = sql`SELECT 1 ${sql.if(true, sql`WHERE x = ${1}`)}`.compile();
    expect(on.text).toBe("SELECT 1 WHERE x = ?");
    expect(on.params).toEqual([1]);
    const off = sql`SELECT 1 ${sql.if(false, sql`WHERE x = ${1}`)}`.compile();
    expect(off.text).toBe("SELECT 1 ");
    expect(off.params).toEqual([]);
  });

  test("sql.join composes fragments + threads all params", () => {
    const filters = [sql`a = ${1}`, sql`b = ${"two"}`, sql`c = ${3}`];
    const { text, params } = sql`SELECT * FROM t WHERE ${sql.join(filters, " AND ")}`.compile();
    expect(text).toBe("SELECT * FROM t WHERE a = ? AND b = ? AND c = ?");
    expect(params).toEqual([1, "two", 3]);
  });

  test("sql.raw passes text verbatim (no param)", () => {
    const dir = sql.raw("DESC");
    const { text, params } = sql`SELECT * FROM t ORDER BY created ${dir}`.compile();
    expect(text).toBe("SELECT * FROM t ORDER BY created DESC");
    expect(params).toEqual([]);
  });

  test("explicit SQLite dialect matches default", () => {
    const a = sql`SELECT ${1}`.compile();
    const b = sql`SELECT ${1}`.compile(SQLITE_DIALECT);
    expect(a).toEqual(b);
  });

  test("postgres dialect numbers placeholders $1..$N consistently across fragments", () => {
    const cond = sql`AND status = ${"active"}`;
    const { text, params } = sql`SELECT * FROM t WHERE a = ${"x"} ${cond} AND b = ${"y"}`.compile(POSTGRES_DIALECT);
    expect(text).toBe("SELECT * FROM t WHERE a = $1 AND status = $2 AND b = $3");
    expect(params).toEqual(["x", "active", "y"]);
  });
});
