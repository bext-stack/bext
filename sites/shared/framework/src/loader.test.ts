import { describe, expect, test } from "bun:test";
import {
  defineLoader,
  defineAction,
  actionOk,
  actionErr,
  isActionOk,
  isActionErr,
  LoaderValidationError,
  isStandardSchema,
  validateStandardSchema,
  formatStandardIssues,
  extractSearchParams,
  s,
  type StandardSchemaV1,
  type PageProps,
} from "./loader";
import { runRoute } from "./prism-runtime";
import { h } from "./jsx";

// ─── Standard Schema v1 & built-in `s.*` helpers ────────────────────────────

describe("Standard Schema v1 & built-in s.* builders", () => {
  test("built-in schemas expose ~standard v1 interface", () => {
    const schema = s.object({ id: s.number({ int: true }) });
    expect(isStandardSchema(schema)).toBe(true);
    expect(schema["~standard"].version).toBe(1);
    expect(schema["~standard"].vendor).toBe("bext-framework");
    expect(isStandardSchema(null)).toBe(false);
    expect(isStandardSchema({})).toBe(false);
    expect(isStandardSchema({ "~standard": { version: 2, validate: () => ({}) } })).toBe(false);
  });

  test("s.string supports trim, nonempty, min, max, pattern", async () => {
    const slug = s.string({ trim: true, nonempty: true, min: 3, max: 12, pattern: /^[a-z0-9-]+$/ });
    expect(await validateStandardSchema(slug, "  my-slug  ")).toEqual({ value: "my-slug" });

    const tooShort = await validateStandardSchema(slug, "ab");
    expect(tooShort.issues?.length).toBe(1);

    const badChars = await validateStandardSchema(slug, "BAD_SLUG");
    expect(badChars.issues?.length).toBe(1);

    const wrongType = await validateStandardSchema(slug, 123);
    expect(wrongType.issues?.[0]?.message).toBe("Expected a string");
  });

  test("s.number coerces numeric strings and validates int/min/max", async () => {
    const page = s.number({ int: true, min: 1, max: 100 });
    expect(await validateStandardSchema(page, "42")).toEqual({ value: 42 });
    expect(await validateStandardSchema(page, 7)).toEqual({ value: 7 });

    expect((await validateStandardSchema(page, "")).issues?.length).toBe(1);
    expect((await validateStandardSchema(page, "abc")).issues?.length).toBe(1);
    expect((await validateStandardSchema(page, "3.14")).issues?.length).toBe(1);
    expect((await validateStandardSchema(page, "0")).issues?.length).toBe(1);
    expect((await validateStandardSchema(page, "101")).issues?.length).toBe(1);

    const strictNum = s.number({ coerce: false });
    expect((await validateStandardSchema(strictNum, "42")).issues?.length).toBe(1);
    expect(await validateStandardSchema(strictNum, 42)).toEqual({ value: 42 });
  });

  test("s.boolean coerces query/form truthy and falsy strings", async () => {
    const flag = s.boolean();
    for (const v of [true, "true", "TRUE", "1", "on", "yes"]) {
      expect(await validateStandardSchema(flag, v)).toEqual({ value: true });
    }
    for (const v of [false, "false", "0", "off", "no"]) {
      expect(await validateStandardSchema(flag, v)).toEqual({ value: false });
    }
    expect((await validateStandardSchema(flag, "maybe")).issues?.length).toBe(1);
  });

  test("s.enum, s.literal, s.optional, s.nullable, s.default, refine, transform", async () => {
    const tab = s.enum(["overview", "activity"] as const).default("overview");
    expect(await validateStandardSchema(tab, undefined)).toEqual({ value: "overview" });
    expect(await validateStandardSchema(tab, "activity")).toEqual({ value: "activity" });
    expect((await validateStandardSchema(tab, "other")).issues?.length).toBe(1);

    const lit = s.literal("v1");
    expect(await validateStandardSchema(lit, "v1")).toEqual({ value: "v1" });
    expect((await validateStandardSchema(lit, "v2")).issues?.length).toBe(1);

    const opt = s.optional(s.number());
    expect(await validateStandardSchema(opt, undefined)).toEqual({ value: undefined });
    expect(await validateStandardSchema(opt, "5")).toEqual({ value: 5 });

    const nul = s.nullable(s.string());
    expect(await validateStandardSchema(nul, null)).toEqual({ value: null });

    const refined = s.number().refine((n) => n % 2 === 0, "Must be even").transform((n) => n * 10);
    expect(await validateStandardSchema(refined, "4")).toEqual({ value: 40 });
    expect((await validateStandardSchema(refined, "3")).issues?.[0]?.message).toBe("Must be even");
  });

  test("s.array coerces single value and validates elements with indexed paths", async () => {
    const tags = s.array(s.string({ min: 2 }));
    expect(await validateStandardSchema(tags, "news")).toEqual({ value: ["news"] });
    expect(await validateStandardSchema(tags, ["news", "tech"])).toEqual({
      value: ["news", "tech"],
    });

    const bad = await validateStandardSchema(tags, ["ok", "x"]);
    expect(bad.issues).toBeDefined();
    expect(formatStandardIssues(bad.issues!)).toEqual([
      { path: "[1]", message: "Must be at least 2 characters" },
    ]);
  });

  test("s.object collects multi-field nested issues and supports async sub-schemas", async () => {
    const asyncExternalSchema: StandardSchemaV1<string, string> = {
      "~standard": {
        version: 1,
        vendor: "third-party-mock",
        async validate(value) {
          if (typeof value === "string" && value.startsWith("org_")) {
            return { value: value.toUpperCase() };
          }
          return {
            issues: [{ message: "Must start with org_", path: [{ key: "prefix" }] }],
          };
        },
      },
    };

    const schema = s.object({
      org: asyncExternalSchema,
      limit: s.number({ int: true, min: 1 }),
    });

    const ok = await validateStandardSchema(schema, { org: "org_abc", limit: "25" });
    expect(ok).toEqual({ value: { org: "ORG_ABC", limit: 25 } });

    const bad = await validateStandardSchema(schema, { org: "bad", limit: "nope" });
    expect(bad.issues).toBeDefined();
    expect(formatStandardIssues(bad.issues!)).toEqual([
      { path: "org.prefix", message: "Must start with org_" },
      { path: "limit", message: "Expected a number" },
    ]);
  });

  test("extractSearchParams handles single and repeated query parameters", () => {
    expect(
      extractSearchParams("https://example.com/search?q=prism&tag=a&tag=b"),
    ).toEqual({ q: "prism", tag: ["a", "b"] });
  });
});

