/**
 * Compile-time type proofs for CON-03 (`defineLoader`, `PageProps`,
 * Standard Schema v1 `params` / `searchParams`, and `defineAction`).
 *
 * Checked by `tsc --noEmit` / `tsrs -p tsconfig.json`. Every `@ts-expect-error`
 * directive fails compilation (TS2578) if the annotated line does NOT produce
 * a genuine type error.
 */

import {
  defineLoader,
  defineAction,
  actionOk,
  actionErr,
  s,
  type PageProps,
  type LoaderData,
  type LoaderParams,
  type LoaderSearchParams,
  type ActionData,
  type ActionResult,
  type StandardSchemaV1,
} from "./loader";

type Assert<T extends true> = T;
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2)
    ? true
    : false;

// ─── 1. Third-party Standard Schema v1 (Zod / Valibot / ArkType shape) ──────

declare const externalParamsSchema: StandardSchemaV1<
  { org: string; projectId: string },
  { org: string; projectId: number }
>;

export const externalLoader = defineLoader({
  params: externalParamsSchema,
  load: async ({ params }) => {
    const _org: string = params.org;
    const _pid: number = params.projectId;
    return { org: _org, projectId: _pid, active: true };
  },
});

type _CheckExternalParams = Assert<
  Equal<LoaderParams<typeof externalLoader>, { org: string; projectId: number }>
>;
type _CheckExternalData = Assert<
  Equal<
    LoaderData<typeof externalLoader>,
    { org: string; projectId: number; active: boolean }
  >
>;

// ─── 2. End-to-end typed page: defineLoader + defineAction + PageProps ──────

export const projectLoader = defineLoader({
  params: s.object({
    id: s.number({ int: true, min: 1 }),
    slug: s.string({ nonempty: true }),
  }),
  searchParams: s.object({
    tab: s.optional(s.enum(["overview", "activity", "settings"] as const)),
    page: s.default(s.number({ int: true, min: 1 }), 1),
    verbose: s.optional(s.boolean()),
  }),
  load: async ({ params, searchParams, request }) => {
    if (!request.headers.get("authorization")) {
      return new Response(null, { status: 302, headers: { location: "/login" } });
    }
    return {
      project: {
        id: params.id,
        slug: params.slug,
        title: `Project ${params.slug}`,
      },
      activeTab: searchParams.tab ?? ("overview" as const),
      pageNumber: searchParams.page,
      verbose: Boolean(searchParams.verbose),
    };
  },
});

export const projectAction = defineAction({
  params: s.object({ id: s.number({ int: true }) }),
  input: s.object({
    title: s.string({ nonempty: true }),
    archived: s.optional(s.boolean()),
  }),
  handle: async ({ params, input }): Promise<ActionResult<{ updatedId: number; title: string }, "FORBIDDEN" | "NOT_FOUND"> | Response> => {
    if (params.id === 0) {
      return actionErr("NOT_FOUND", 404);
    }
    if (input.title === "redirect") {
      return new Response(null, { status: 303, headers: { location: "/projects" } });
    }
    return actionOk({ updatedId: params.id, title: input.title });
  },
});

// Verify Response is excluded from LoaderData and ActionData
type _CheckLoaderDataExcludesResponse = Assert<
  Equal<
    LoaderData<typeof projectLoader>,
    {
      project: { id: number; slug: string; title: string };
      activeTab: "overview" | "activity" | "settings";
      pageNumber: number;
      verbose: boolean;
    }
  >
>;

type _CheckLoaderParams = Assert<
  Equal<LoaderParams<typeof projectLoader>, { id: number; slug: string }>
>;

type _CheckLoaderSearchParams = Assert<
  Equal<
    LoaderSearchParams<typeof projectLoader>,
    {
      tab?: "overview" | "activity" | "settings" | undefined;
      page: number;
      verbose?: boolean | undefined;
    }
  >
>;

type ProjectPageProps = PageProps<typeof projectLoader, typeof projectAction>;

