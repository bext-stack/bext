import { afterEach, beforeEach, expect, test } from "bun:test";
import { MountError, mount, mountFs } from "./mounts";

// In-memory stand-in for /__bext/sdk/mount/<name>/<path>, same wire shape.
const realFetch = globalThis.fetch;
let files: Map<string, Uint8Array>;
let seen: string[];
beforeEach(() => {
  files = new Map();
  seen = [];
  globalThis.fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    seen.push(`${init.method} ${url.pathname}${url.search}`);
    const m = /^\/__bext\/sdk\/mount\/([^/]+)\/?(.*)$/.exec(url.pathname)!;
    const key = decodeURIComponent(m[2]);
    const op = url.searchParams.get("op");
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
    if (init.method === "PUT") {
      const body = new Uint8Array(await new Response(init.body as BodyInit).arrayBuffer());
      files.set(key, body);
      return json({ ok: true, path: key, size: body.length });
    }
    if (init.method === "DELETE") return json({ ok: true, deleted: files.delete(key) });
    if (op === "list" || !key) {
      const prefix = url.searchParams.get("prefix") ?? "";
      const all = [...files.keys()].filter((k) => k.startsWith(prefix)).sort();
      const after = url.searchParams.get("token");
      const rest = after ? all.filter((k) => k > after) : all;
      const page = rest.slice(0, 2); // tiny pages to exercise paging
      return json({
        objects: page.map((k) => ({ path: k, size: files.get(k)!.length, modified: 1 })),
        next: rest.length > 2 ? page[1] : null,
      });
    }
    if (op === "stat") {
      return files.has(key) ? json({ path: key, size: files.get(key)!.length, modified: 5 }) : json({ error: "not found" }, 404);
    }
    if (op === "url") return json({ error: "presigned URLs need an s3 mount" }, 501);
    return files.has(key) ? new Response(files.get(key) as BodyInit) : json({ error: "not found" }, 404);
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("write, read, stat, list with paging, delete", async () => {
  const up = mount("uploads", { appId: "shop" });
  expect((await up.write("docs/a b.txt", "bonjour")).size).toBe(7);
  expect(seen[0]).toBe("PUT /__bext/sdk/mount/uploads/docs/a%20b.txt");
  expect(await up.text("docs/a b.txt")).toBe("bonjour");
  await up.write("docs/b.json", JSON.stringify({ k: 1 }), { contentType: "application/json" });
  expect(seen.at(-1)).toContain("contentType=application%2Fjson");
  expect(await up.json<{ k: number }>("docs/b.json")).toEqual({ k: 1 });
  await up.write("docs/c.bin", new Uint8Array([1, 2, 3]));
  expect([...(await up.read("docs/c.bin"))]).toEqual([1, 2, 3]);
  expect((await up.stat("docs/c.bin"))?.size).toBe(3);
  expect(await up.stat("nope")).toBeNull();
  const listed: string[] = [];
  for await (const o of up.list("docs/")) listed.push(o.path);
  expect(listed).toEqual(["docs/a b.txt", "docs/b.json", "docs/c.bin"]);
  expect(await up.delete("docs/c.bin")).toBe(true);
  expect(await up.delete("docs/c.bin")).toBe(false);
  const err = await up.read("docs/c.bin").catch((e) => e);
  expect(err).toBeInstanceOf(MountError);
  expect(err.status).toBe(404);
  expect((await up.url("x").catch((e) => e)).status).toBe(501);
});

test("node:fs/promises facade", async () => {
  const fs = mountFs("uploads", { appId: "shop" });
  await fs.mkdir("notes", { recursive: true });
  await fs.writeFile("notes/a.txt", "hello");
  await fs.appendFile("notes/a.txt", " world");
  expect(await fs.readFile("notes/a.txt", "utf8")).toBe("hello world");
  expect(await fs.readFile("notes/a.txt")).toBeInstanceOf(Uint8Array);
  await fs.writeFile("notes/sub/deep.txt", "x");
  await fs.writeFile("top.txt", "t");
  expect(await fs.readdir("notes")).toEqual(["a.txt", "sub"]);
  expect(await fs.readdir("")).toEqual(["notes", "top.txt"]);
  expect((await fs.stat("notes/a.txt")).isFile()).toBe(true);
  expect((await fs.stat("notes")).isDirectory()).toBe(true);
  await expect(fs.stat("missing")).rejects.toMatchObject({ code: "ENOENT" });
  await expect(fs.readFile("missing.txt")).rejects.toMatchObject({ code: "ENOENT" });
  await expect(fs.readdir("missing")).rejects.toMatchObject({ code: "ENOENT" });
  await fs.rename("top.txt", "moved.txt");
  expect(await fs.readFile("moved.txt", "utf8")).toBe("t");
  await expect(fs.unlink("top.txt")).rejects.toMatchObject({ code: "ENOENT" });
  await fs.rm("notes", { recursive: true });
  expect(await fs.readdir("")).toEqual(["moved.txt"]);
});