// ─── defineLoader ───────────────────────────────────────────────────────────

describe("defineLoader", () => {
  test("concise form passes request, url, params, searchParams", async () => {
    const loader = defineLoader(async ({ params, searchParams, url }) => ({
      slug: params.slug,
      q: searchParams.q,
      pathname: url.pathname,
    }));

    const data = await loader({
      request: new Request("https://bext.dev/posts/hello?q=world"),
      params: { slug: "hello" },
    });

    expect(data).toEqual({ slug: "hello", q: "world", pathname: "/posts/hello" });
  });

  test("validates params & searchParams with Standard Schema and coerces types", async () => {
    const loader = defineLoader({
      params: s.object({ id: s.number({ int: true, min: 1 }) }),
      searchParams: s.object({
        tab: s.optional(s.enum(["info", "logs"] as const)),
        page: s.default(s.number({ int: true, min: 1 }), 1),
      }),
      load: async ({ params, searchParams }) => ({
        id: params.id,
        tab: searchParams.tab ?? "info",
        page: searchParams.page,
      }),
    });

    const res = await loader({
      request: new Request("https://bext.dev/items/99?tab=logs&page=3"),
      params: { id: "99" },
    });

    expect(res).toEqual({ id: 99, tab: "logs", page: 3 });
  });

  test("returns HTTP 400 JSON Response on invalid params without invoking load", async () => {
    let called = false;
    const loader = defineLoader({
      params: s.object({ id: s.number({ int: true, min: 1 }) }),
      load: async ({ params }) => {
        called = true;
        return { id: params.id };
      },
    });

    const res = await loader({
      request: new Request("https://bext.dev/items/not-a-number"),
      params: { id: "not-a-number" },
    });

    expect(called).toBe(false);
    expect(res).toBeInstanceOf(Response);
    const response = res as Response;
    expect(response.status).toBe(400);
    const body = (await response.json()) as {
      ok: boolean;
      target: string;
      issues: Array<{ path: string; message: string }>;
    };
    expect(body.ok).toBe(false);
    expect(body.target).toBe("params");
    expect(body.issues).toEqual([{ path: "id", message: "Expected a number" }]);
  });

  test("returns HTTP 400 JSON Response on invalid searchParams and supports custom onValidationError", async () => {
    const loader = defineLoader({
      searchParams: s.object({ sort: s.enum(["asc", "desc"] as const) }),
      load: async ({ searchParams }) => ({ sort: searchParams.sort }),
      onValidationError: (err) => {
        expect(err).toBeInstanceOf(LoaderValidationError);
        expect(err.target).toBe("searchParams");
        expect(err.status).toBe(400);
        return new Response("bad query", { status: 422 });
      },
    });

    const res = await loader({
      request: new Request("https://bext.dev/list?sort=sideways"),
      params: {},
    });

    expect(res).toBeInstanceOf(Response);
    expect((res as Response).status).toBe(422);
    expect(await (res as Response).text()).toBe("bad query");
  });

  test("passes through returned Response (302 redirect / 404)", async () => {
    const loader = defineLoader(async ({ request }) => {
      if (!request.headers.get("cookie")) {
        return new Response(null, { status: 302, headers: { location: "/login" } });
      }
      return { user: "ada" };
    });

    const redirectRes = await loader({
      request: new Request("https://bext.dev/account"),
      params: {},
    });
    expect(redirectRes).toBeInstanceOf(Response);
    expect((redirectRes as Response).status).toBe(302);
    expect((redirectRes as Response).headers.get("location")).toBe("/login");

    const okData = await loader({
      request: new Request("https://bext.dev/account", { headers: { cookie: "sid=1" } }),
      params: {},
    });
    expect(okData).toEqual({ user: "ada" });
  });

  test("accepts third-party ~standard validator directly", async () => {
    const thirdPartySchema: StandardSchemaV1<unknown, { tenant: string }> = {
      "~standard": {
        version: 1,
        vendor: "zod-compatible-mock",
        validate(val) {
          const rec = val as Record<string, unknown>;
          if (typeof rec?.tenant === "string" && rec.tenant.length >= 2) {
            return { value: { tenant: rec.tenant.toLowerCase() } };
          }
          return { issues: [{ message: "Invalid tenant", path: ["tenant"] }] };
        },
      },
    };

    const loader = defineLoader({
      params: thirdPartySchema,
      load: ({ params }) => ({ tenant: params.tenant }),
    });

    expect(
      await loader({
        request: new Request("https://bext.dev/t/ACME"),
        params: { tenant: "ACME" },
      }),
    ).toEqual({ tenant: "acme" });

    const bad = await loader({
      request: new Request("https://bext.dev/t/x"),
      params: { tenant: "x" },
    });
    expect(bad).toBeInstanceOf(Response);
    expect((bad as Response).status).toBe(400);
  });
});

