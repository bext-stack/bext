// Tests for the validation primitive. Pure — no bridge/native needed
// (it's dependency-free schema logic, like sql.ts).

import { describe, expect, test } from "bun:test";
import {
  v,
  validate,
  validated,
  errorsByField,
  errorsByFieldAll,
  formToObject,
  ValidationError,
  type Infer,
} from "./validation";

const Signup = v.object({
  email: v.string().trim().nonempty("Email required").email("Looks malformed"),
  username: v.string().trim().min(3, "Min 3").regex(/^[a-z0-9_]+$/i, "letters, digits, _ only"),
  age: v.number().int().min(13, "13+").max(120, "120 max"),
});
type Signup = Infer<typeof Signup>;

describe("scalars & coercion", () => {
  test("string trims then checks; number coerces from a numeric string", () => {
    const r = Signup.safeParse({ email: "  a@b.co ", username: "benf", age: "27" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      const data: Signup = r.data;
      expect(data).toEqual({ email: "a@b.co", username: "benf", age: 27 });
      expect(typeof data.age).toBe("number"); // coerced, not "27"
    }
  });

  test("boolean has checkbox semantics (absent=false, 'on'=true)", () => {
    const T = v.object({ subscribe: v.boolean(), terms: v.boolean() });
    const r = T.safeParse({ terms: "on" }); // subscribe absent
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data).toEqual({ subscribe: false, terms: true });
  });

  test("required/invalid messages are overridable (for i18n)", () => {
    const T = v.object({
      name: v.string({ required: "Nom requis" }).nonempty("Nom requis"),
      age: v.number({ required: "Âge requis", invalid: "Doit être un nombre" }),
    });
    const r = T.safeParse({ age: "abc" }); // name absent, age not numeric
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const byField = errorsByField(r.errors);
      expect(byField.name).toBe("Nom requis");
      expect(byField.age).toBe("Doit être un nombre");
    }
  });

  test("enum & literal", () => {
    const Role = v.enum(["admin", "member"] as const);
    expect(Role.safeParse("member").ok).toBe(true);
    expect(Role.safeParse("root").ok).toBe(false);
    expect(v.literal("v2").safeParse("v1").ok).toBe(false);
  });
});

describe("multi-error collection (the core promise)", () => {
  test("every invalid field reports in ONE pass, keyed by field name", () => {
    const r = Signup.safeParse({ email: "nope", username: "ab", age: "12" });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const byField = errorsByField(r.errors);
      expect(byField.email).toBe("Looks malformed");
      expect(byField.username).toBe("Min 3");
      expect(byField.age).toBe("13+");
      expect(Object.keys(byField).sort()).toEqual(["age", "email", "username"]);
    }
  });

  test("within a field, checks short-circuit at the first failure (required THEN format)", () => {
    const r = Signup.safeParse({ email: "", username: "ok_name", age: "20" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(errorsByField(r.errors).email).toBe("Email required"); // not "Looks malformed"
  });

  test("errorsByFieldAll surfaces every failing check for a field, in declared order", () => {
    const T = v.object({ x: v.string().min(5, "too short").regex(/^[a-z]+$/, "letters only") });
    const r = T.safeParse({ x: "b1" }); // too short AND has a digit
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(errorsByFieldAll(r.errors).x).toEqual(["too short", "letters only"]);
      expect(errorsByField(r.errors).x).toBe("too short"); // first, for single-message UIs
    }
  });
});

describe("optional / default / nullable / transform", () => {
  test("optional makes a missing key valid & omits it", () => {
    const T = v.object({ name: v.string(), nickname: v.string().optional() });
    const r = T.safeParse({ name: "x" });
    expect(r.ok).toBe(true);
    if (r.ok) expect("nickname" in r.data).toBe(false);
  });

  test("default fills an absent field", () => {
    const T = v.object({ page: v.number().default(1) });
    const r = T.safeParse({});
    if (r.ok) expect(r.data.page).toBe(1);
  });

  test("transform maps the validated value", () => {
    const Upper = v.string().transform((s) => s.toUpperCase());
    expect(Upper.parse("hi")).toBe("HI");
  });

  test("partial() makes every field optional", () => {
    const r = Signup.partial().safeParse({ username: "solo" });
    expect(r.ok).toBe(true);
  });
});

describe("parse throws, safeParse doesn't", () => {
  test("parse throws ValidationError carrying the field errors", () => {
    try {
      Signup.parse({ email: "x", username: "y", age: "z" });
      throw new Error("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(ValidationError);
      expect((e as ValidationError).errors.length).toBe(3);
    }
  });
});

describe("nested objects & arrays report dotted/bracketed paths", () => {
  test("paths compose", () => {
    const T = v.object({
      user: v.object({ email: v.string().email() }),
      tags: v.array(v.string().min(2)),
    });
    const r = T.safeParse({ user: { email: "bad" }, tags: ["ok", "x"] });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const paths = r.errors.map((e) => e.path).sort();
      expect(paths).toEqual(["tags[1]", "user.email"]);
    }
  });
});

describe("FormData / Request integration", () => {
  test("formToObject collapses repeated keys into arrays", () => {
    const fd = new FormData();
    fd.append("tag", "a");
    fd.append("tag", "b");
    fd.append("email", "a@b.co");
    expect(formToObject(fd)).toEqual({ tag: ["a", "b"], email: "a@b.co" });
  });

  test("validate() reads a form-encoded Request end-to-end", async () => {
    const body = new URLSearchParams({ email: "a@b.co", username: "benf", age: "27" }).toString();
    const req = new Request("https://x/y", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    const r = await validate(req, Signup);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.age).toBe(27);
  });

  test("validate() reads a JSON Request", async () => {
    const req = new Request("https://x/y", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "a@b.co", username: "benf", age: 27 }),
    });
    const r = await validate(req, Signup);
    expect(r.ok).toBe(true);
  });

  test("validated() wrapper: failure short-circuits, success runs handler with typed data", async () => {
    let handled: Signup | null = null;
    const action = validated(Signup, async (data) => {
      handled = data;
      return { ok: true as const };
    });

    const bad = new Request("https://x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "no", username: "a", age: "5" }),
    });
    const badOut = (await action({ request: bad })) as any;
    expect(badOut.ok).toBe(false);
    expect(Object.keys(badOut.errors).sort()).toEqual(["age", "email", "username"]);
    expect(badOut.values.username).toBe("a"); // typed-back for re-render
    expect(handled).toBeNull();

    const good = new Request("https://x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "a@b.co", username: "benf", age: 27 }),
    });
    const goodOut = (await action({ request: good })) as any;
    expect(goodOut.ok).toBe(true);
    expect(handled!).toEqual({ email: "a@b.co", username: "benf", age: 27 });
  });
});
