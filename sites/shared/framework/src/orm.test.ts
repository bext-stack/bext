// Tests for the ORM + migration runner, exercised against a REAL SQLite
// (bun:sqlite) through the pluggable Executor seam — so this covers actual
// SQL execution, not just string building.

import { describe, expect, test, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { defineModel, type Executor } from "./orm";
import { migrate, rollback, migrationStatus, createTable, dropTable } from "./migrate";

// A bun:sqlite-backed executor. In production the identical code uses the
// native bridge executor; here we get a real DB with no bridge.
function sqliteExecutor(): { executor: Executor; db: Database } {
  const db = new Database(":memory:");
  const executor: Executor = {
    rows(text, params) {
      return db.query(text).all(...(params as any[])) as Record<string, unknown>[];
    },
    run(text, params) {
      const r = db.run(text, ...(params as any[]));
      return { changes: r.changes, lastInsertRowid: Number(r.lastInsertRowid) };
    },
  };
  return { executor, db };
}

interface Note {
  id: number;
  body: string;
  done: number;
  created_at: number;
  updated_at: number;
}

const migrations = [
  {
    id: "0001_create_notes",
    up: (db: any) =>
      db.schema.createTable("notes", (t: any) => {
        t.id();
        t.text("body").notNull();
        t.integer("done").notNull().default(0);
        t.timestamps();
      }),
    down: (db: any) => db.schema.dropTable("notes"),
  },
];

describe("schema builder emits correct DDL", () => {
  test("createTable / dropTable", () => {
    const ddl = createTable("users", (t) => {
      t.id();
      t.text("email").notNull().unique();
      t.integer("age");
      t.integer("org_id").references("orgs");
      t.timestamps();
    });
    expect(ddl).toContain('"id" INTEGER PRIMARY KEY AUTOINCREMENT');
    expect(ddl).toContain('"email" TEXT NOT NULL UNIQUE');
    expect(ddl).toContain('"org_id" INTEGER REFERENCES "orgs"("id")');
    expect(ddl).toContain('"created_at" INTEGER NOT NULL');
    expect(dropTable("users")).toBe('DROP TABLE IF EXISTS "users"');
  });
});

describe("migration runner", () => {
  test("applies pending, is idempotent, tracks in ledger, rolls back", () => {
    const { executor, db } = sqliteExecutor();
    const first = migrate({ executor }, migrations);
    expect(first.applied).toEqual(["0001_create_notes"]);

    // idempotent — second run applies nothing
    const second = migrate({ executor }, migrations);
    expect(second.applied).toEqual([]);
    expect(second.skipped).toEqual(["0001_create_notes"]);

    // ledger + real table exist
    expect(db.query("SELECT count(*) AS n FROM _bext_migrations").get()).toEqual({ n: 1 });
    expect(migrationStatus({ executor }, migrations)[0].applied).toBe(true);

    // rollback removes the table + the ledger row
    const rb = rollback({ executor }, migrations, 1);
    expect(rb.rolledBack).toEqual(["0001_create_notes"]);
    expect(migrationStatus({ executor }, migrations)[0].applied).toBe(false);
  });

  test("runs multiple migrations in id order", () => {
    const { executor, db } = sqliteExecutor();
    const order: string[] = [];
    const many = [
      { id: "0002_b", up: () => order.push("b") },
      { id: "0001_a", up: () => order.push("a") },
      { id: "0003_c", up: () => order.push("c") },
    ];
    migrate({ executor }, many);
    expect(order).toEqual(["a", "b", "c"]); // sorted by id, not array order
  });
});

describe("model CRUD + query builder over real SQLite", () => {
  let executor: Executor;
  let Notes: ReturnType<typeof defineModel<Note>>;

  beforeEach(() => {
    executor = sqliteExecutor().executor;
    migrate({ executor }, migrations);
    Notes = defineModel<Note>({ table: "notes", executor, timestamps: true });
  });

  test("create returns the inserted row with id + timestamps", () => {
    const n = Notes.create({ body: "hello" });
    expect(n.id).toBe(1);
    expect(n.body).toBe("hello");
    expect(typeof n.created_at).toBe("number");
    expect(n.done).toBe(0); // column default
  });

  test("find / all / count", () => {
    Notes.create({ body: "a" });
    Notes.create({ body: "b" });
    Notes.create({ body: "c" });
    expect(Notes.count()).toBe(3);
    expect(Notes.find(2)!.body).toBe("b");
    expect(Notes.find(999)).toBeNull();
    expect(Notes.all().length).toBe(3);
  });

  test("query builder: where / orderBy / limit, injection-safe", () => {
    Notes.create({ body: "apple" });
    Notes.create({ body: "banana" });
    Notes.create({ body: "avocado" });
    const a = Notes.where("body", "like", "a%").orderBy("body", "desc").all();
    expect(a.map((n) => n.body)).toEqual(["avocado", "apple"]);

    // a malicious value stays a bound param, never SQL
    const evil = "'; DROP TABLE notes; --";
    expect(Notes.where("body", "=", evil).all()).toEqual([]);
    expect(Notes.count()).toBe(3); // table intact
  });

  test("update / delete by primary key", () => {
    const n = Notes.create({ body: "draft" });
    const before = n.updated_at;
    const changed = Notes.update(n.id, { body: "final", done: 1 });
    expect(changed).toBe(1);
    const reread = Notes.find(n.id)!;
    expect(reread.body).toBe("final");
    expect(reread.done).toBe(1);
    expect(reread.updated_at).toBeGreaterThanOrEqual(before);

    expect(Notes.delete(n.id)).toBe(1);
    expect(Notes.find(n.id)).toBeNull();
  });

  test("whereIn + bulk update/delete", () => {
    Notes.create({ body: "x" });
    Notes.create({ body: "y" });
    Notes.create({ body: "z" });
    expect(Notes.query().whereIn("id", [1, 3]).all().length).toBe(2);
    const marked = Notes.query().whereIn("id", [1, 2]).update({ done: 1 });
    expect(marked).toBe(2);
    expect(Notes.where("done", "=", 1).count()).toBe(2);
    expect(Notes.query().whereIn("id", []).all()).toEqual([]); // empty IN matches nothing
  });
});