// ─── defineAction & ActionResult ────────────────────────────────────────────

describe("defineAction & ActionResult", () => {
  test("actionOk / actionErr / type guards", () => {
    const ok = actionOk({ id: 1 });
    const err = actionErr("Forbidden", 403);
    expect(isActionOk(ok)).toBe(true);
    expect(isActionErr(ok)).toBe(false);
    expect(isActionErr(err)).toBe(true);
    expect(isActionOk(err)).toBe(false);
    expect(err).toEqual({ ok: false, error: "Forbidden", status: 403 });
  });

  test("parses and validates JSON body", async () => {
    const action = defineAction({
      input: s.object({
        name: s.string({ trim: true, nonempty: true }),
        qty: s.number({ int: true, min: 1 }),
      }),
      handle: async ({ input }) => actionOk({ created: `${input.name} x${input.qty}` }),
    });

    const okRes = await action({
      request: new Request("https://bext.dev/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "  Widget ", qty: 3 }),
      }),
      params: {},
    });
    expect(okRes).toEqual({ ok: true, data: { created: "Widget x3" } });

    const badJson = await action({
      request: new Request("https://bext.dev/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not-json",
      }),
      params: {},
    });
    expect(badJson).toMatchObject({
      ok: false,
      status: 400,
      issues: [{ path: "", message: "Invalid JSON body" }],
    });
  });

  test("parses and validates FormData and URL-encoded bodies", async () => {
    const action = defineAction({
      formData: s.object({
        email: s.string({ trim: true, nonempty: true }),
        tags: s.array(s.string()),
        agree: s.boolean(),
      }),
      handle: async ({ input }) => actionOk(input),
    });

    const fd = new FormData();
    fd.append("email", " ada@bext.dev ");
    fd.append("tags", "news");
    fd.append("tags", "releases");
    fd.append("agree", "on");

    const fromFd = await action({
      request: new Request("https://bext.dev/subscribe", {
        method: "POST",
        body: fd,
      }),
      params: {},
    });
    expect(fromFd).toEqual({
      ok: true,
      data: { email: "ada@bext.dev", tags: ["news", "releases"], agree: true },
    });

    const fromUrlEncoded = await action({
      request: new Request("https://bext.dev/subscribe", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "email=grace@bext.dev&tags=core&agree=true",
      }),
      params: {},
    });
    expect(fromUrlEncoded).toEqual({
      ok: true,
      data: { email: "grace@bext.dev", tags: ["core"], agree: true },
    });

    const invalid = await action({
      request: new Request("https://bext.dev/subscribe", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "email=&tags=core&agree=nope",
      }),
      params: {},
    });
    expect(invalid).toMatchObject({
      ok: false,
      status: 400,
      issues: [
        { path: "email", message: "Must not be empty" },
        { path: "agree", message: "Expected a boolean" },
      ],
    });
  });
});