export function ProjectPage({
  data,
  params,
  searchParams,
  actionData,
}: ProjectPageProps) {
  // Valid strongly-typed reads
  const title: string = data.project.title;
  const id: number = params.id;
  const slug: string = params.slug;
  const page: number = searchParams.page;
  const tab: "overview" | "activity" | "settings" | undefined = searchParams.tab;

  let banner: string | null = null;
  if (actionData) {
    if (actionData.ok) {
      const updatedId: number = actionData.data.updatedId;
      banner = `Updated #${updatedId}: ${actionData.data.title}`;
      // @ts-expect-error `error` does not exist on the `ok: true` branch
      void actionData.error;
    } else {
      const errMsg: string = actionData.error;
      banner = `Error (${actionData.status ?? 400}): ${errMsg}`;
      // @ts-expect-error `data` does not exist on the `ok: false` branch
      void actionData.data;
    }

    // @ts-expect-error cannot access `data` on unnarrowed `actionData`
    void actionData.data;
  }

  // ── Negative compile-time assertions (must error!) ──

  // @ts-expect-error non-existent field on loader data
  void data.nonExistentField;

  // @ts-expect-error wrong type for data.project.id (number, not string)
  const _badProjectId: string = data.project.id;

  // @ts-expect-error wrong type for validated params.id (number, not string)
  const _badParamId: string = params.id;

  // @ts-expect-error non-existent route param
  void params.unknownParam;

  // @ts-expect-error invalid enum literal on searchParams.tab
  const _badTab: "invalid-tab" | undefined = searchParams.tab;

  // @ts-expect-error wrong type for defaulted searchParams.page (number, not string)
  const _badPage: string = searchParams.page;

  void [_badProjectId, _badParamId, _badTab, _badPage, id, slug, page, tab];

  return (
    <main data-project-id={String(id)}>
      <h1>{title}</h1>
      <p>
        Tab: {data.activeTab} — Page {page}
      </p>
      {banner ? <div class="banner">{banner}</div> : null}
    </main>
  );
}

// ─── 3. Concise defineLoader & plain loader compatibility ───────────────────

export const conciseLoader = defineLoader(async ({ params }) => ({
  greeting: `Hello ${params.name ?? "world"}`,
}));

export function ConcisePage({ data, params, actionData }: PageProps<typeof conciseLoader>) {
  const g: string = data.greeting;
  const p: Record<string, string> = params;
  const a: undefined = actionData;
  // @ts-expect-error non-existent property on concise loader data
  void data.missing;
  void [g, p, a];
  return <p>{data.greeting}</p>;
}

export async function plainAsyncLoader() {
  if (Math.random() < 0) {
    return new Response("gone", { status: 410 });
  }
  return { count: 42 };
}

type _CheckPlainLoaderData = Assert<
  Equal<LoaderData<typeof plainAsyncLoader>, { count: number }>
>;

export function PlainPage({ data }: PageProps<typeof plainAsyncLoader>) {
  const c: number = data.count;
  // @ts-expect-error non-existent property on plain loader data
  void data.nope;
  void c;
  return <span>{data.count}</span>;
}

// ─── 4. Action-only & searchParams-only overloads ───────────────────────────

export const searchOnlyLoader = defineLoader({
  searchParams: s.object({ q: s.optional(s.string()) }),
  load: ({ searchParams }) => ({ query: searchParams.q ?? "" }),
});

type _CheckSearchOnly = Assert<
  Equal<LoaderSearchParams<typeof searchOnlyLoader>, { q?: string | undefined }>
>;

export const formOnlyAction = defineAction({
  formData: s.object({ email: s.string({ nonempty: true }) }),
  handle: async ({ input }) => actionOk({ subscribed: input.email }),
});

type _CheckFormActionData = Assert<
  Equal<
    ActionData<typeof formOnlyAction>,
    | { readonly ok: true; readonly data: { subscribed: string } }
    | {
        readonly ok: false;
        readonly error: string;
        readonly status?: number;
        readonly issues?: ReadonlyArray<{ readonly path: string; readonly message: string }>;
      }
  >
>;

// Prevent unused-type lint warnings
export type _TypeProofBundle = [
  _CheckExternalParams,
  _CheckExternalData,
  _CheckLoaderDataExcludesResponse,
  _CheckLoaderParams,
  _CheckLoaderSearchParams,
  _CheckPlainLoaderData,
  _CheckSearchOnly,
  _CheckFormActionData,
];
