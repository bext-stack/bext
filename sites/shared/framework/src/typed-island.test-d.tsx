/**
 * Compile-time type proofs for CLI-01 (`defineTypedIsland`, `island(def, props)`,
 * Standard Schema v1 prop inference, and negative type assertions).
 *
 * Checked by `tsc --noEmit` / `tsrs -p tsconfig.json`. Every `@ts-expect-error`
 * directive fails compilation (TS2578) if the annotated line does NOT produce
 * a genuine type error.
 */

import {
  defineTypedIsland,
  island,
  hydrateTypedIsland,
  readTypedIslandProps,
  type TypedIslandInput,
  type TypedIslandOutput,
} from "./typed-island";
import { island as barrelIsland } from "./index";
import { s, type StandardSchemaV1 } from "./loader";
import type { SafeHtml } from "./jsx";

type Assert<T extends true> = T;
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2)
    ? true
    : false;

// ─── 1. Standard Schema s.* prop inference ──────────────────────────────────

export const deployIsland = defineTypedIsland({
  id: "deploy-panel",
  props: s.object({
    endpoint: s.string({ nonempty: true }),
    busy: s.boolean(),
    locale: s.enum(["fr", "en"] as const),
    retryAfter: s.default(s.number({ int: true, min: 1 }), 15),
    note: s.optional(s.string()),
  }),
  mount(root, props) {
    const _el: HTMLElement = root;
    const _endpoint: string = props.endpoint;
    const _busy: boolean = props.busy;
    const _locale: "fr" | "en" = props.locale;
    const _retry: number = props.retryAfter;
    const _note: string | undefined = props.note;

    // @ts-expect-error non-existent prop on validated output
    void props.doesNotExist;

    // @ts-expect-error retryAfter is defaulted to number, not string
    const _badRetry: string = props.retryAfter;

    void [_el, _endpoint, _busy, _locale, _retry, _note, _badRetry];
  },
});

type _CheckOutput = Assert<
  Equal<
    TypedIslandOutput<typeof deployIsland>,
    {
      endpoint: string;
      busy: boolean;
      locale: "fr" | "en";
      retryAfter: number;
      note?: string | undefined;
    }
  >
>;

type _CheckInput = Assert<
  Equal<
    TypedIslandInput<typeof deployIsland>,
    {
      endpoint: string;
      busy: boolean | string;
      locale: "fr" | "en";
      retryAfter?: number | string | undefined;
      note?: string | undefined;
    }
  >
>;

// Valid SSR calls
const _valid1: SafeHtml = island(deployIsland, {
  endpoint: "/api/admin/next",
  busy: false,
  locale: "fr",
});
const _valid2: SafeHtml = island(deployIsland, {
  endpoint: "/api/admin/next",
  busy: true,
  locale: "en",
  retryAfter: 30,
  note: "ok",
});
const _validBarrel: SafeHtml = barrelIsland(deployIsland, {
  endpoint: "/api/admin/next",
  busy: false,
  locale: "fr",
});
const _validLegacyBarrel: string = barrelIsland("LegacyCounter", { initial: 0 }, "<span>0</span>");

// ── Negative compile-time assertions (MUST fail type-check!) ──

// @ts-expect-error wrong props shape passed to island(def, props)
island(deployIsland, { wrong: 123 });

// @ts-expect-error missing required `locale` prop
island(deployIsland, { endpoint: "/api/admin/next", busy: false });

// @ts-expect-error invalid enum literal for `locale`
island(deployIsland, { endpoint: "/api/admin/next", busy: false, locale: "de" });

// @ts-expect-error wrong type for `endpoint` (number instead of string)
island(deployIsland, { endpoint: 42, busy: false, locale: "fr" });

// @ts-expect-error barrel island() also rejects wrong props when given a TypedIslandDefinition
barrelIsland(deployIsland, { wrong: 123 });

// @ts-expect-error strict typed-island `island()` rejects raw string names
island("raw-string-not-allowed", { foo: "bar" });

// ─── 2. Third-party Standard Schema v1 with distinct input/output types ─────

declare const externalSchema: StandardSchemaV1<
  { siteId: string; revision: number },
  { siteId: string; revision: number; hydratedAt: "client" }
>;

export const externalIsland = defineTypedIsland({
  id: "external-schema-island",
  props: externalSchema,
  mount(_root, props) {
    const _h: "client" = props.hydratedAt;
    void _h;
  },
});

island(externalIsland, { siteId: "site-1", revision: 2 });

// @ts-expect-error wrong type for revision (string instead of number)
island(externalIsland, { siteId: "site-1", revision: "2" });

// ─── 3. Client hydration return types ───────────────────────────────────────

declare const someEl: Element;
const parsed = readTypedIslandProps(deployIsland, someEl);
const _parsedLocale: "fr" | "en" = parsed.locale;
// @ts-expect-error unknown property on readTypedIslandProps return type
void parsed.missingProp;

const handle = hydrateTypedIsland(deployIsland, someEl);
if (handle) {
  const _hLocale: "fr" | "en" = handle.props.locale;
  // @ts-expect-error unknown property on handle.props
  void handle.props.nope;
  void _hLocale;
}

export type _TypedIslandTypeProofs = [_CheckOutput, _CheckInput];
void [_valid1, _valid2, _validBarrel, _validLegacyBarrel, _parsedLocale];
