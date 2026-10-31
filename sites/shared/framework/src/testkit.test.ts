// Tests for the testkit — and a worked example of testing a route with it.

import { describe, expect, test } from "bun:test";
import { defineFactory, cycle, formData, testRoute } from "./testkit";
import { v, validate, errorsByField } from "./validation";

// ── factories ──────────────────────────────────────────────────────────────

interface User {
  id: string;
  email: string;
  role: "admin" | "member";
  active: boolean;
}

const userFactory = defineFactory<User>((n) => ({
  id: `u${n}`,
  email: `user${n}@example.com`,
  role: cycle("admin", "member")(n) as "admin" | "member",
  active: true,
}));

describe("factories", () => {
  test("make advances the sequence and applies overrides", () => {
    userFactory.reset();
    const a = userFactory.make();
    const b = userFactory.make({ role: "admin" });
    expect(a).toEqual({ id: "u0", email: "user0@example.com", role: "admin", active: true });
    expect(b).toEqual({ id: "u1", email: "user1@example.com", role: "admin", active: true }); // override wins
  });

  test("makeMany builds n with unique seeded fields + per-index overrides", () => {
    userFactory.reset();
    const users = userFactory.makeMany(3, (i) => ({ active: i !== 1 }));
    expect(users.map((u) => u.id)).toEqual(["u0", "u1", "u2"]);
    expect(users.map((u) => u.email)).toEqual(["user0@example.com", "user1@example.com", "user2@example.com"]);
    expect(users.map((u) => u.active)).toEqual([true, false, true]);
    expect(users.map((u) => u.role)).toEqual(["admin", "member", "admin"]); // cycled
  });

  test("state derives a variant factory", () => {
    const adminFactory = userFactory.state(() => ({ role: "admin" }));
    expect(adminFactory.makeMany(2).every((u) => u.role === "admin")).toBe(true);
  });

  test("cycle wraps by index", () => {
    const pick = cycle("a", "b", "c");
    expect([0, 1, 2, 3, 4].map(pick)).toEqual(["a", "b", "c", "a", "b"]);
  });
});

// ── route test client (worked example) ───────────────────────────────────────

// A sample PRISM route: a signup with a loader + a validating action.
const Signup = v.object({
  email: v.string().trim().email("bad email"),
  age: v.number().min(18, "must be 18+"),
});
const signupRoute = {
  async loader({ request }: { request: Request }) {
    return { ref: new URL(request.url).searchParams.get("ref") };
  },
  async action({ request }: { request: Request }) {
    const r = await validate(request, Signup);
    if (!r.ok) return { ok: false as const, errors: errorsByField(r.errors) };
    return { ok: true as const, user: r.data };
  },
};

describe("testRoute", () => {
  const route = testRoute(signupRoute);

  test("get() calls the loader with query params", async () => {
    expect(await route.get({ ref: "promo" })).toEqual({ ref: "promo" });
    expect(await route.get()).toEqual({ ref: null });
  });

  test("post() calls the action with a form body — invalid input", async () => {
    const res = (await route.post({ email: "nope", age: "12" })) as any;
    expect(res.ok).toBe(false);
    expect(res.errors.email).toBe("bad email");
    expect(res.errors.age).toBe("must be 18+");
  });

  test("post() — valid input yields typed, coerced data", async () => {
    const res = (await route.post({ email: "ada@example.com", age: "27" })) as any;
    expect(res.ok).toBe(true);
    expect(res.user).toEqual({ email: "ada@example.com", age: 27 });
  });

  test("postJson() works too", async () => {
    const res = (await route.postJson({ email: "x@y.co", age: 40 })) as any;
    expect(res.ok).toBe(true);
  });

  test("a factory feeds the action input", async () => {
    const payload = defineFactory((n) => ({ email: `dev${n}@x.co`, age: "30" })).make();
    const res = (await route.post(payload)) as any;
    expect(res.ok).toBe(true);
    expect(res.user.email).toBe("dev0@x.co");
  });

  test("formData helper builds repeated fields", () => {
    const fd = formData({ tag: ["a", "b"], name: "x" });
    expect(fd.getAll("tag")).toEqual(["a", "b"]);
    expect(fd.get("name")).toBe("x");
  });

  test("calling a missing handler throws a clear error", async () => {
     expect(testRoute({}).post({})).rejects.toThrow(/no `action`/);
  });
});