// ─── End-to-end PRISM runRoute integration ──────────────────────────────────

describe("end-to-end runRoute integration with defineLoader + PageProps + defineAction", () => {
  const loader = defineLoader({
    params: s.object({ id: s.number({ int: true, min: 1 }) }),
    searchParams: s.object({
      tab: s.default(s.enum(["overview", "members"] as const), "overview"),
    }),
    load: async ({ params, searchParams }) => ({
      heading: `Project #${params.id}`,
      tab: searchParams.tab,
    }),
  });

  const action = defineAction({
    params: s.object({ id: s.number({ int: true, min: 1 }) }),
    input: s.object({ note: s.string({ trim: true, nonempty: true }) }),
    handle: async ({ params, input }) =>
      actionOk({ savedFor: params.id, note: input.note }),
  });

  function ProjectPage({
    data,
    params,
    searchParams,
    actionData,
  }: PageProps<typeof loader, typeof action>) {
    const statusText = actionData
      ? actionData.ok
        ? `SAVED:${actionData.data.savedFor}:${actionData.data.note}`
        : `ERR:${actionData.status}:${actionData.issues?.[0]?.path ?? ""}`
      : "IDLE";
    return h(
      "main",
      {
        "data-id-type": typeof params.id,
        "data-tab": searchParams.tab,
      },
      h("h1", null, data.heading),
      h("p", { id: "status" }, statusText),
    );
  }

  test("GET renders page with coerced params, searchParams, and loader data", async () => {
    const res = await runRoute({
      Page: ProjectPage,
      layouts: [],
      loader,
      action,
      envelope: {
        params: { id: "42" },
        searchParams: { tab: "members" },
        request: {
          url: "https://bext.dev/projects/42?tab=members",
          method: "GET",
          headers: {},
          body: null,
        },
      },
    });

    expect(res.kind).toBe("html");
    if (res.kind === "html") {
      expect(res.body).toContain('data-id-type="number"');
      expect(res.body).toContain('data-tab="members"');
      expect(res.body).toContain("<h1>Project #42</h1>");
      expect(res.body).toContain("IDLE");
    }
  });

  test("GET with invalid params returns 400 response without rendering Page", async () => {
    const res = await runRoute({
      Page: ProjectPage,
      layouts: [],
      loader,
      action,
      envelope: {
        params: { id: "abc" },
        searchParams: {},
        request: {
          url: "https://bext.dev/projects/abc",
          method: "GET",
          headers: {},
          body: null,
        },
      },
    });

    expect(res.kind).toBe("response");
    if (res.kind === "response") {
      expect(res.status).toBe(400);
      const body = JSON.parse(res.body) as { ok: boolean; target: string };
      expect(body.ok).toBe(false);
      expect(body.target).toBe("params");
    }
  });

  test("POST passes typed actionOk and actionErr results into PageProps.actionData", async () => {
    const okRes = await runRoute({
      Page: ProjectPage,
      layouts: [],
      loader,
      action,
      envelope: {
        params: { id: "7" },
        searchParams: {},
        request: {
          url: "https://bext.dev/projects/7",
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: "note=Ship+CON-03",
        },
      },
    });
    expect(okRes.kind).toBe("html");
    if (okRes.kind === "html") {
      expect(okRes.body).toContain("SAVED:7:Ship CON-03");
    }

    const errRes = await runRoute({
      Page: ProjectPage,
      layouts: [],
      loader,
      action,
      envelope: {
        params: { id: "7" },
        searchParams: {},
        request: {
          url: "https://bext.dev/projects/7",
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: "note=   ",
        },
      },
    });
    expect(errRes.kind).toBe("html");
    if (errRes.kind === "html") {
      expect(errRes.body).toContain("ERR:400:note");
    }
  });
});
