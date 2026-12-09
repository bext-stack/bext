// Strict JSX typings and component-authoring helpers for @bext-stack/framework.
//
// Pure compile-time: zero runtime footprint.
//
// Design:
//   • Single source of truth for the `JSX` namespace exported by default from
//     `@bext-stack/framework/jsx-runtime`, `@bext-stack/framework/jsx-dev-runtime`,
//     and `@bext-stack/framework/signals/jsx-runtime` (and mirrored into the
//     legacy global augmentation in `jsx.d.ts`).
//   • Uses PRISM's canonical HTML attribute spellings (`class`, `for`,
//     `tabindex`, `readonly`, `autocomplete`, `colspan`, `maxlength`, …) —
//     NOT React's `className` / `htmlFor`.
//   • Uses real SVG specification attribute spellings: kebab-case presentation
//     attributes (`stroke-width`, `stroke-linecap`, `stroke-linejoin`,
//     `fill-rule`, `clip-rule`, …) alongside genuinely camelCase SVG spec
//     attributes (`viewBox`, `preserveAspectRatio`, `gradientUnits`,
//     `patternUnits`, `stdDeviation`, …). React-style camelCase SVG misuse
//     (`strokeWidth`, `strokeLinecap`, `fillRule`, `clipRule`, …) is a
//     compile-time type error because neither `HTMLAttributes` nor
//     `SVGAttributes` has a permissive `[attr: string]: unknown` index.
//   • Preserves required component props via `LibraryManagedAttributes<C, P> = P`.

import type { Renderable, SafeHtml } from "./jsx";
import type { Signal } from "./signals/core";

/**
 * Props augmented with an optional `children` slot, typed as the framework's
 * `Renderable` (anything `h()` / a component returns: strings, numbers,
 * Promises, AsyncIterables, arrays, nullish/booleans).
 *
 *   function Card(props: PropsWithChildren<{ title: string }>) {
 *     return <section><h2>{props.title}</h2>{props.children}</section>;
 *   }
 */
export type PropsWithChildren<P = {}> = P & { children?: Renderable };

/**
 * A bext component: a function from props to a `Renderable`. Components may be
 * sync (return a string), async (return a Promise), or streaming (return an
 * AsyncIterable) — all three are subsumed by `Renderable`.
 *
 *   const Badge: Component<{ label: string }> = ({ label }) => <span>{label}</span>;
 */
export type Component<P = {}> = (props: P) => Renderable;

// ── Shared attribute primitives ────────────────────────────────────────

export type StyleValue =
  | string
  | Record<string, string | number | null | undefined>
  | object
  | false
  | null;

export type Booleanish = boolean | "true" | "false";
export type Numberish = number | string;
export type CrossOrigin = "anonymous" | "use-credentials" | "";
export type ReferrerPolicy =
  | ""
  | "no-referrer"
  | "no-referrer-when-downgrade"
  | "origin"
  | "origin-when-cross-origin"
  | "same-origin"
  | "strict-origin"
  | "strict-origin-when-cross-origin"
  | "unsafe-url";
export type FetchPriority = "high" | "low" | "auto";
export type AttrScalar = string | number | boolean | null | undefined;
export type EventHandlerValue = string | ((event: any) => any) | null | undefined;

/** Base extensible + JSX-runtime props shared by HTML, SVG, and custom elements. */
export interface DOMAttributes {
  children?: Renderable;
  key?: string | number | null;
  ref?: unknown;
  dangerouslySetInnerHTML?: { __html: string | SafeHtml };

  // Scoped wildcards for standard extensible web attribute namespaces and
  // event handlers. No catch-all `[attr: string]` index signature so typos
  // and camelCase SVG/React misuse are caught at compile time.
  [attr: `data-${string}`]: AttrScalar;
  [attr: `aria-${string}`]: AttrScalar;
  [attr: `hx-${string}`]: AttrScalar;
  [attr: `on${string}`]: EventHandlerValue;
}

// ── HTML Attributes ────────────────────────────────────────────────────

/** Common attributes shared by every HTML intrinsic element. Uses canonical
 *  HTML / PRISM spellings (`class`, `tabindex`, `contenteditable`, …). */
export interface HTMLAttributes extends DOMAttributes {
  // Core / global HTML attributes
  id?: string;
  class?: string | false | null;
  style?: StyleValue;
  title?: string;
  lang?: string;
  dir?: "ltr" | "rtl" | "auto" | (string & {});
  hidden?: boolean | "hidden" | "until-found" | "" | (string & {});
  tabindex?: Numberish;
  role?: string;
  slot?: string;
  draggable?: Booleanish;
  contenteditable?: boolean | "true" | "false" | "plaintext-only" | "" | (string & {});
  spellcheck?: Booleanish;
  translate?: "yes" | "no" | "" | (string & {});
  accesskey?: string;
  autocapitalize?: "off" | "none" | "on" | "sentences" | "words" | "characters" | (string & {});
  autocorrect?: "on" | "off";
  autofocus?: boolean | "";
  enterkeyhint?: "enter" | "done" | "go" | "next" | "previous" | "search" | "send" | (string & {});
  inert?: boolean | "";
  inputmode?: "none" | "text" | "tel" | "url" | "email" | "numeric" | "decimal" | "search" | (string & {});
  is?: string;
  itemid?: string;
  itemprop?: string;
  itemref?: string;
  itemscope?: boolean | "";
  itemtype?: string;
  nonce?: string;
  part?: string;
  exportparts?: string;
  popover?: boolean | "auto" | "manual" | "hint" | "";
  virtualkeyboardpolicy?: "auto" | "manual";
  writingsuggestions?: Booleanish;
  xmlns?: string;
  "xml:lang"?: string;
}

export interface AnchorHTMLAttributes extends HTMLAttributes {
  href?: string;
  target?: "_self" | "_blank" | "_parent" | "_top" | (string & {});
  rel?: string;
  download?: string | boolean;
  hreflang?: string;
  type?: string;
  referrerpolicy?: ReferrerPolicy | (string & {});
  ping?: string;
  media?: string;
  attributionsrc?: string | boolean;
  // Allowed when `<a>` is used inside an `<svg>` tree.
  "xlink:href"?: string;
  transform?: string;
}

export interface AreaHTMLAttributes extends HTMLAttributes {
  alt?: string;
  coords?: string;
  download?: string | boolean;
  href?: string;
  hreflang?: string;
  media?: string;
  ping?: string;
  referrerpolicy?: ReferrerPolicy | (string & {});
  rel?: string;
  shape?: "rect" | "circle" | "poly" | "default" | (string & {});
  target?: "_self" | "_blank" | "_parent" | "_top" | (string & {});
}

export interface BaseHTMLAttributes extends HTMLAttributes {
  href?: string;
  target?: "_self" | "_blank" | "_parent" | "_top" | (string & {});
}

export interface BlockquoteHTMLAttributes extends HTMLAttributes {
  cite?: string;
}

export interface ButtonHTMLAttributes extends HTMLAttributes {
  type?: "submit" | "reset" | "button";
  name?: string;
  value?: string | number | readonly string[];
  disabled?: boolean | "disabled" | "";
  form?: string;
  formaction?: string;
  formenctype?: string;
  formmethod?: "get" | "post" | "dialog" | "GET" | "POST" | (string & {});
  formnovalidate?: boolean | "";
  formtarget?: string;
  popovertarget?: string;
  popovertargetaction?: "hide" | "show" | "toggle";
  command?: string;
  commandfor?: string;
}

export interface CanvasHTMLAttributes extends HTMLAttributes {
  width?: Numberish;
  height?: Numberish;
}

export interface ColHTMLAttributes extends HTMLAttributes {
  span?: Numberish;
  width?: Numberish;
}

export interface DataHTMLAttributes extends HTMLAttributes {
  value?: string | number | readonly string[];
}

export interface DelInsHTMLAttributes extends HTMLAttributes {
  cite?: string;
  datetime?: string;
}

export interface DetailsHTMLAttributes extends HTMLAttributes {
  open?: boolean | "open" | "" | (string & {});
  name?: string;
}

export interface DialogHTMLAttributes extends HTMLAttributes {
  open?: boolean | "open" | "" | (string & {});
  closedby?: "any" | "closerequest" | "none" | (string & {});
}

export interface EmbedHTMLAttributes extends HTMLAttributes {
  src?: string;
  type?: string;
  width?: Numberish;
  height?: Numberish;
}

export interface FieldsetHTMLAttributes extends HTMLAttributes {
  disabled?: boolean | "disabled" | "";
  form?: string;
  name?: string;
}

export interface FormHTMLAttributes extends HTMLAttributes {
  action?: string;
  method?: "get" | "post" | "dialog" | "GET" | "POST" | (string & {});
  enctype?: string;
  name?: string;
  target?: string;
  autocomplete?: string;
  novalidate?: boolean | "novalidate" | "";
  rel?: string;
  "accept-charset"?: string;
}

export interface IframeHTMLAttributes extends HTMLAttributes {
  src?: string;
  srcdoc?: string;
  name?: string;
  sandbox?: string;
  allow?: string;
  allowfullscreen?: boolean | "";
  width?: Numberish;
  height?: Numberish;
  loading?: "eager" | "lazy";
  referrerpolicy?: ReferrerPolicy | (string & {});
  frameborder?: Numberish;
  scrolling?: "auto" | "yes" | "no";
  csp?: string;
  credentialless?: boolean | "";
}

export interface ImgHTMLAttributes extends HTMLAttributes {
  src?: string;
  alt?: string;
  width?: Numberish;
  height?: Numberish;
  loading?: "eager" | "lazy";
  decoding?: "sync" | "async" | "auto";
  srcset?: string;
  sizes?: string;
  crossorigin?: CrossOrigin;
  referrerpolicy?: ReferrerPolicy | (string & {});
  fetchpriority?: FetchPriority;
  ismap?: boolean | "";
  usemap?: string;
  elementtiming?: string;
  attributionsrc?: string | boolean;
}

export interface InputHTMLAttributes extends HTMLAttributes {
  type?: string;
  name?: string;
  value?: string | number | readonly string[];
  placeholder?: string;
  checked?: boolean | "checked" | "";
  disabled?: boolean | "disabled" | "";
  readonly?: boolean | "readonly" | "";
  required?: boolean | "required" | "";
  autocomplete?: string;
  min?: Numberish;
  max?: Numberish;
  step?: Numberish;
  minlength?: Numberish;
  maxlength?: Numberish;
  pattern?: string;
  multiple?: boolean | "multiple" | "";
  accept?: string;
  alt?: string;
  capture?: boolean | "user" | "environment" | "";
  dirname?: string;
  form?: string;
  formaction?: string;
  formenctype?: string;
  formmethod?: string;
  formnovalidate?: boolean | "";
  formtarget?: string;
  height?: Numberish;
  width?: Numberish;
  list?: string;
  size?: Numberish;
  src?: string;
  popovertarget?: string;
  popovertargetaction?: "hide" | "show" | "toggle";
  webkitdirectory?: boolean | "";
  incremental?: boolean | "";
}

export interface LabelHTMLAttributes extends HTMLAttributes {
  for?: string;
  form?: string;
}

export interface LiHTMLAttributes extends HTMLAttributes {
  value?: Numberish;
}

export interface LinkHTMLAttributes extends HTMLAttributes {
  href?: string;
  rel?: string;
  type?: string;
  as?: string;
  media?: string;
  crossorigin?: CrossOrigin;
  integrity?: string;
  sizes?: string;
  referrerpolicy?: ReferrerPolicy | (string & {});
  fetchpriority?: FetchPriority;
  disabled?: boolean | "";
  hreflang?: string;
  imagesrcset?: string;
  imagesizes?: string;
  blocking?: string;
  color?: string;
}

export interface MapHTMLAttributes extends HTMLAttributes {
  name?: string;
}

export interface MediaHTMLAttributes extends HTMLAttributes {
  src?: string;
  controls?: boolean | "";
  autoplay?: boolean | "";
  loop?: boolean | "";
  muted?: boolean | "";
  preload?: "none" | "metadata" | "auto" | "";
  poster?: string;
  crossorigin?: CrossOrigin;
  width?: Numberish;
  height?: Numberish;
  playsinline?: boolean | "";
  controlslist?: string;
  disablepictureinpicture?: boolean | "";
  disableremoteplayback?: boolean | "";
}

export interface MetaHTMLAttributes extends HTMLAttributes {
  name?: string;
  content?: string;
  charset?: string;
  property?: string;
  "http-equiv"?: string;
  media?: string;
}

export interface MeterHTMLAttributes extends HTMLAttributes {
  value?: Numberish;
  min?: Numberish;
  max?: Numberish;
  low?: Numberish;
  high?: Numberish;
  optimum?: Numberish;
  form?: string;
}

export interface ObjectHTMLAttributes extends HTMLAttributes {
  data?: string;
  type?: string;
  name?: string;
  form?: string;
  width?: Numberish;
  height?: Numberish;
  usemap?: string;
}

export interface OlHTMLAttributes extends HTMLAttributes {
  reversed?: boolean | "";
  start?: Numberish;
  type?: "1" | "a" | "A" | "i" | "I";
}

export interface OptgroupHTMLAttributes extends HTMLAttributes {
  disabled?: boolean | "disabled" | "";
  label?: string;
}

export interface OptionHTMLAttributes extends HTMLAttributes {
  value?: string | number | readonly string[];
  selected?: boolean | "selected" | "";
  disabled?: boolean | "disabled" | "";
  label?: string;
}

export interface OutputHTMLAttributes extends HTMLAttributes {
  for?: string;
  form?: string;
  name?: string;
}

export interface ParamHTMLAttributes extends HTMLAttributes {
  name?: string;
  value?: string | number;
}

export interface ProgressHTMLAttributes extends HTMLAttributes {
  value?: Numberish;
  max?: Numberish;
}

export interface ScriptHTMLAttributes extends HTMLAttributes {
  src?: string;
  type?: string;
  async?: boolean | "";
  defer?: boolean | "";
  nomodule?: boolean | "";
  crossorigin?: CrossOrigin;
  integrity?: string;
  referrerpolicy?: ReferrerPolicy | (string & {});
  fetchpriority?: FetchPriority;
  blocking?: string;
  charset?: string;
}

export interface SelectHTMLAttributes extends HTMLAttributes {
  name?: string;
  value?: string | number | readonly string[];
  disabled?: boolean | "disabled" | "";
  required?: boolean | "required" | "";
  multiple?: boolean | "multiple" | "";
  size?: Numberish;
  autocomplete?: string;
  form?: string;
}

export interface SlotHTMLAttributes extends HTMLAttributes {
  name?: string;
}

export interface SourceHTMLAttributes extends HTMLAttributes {
  src?: string;
  srcset?: string;
  type?: string;
  media?: string;
  sizes?: string;
  width?: Numberish;
  height?: Numberish;
}

export interface StyleHTMLAttributes extends HTMLAttributes {
  media?: string;
  blocking?: string;
  type?: string;
}

export interface TableHTMLAttributes extends HTMLAttributes {
  border?: Numberish;
  cellpadding?: Numberish;
  cellspacing?: Numberish;
  width?: Numberish;
}

export interface TableCellHTMLAttributes extends HTMLAttributes {
  colspan?: Numberish;
  rowspan?: Numberish;
  headers?: string;
  scope?: "row" | "col" | "rowgroup" | "colgroup";
  abbr?: string;
  width?: Numberish;
  height?: Numberish;
  align?: "left" | "center" | "right" | "justify" | "char";
  valign?: "top" | "middle" | "bottom" | "baseline";
}

export interface TemplateHTMLAttributes extends HTMLAttributes {
  shadowrootmode?: "open" | "closed";
  shadowrootdelegatesfocus?: boolean | "";
  shadowrootclonable?: boolean | "";
  shadowrootserializable?: boolean | "";
}

export interface TextareaHTMLAttributes extends HTMLAttributes {
  name?: string;
  value?: string | number;
  placeholder?: string;
  rows?: Numberish;
  cols?: Numberish;
  disabled?: boolean | "disabled" | "";
  readonly?: boolean | "readonly" | "";
  required?: boolean | "required" | "";
  minlength?: Numberish;
  maxlength?: Numberish;
  autocomplete?: string;
  dirname?: string;
  form?: string;
  wrap?: "hard" | "soft" | "off";
}

export interface TimeHTMLAttributes extends HTMLAttributes {
  datetime?: string;
}

export interface TrackHTMLAttributes extends HTMLAttributes {
  default?: boolean | "";
  kind?: "subtitles" | "captions" | "descriptions" | "chapters" | "metadata";
  label?: string;
  src?: string;
  srclang?: string;
}

// ── SVG Attributes (real SVG spec names: kebab-case presentation attrs
//    + genuinely camelCase SVG attributes like viewBox / preserveAspectRatio) ──

export interface SVGAttributes extends DOMAttributes {
  // Core SVG attributes
  id?: string;
  class?: string | false | null;
  style?: StyleValue;
  lang?: string;
  tabindex?: Numberish;
  role?: string;
  focusable?: Booleanish | "auto";
  title?: string;
  xmlns?: string;
  "xmlns:xlink"?: string;
  "xml:lang"?: string;
  "xml:space"?: "default" | "preserve";
  href?: string;
  "xlink:href"?: string;
  "xlink:title"?: string;
  transform?: string;
  version?: Numberish;
  crossorigin?: CrossOrigin;
  decoding?: "sync" | "async" | "auto";

  // Genuinely camelCase SVG specification attributes
  viewBox?: string;
  preserveAspectRatio?: string;
  gradientUnits?: "userSpaceOnUse" | "objectBoundingBox";
  gradientTransform?: string;
  spreadMethod?: "pad" | "reflect" | "repeat";
  patternUnits?: "userSpaceOnUse" | "objectBoundingBox";
  patternContentUnits?: "userSpaceOnUse" | "objectBoundingBox";
  patternTransform?: string;
  clipPathUnits?: "userSpaceOnUse" | "objectBoundingBox";
  maskUnits?: "userSpaceOnUse" | "objectBoundingBox";
  maskContentUnits?: "userSpaceOnUse" | "objectBoundingBox";
  filterUnits?: "userSpaceOnUse" | "objectBoundingBox";
  primitiveUnits?: "userSpaceOnUse" | "objectBoundingBox";
  markerUnits?: "strokeWidth" | "userSpaceOnUse";
  markerWidth?: Numberish;
  markerHeight?: Numberish;
  refX?: Numberish;
  refY?: Numberish;
  stdDeviation?: Numberish;
  baseFrequency?: Numberish;
  numOctaves?: Numberish;
  stitchTiles?: "stitch" | "noStitch";
  surfaceScale?: Numberish;
  specularConstant?: Numberish;
  specularExponent?: Numberish;
  diffuseConstant?: Numberish;
  kernelMatrix?: string;
  kernelUnitLength?: Numberish;
  targetX?: Numberish;
  targetY?: Numberish;
  edgeMode?: "duplicate" | "wrap" | "none";
  preserveAlpha?: Booleanish;
  tableValues?: string;
  limitingConeAngle?: Numberish;
  pointsAtX?: Numberish;
  pointsAtY?: Numberish;
  pointsAtZ?: Numberish;
  xChannelSelector?: "R" | "G" | "B" | "A";
  yChannelSelector?: "R" | "G" | "B" | "A";
  pathLength?: Numberish;
  startOffset?: Numberish;
  textLength?: Numberish;
  lengthAdjust?: "spacing" | "spacingAndGlyphs";
  attributeName?: string;
  attributeType?: "CSS" | "XML" | "auto";
  repeatCount?: Numberish | "indefinite";
  repeatDur?: string;
  calcMode?: "discrete" | "linear" | "paced" | "spline";
  keyTimes?: string;
  keySplines?: string;
  keyPoints?: string;
  zoomAndPan?: "disable" | "magnify";
  baseProfile?: string;
  contentScriptType?: string;
  contentStyleType?: string;
  externalResourcesRequired?: Booleanish;
  requiredExtensions?: string;
  requiredFeatures?: string;
  systemLanguage?: string;
  glyphRef?: string;

  // Kebab-case SVG presentation attributes (React camelCase forms like
  // `strokeWidth`, `strokeLinecap`, `fillRule`, `clipRule` are intentionally
  // omitted so they fail type checking at compile time)
  "alignment-baseline"?:
    | "auto"
    | "baseline"
    | "before-edge"
    | "text-before-edge"
    | "middle"
    | "central"
    | "after-edge"
    | "text-after-edge"
    | "ideographic"
    | "alphabetic"
    | "hanging"
    | "mathematical"
    | "inherit"
    | (string & {});
  "baseline-shift"?: Numberish | "baseline" | "sub" | "super" | "inherit";
  clip?: string;
  "clip-path"?: string;
  "clip-rule"?: "nonzero" | "evenodd" | "inherit" | (string & {});
  color?: string;
  "color-interpolation"?: "auto" | "sRGB" | "linearRGB" | "inherit" | (string & {});
  "color-interpolation-filters"?: "auto" | "sRGB" | "linearRGB" | "inherit" | (string & {});
  "color-profile"?: string;
  "color-rendering"?: "auto" | "optimizeSpeed" | "optimizeQuality" | "inherit" | (string & {});
  cursor?: string;
  direction?: "ltr" | "rtl" | "inherit" | (string & {});
  display?: string;
  "dominant-baseline"?:
    | "auto"
    | "use-script"
    | "no-change"
    | "reset-size"
    | "ideographic"
    | "alphabetic"
    | "hanging"
    | "mathematical"
    | "central"
    | "middle"
    | "text-after-edge"
    | "text-before-edge"
    | "text-top"
    | "inherit"
    | (string & {});
  "enable-background"?: string;
  fill?: string;
  "fill-opacity"?: Numberish;
  "fill-rule"?: "nonzero" | "evenodd" | "inherit" | (string & {});
  filter?: string;
  "flood-color"?: string;
  "flood-opacity"?: Numberish;
  "font-family"?: string;
  "font-size"?: Numberish;
  "font-size-adjust"?: Numberish;
  "font-stretch"?: Numberish;
  "font-style"?: string;
  "font-variant"?: string;
  "font-weight"?: Numberish;
  "glyph-orientation-horizontal"?: Numberish;
  "glyph-orientation-vertical"?: Numberish;
  "image-rendering"?: "auto" | "optimizeQuality" | "optimizeSpeed" | "inherit" | (string & {});
  kerning?: Numberish;
  "letter-spacing"?: Numberish;
  "lighting-color"?: string;
  "marker-end"?: string;
  "marker-mid"?: string;
  "marker-start"?: string;
  mask?: string;
  "mask-type"?: "luminance" | "alpha";
  opacity?: Numberish;
  overflow?: "visible" | "hidden" | "scroll" | "auto" | "inherit" | (string & {});
  "paint-order"?: string;
  "pointer-events"?: string;
  "shape-rendering"?: "auto" | "optimizeSpeed" | "crispEdges" | "geometricPrecision" | "inherit" | (string & {});
  "solid-color"?: string;
  "solid-opacity"?: Numberish;
  "stop-color"?: string;
  "stop-opacity"?: Numberish;
  stroke?: string;
  "stroke-dasharray"?: Numberish;
  "stroke-dashoffset"?: Numberish;
  "stroke-linecap"?: "butt" | "round" | "square" | "inherit" | (string & {});
  "stroke-linejoin"?: "miter" | "round" | "bevel" | "arcs" | "miter-clip" | "inherit" | (string & {});
  "stroke-miterlimit"?: Numberish;
  "stroke-opacity"?: Numberish;
  "stroke-width"?: Numberish;
  "text-anchor"?: "start" | "middle" | "end" | "inherit" | (string & {});
  "text-decoration"?: string;
  "text-overflow"?: string;
  "text-rendering"?: "auto" | "optimizeSpeed" | "optimizeLegibility" | "geometricPrecision" | "inherit" | (string & {});
  "transform-origin"?: string;
  "unicode-bidi"?: string;
  "vector-effect"?: "none" | "non-scaling-stroke" | "non-scaling-size" | "non-rotation" | "fixed-position" | (string & {});
  visibility?: "visible" | "hidden" | "collapse" | "inherit" | (string & {});
  "white-space"?: string;
  "word-spacing"?: Numberish;
  "writing-mode"?: string;

  // Geometry, layout, filter, gradient, and animation SVG attributes
  x?: Numberish;
  y?: Numberish;
  x1?: Numberish;
  y1?: Numberish;
  x2?: Numberish;
  y2?: Numberish;
  cx?: Numberish;
  cy?: Numberish;
  r?: Numberish;
  rx?: Numberish;
  ry?: Numberish;
  fx?: Numberish;
  fy?: Numberish;
  fr?: Numberish;
  dx?: Numberish;
  dy?: Numberish;
  width?: Numberish;
  height?: Numberish;
  d?: string;
  points?: string;
  offset?: Numberish;
  rotate?: Numberish;
  orient?: Numberish | "auto" | "auto-start-reverse";
  order?: Numberish;
  divisor?: Numberish;
  bias?: Numberish;
  scale?: Numberish;
  seed?: Numberish;
  slope?: Numberish;
  intercept?: Numberish;
  amplitude?: Numberish;
  exponent?: Numberish;
  in?: string;
  in2?: string;
  result?: string;
  mode?: string;
  operator?: string;
  k1?: Numberish;
  k2?: Numberish;
  k3?: Numberish;
  k4?: Numberish;
  type?: string;
  values?: string;
  azimuth?: Numberish;
  elevation?: Numberish;
  radius?: Numberish;
  z?: Numberish;
  side?: "left" | "right";
  spacing?: "auto" | "exact";
  method?: "align" | "stretch";
  begin?: Numberish;
  dur?: Numberish;
  end?: Numberish;
  min?: Numberish;
  max?: Numberish;
  restart?: "always" | "whenNotActive" | "never";
  from?: Numberish;
  to?: Numberish;
  by?: Numberish;
  additive?: "replace" | "sum";
  accumulate?: "none" | "sum";
  path?: string;
  target?: string;
  rel?: string;
}

/** Custom elements (tags containing a hyphen, e.g. `<bext-island>`). */
export interface CustomElementAttributes extends HTMLAttributes {
  [attr: string]: unknown;
}

// ── IntrinsicElements map ──────────────────────────────────────────────

export interface IntrinsicElementsMap {
  // Document / sections
  html: HTMLAttributes;
  head: HTMLAttributes;
  body: HTMLAttributes;
  header: HTMLAttributes;
  footer: HTMLAttributes;
  main: HTMLAttributes;
  nav: HTMLAttributes;
  section: HTMLAttributes;
  article: HTMLAttributes;
  aside: HTMLAttributes;
  div: HTMLAttributes;
  span: HTMLAttributes;
  search: HTMLAttributes;
  hgroup: HTMLAttributes;

  // Headings + text
  h1: HTMLAttributes;
  h2: HTMLAttributes;
  h3: HTMLAttributes;
  h4: HTMLAttributes;
  h5: HTMLAttributes;
  h6: HTMLAttributes;
  p: HTMLAttributes;
  blockquote: BlockquoteHTMLAttributes;
  pre: HTMLAttributes;
  code: HTMLAttributes;
  em: HTMLAttributes;
  strong: HTMLAttributes;
  small: HTMLAttributes;
  b: HTMLAttributes;
  i: HTMLAttributes;
  u: HTMLAttributes;
  s: HTMLAttributes;
  mark: HTMLAttributes;
  sub: HTMLAttributes;
  sup: HTMLAttributes;
  br: HTMLAttributes;
  hr: HTMLAttributes;
  wbr: HTMLAttributes;
  abbr: HTMLAttributes;
  time: TimeHTMLAttributes;
  data: DataHTMLAttributes;
  dfn: HTMLAttributes;
  kbd: HTMLAttributes;
  samp: HTMLAttributes;
  var: HTMLAttributes;
  cite: HTMLAttributes;
  q: BlockquoteHTMLAttributes;
  bdi: HTMLAttributes;
  bdo: HTMLAttributes;
  ruby: HTMLAttributes;
  rt: HTMLAttributes;
  rp: HTMLAttributes;
  del: DelInsHTMLAttributes;
  ins: DelInsHTMLAttributes;
  figure: HTMLAttributes;
  figcaption: HTMLAttributes;
  address: HTMLAttributes;
  details: DetailsHTMLAttributes;
  summary: HTMLAttributes;
  dialog: DialogHTMLAttributes;
  menu: HTMLAttributes;
  slot: SlotHTMLAttributes;

  // Lists
  ul: HTMLAttributes;
  ol: OlHTMLAttributes;
  li: LiHTMLAttributes;
  dl: HTMLAttributes;
  dt: HTMLAttributes;
  dd: HTMLAttributes;

  // Links + embedded media
  a: AnchorHTMLAttributes;
  area: AreaHTMLAttributes;
  map: MapHTMLAttributes;
  img: ImgHTMLAttributes;
  picture: HTMLAttributes;
  source: SourceHTMLAttributes;
  video: MediaHTMLAttributes;
  audio: MediaHTMLAttributes;
  track: TrackHTMLAttributes;
  canvas: CanvasHTMLAttributes;
  iframe: IframeHTMLAttributes;
  embed: EmbedHTMLAttributes;
  object: ObjectHTMLAttributes;
  param: ParamHTMLAttributes;

  // Forms
  form: FormHTMLAttributes;
  input: InputHTMLAttributes;
  textarea: TextareaHTMLAttributes;
  button: ButtonHTMLAttributes;
  label: LabelHTMLAttributes;
  select: SelectHTMLAttributes;
  option: OptionHTMLAttributes;
  optgroup: OptgroupHTMLAttributes;
  fieldset: FieldsetHTMLAttributes;
  legend: HTMLAttributes;
  datalist: HTMLAttributes;
  output: OutputHTMLAttributes;
  progress: ProgressHTMLAttributes;
  meter: MeterHTMLAttributes;

  // Tables
  table: TableHTMLAttributes;
  thead: HTMLAttributes;
  tbody: HTMLAttributes;
  tfoot: HTMLAttributes;
  tr: HTMLAttributes;
  th: TableCellHTMLAttributes;
  td: TableCellHTMLAttributes;
  caption: HTMLAttributes;
  colgroup: ColHTMLAttributes;
  col: ColHTMLAttributes;

  // Head / metadata
  title: HTMLAttributes;
  base: BaseHTMLAttributes;
  link: LinkHTMLAttributes;
  meta: MetaHTMLAttributes;
  style: StyleHTMLAttributes;
  script: ScriptHTMLAttributes;
  noscript: HTMLAttributes;
  template: TemplateHTMLAttributes;

  // SVG elements (all typed with strict SVGAttributes)
  svg: SVGAttributes;
  g: SVGAttributes;
  defs: SVGAttributes;
  symbol: SVGAttributes;
  use: SVGAttributes;
  path: SVGAttributes;
  circle: SVGAttributes;
  ellipse: SVGAttributes;
  rect: SVGAttributes;
  line: SVGAttributes;
  polyline: SVGAttributes;
  polygon: SVGAttributes;
  text: SVGAttributes;
  tspan: SVGAttributes;
  textPath: SVGAttributes;
  image: SVGAttributes;
  foreignObject: SVGAttributes;
  clipPath: SVGAttributes;
  mask: SVGAttributes;
  pattern: SVGAttributes;
  marker: SVGAttributes;
  linearGradient: SVGAttributes;
  radialGradient: SVGAttributes;
  stop: SVGAttributes;
  filter: SVGAttributes;
  feBlend: SVGAttributes;
  feColorMatrix: SVGAttributes;
  feComponentTransfer: SVGAttributes;
  feComposite: SVGAttributes;
  feConvolveMatrix: SVGAttributes;
  feDiffuseLighting: SVGAttributes;
  feDisplacementMap: SVGAttributes;
  feDistantLight: SVGAttributes;
  feDropShadow: SVGAttributes;
  feFlood: SVGAttributes;
  feFuncA: SVGAttributes;
  feFuncB: SVGAttributes;
  feFuncG: SVGAttributes;
  feFuncR: SVGAttributes;
  feGaussianBlur: SVGAttributes;
  feImage: SVGAttributes;
  feMerge: SVGAttributes;
  feMergeNode: SVGAttributes;
  feMorphology: SVGAttributes;
  feOffset: SVGAttributes;
  fePointLight: SVGAttributes;
  feSpecularLighting: SVGAttributes;
  feSpotLight: SVGAttributes;
  feTile: SVGAttributes;
  feTurbulence: SVGAttributes;
  animate: SVGAttributes;
  animateMotion: SVGAttributes;
  animateTransform: SVGAttributes;
  mpath: SVGAttributes;
  set: SVGAttributes;
  switch: SVGAttributes;
  desc: SVGAttributes;
  metadata: SVGAttributes;
  view: SVGAttributes;

  // Custom elements (must contain a hyphen per the HTML custom elements spec).
  [customElement: `${string}-${string}`]: CustomElementAttributes;
}

// ── Default PRISM JSX namespace ────────────────────────────────────────

export namespace JSX {
  export type Element = Renderable;

  export interface ElementChildrenAttribute {
    children: {};
  }

  export interface IntrinsicAttributes {
    key?: string | number | null;
  }

  export type LibraryManagedAttributes<C, P> = P;

  export type HTMLAttributes = import("./jsx-types").HTMLAttributes;
  export type SVGAttributes = import("./jsx-types").SVGAttributes;
  export type AnchorHTMLAttributes = import("./jsx-types").AnchorHTMLAttributes;
  export type ImgHTMLAttributes = import("./jsx-types").ImgHTMLAttributes;
  export type InputHTMLAttributes = import("./jsx-types").InputHTMLAttributes;
  export type FormHTMLAttributes = import("./jsx-types").FormHTMLAttributes;
  export type ButtonHTMLAttributes = import("./jsx-types").ButtonHTMLAttributes;
  export type LabelHTMLAttributes = import("./jsx-types").LabelHTMLAttributes;
  export type OptionHTMLAttributes = import("./jsx-types").OptionHTMLAttributes;
  export type SelectHTMLAttributes = import("./jsx-types").SelectHTMLAttributes;
  export type TextareaHTMLAttributes = import("./jsx-types").TextareaHTMLAttributes;
  export type ScriptHTMLAttributes = import("./jsx-types").ScriptHTMLAttributes;
  export type LinkHTMLAttributes = import("./jsx-types").LinkHTMLAttributes;
  export type MetaHTMLAttributes = import("./jsx-types").MetaHTMLAttributes;
  export type SourceHTMLAttributes = import("./jsx-types").SourceHTMLAttributes;
  export type MediaHTMLAttributes = import("./jsx-types").MediaHTMLAttributes;
  export type TableCellHTMLAttributes = import("./jsx-types").TableCellHTMLAttributes;

  export interface IntrinsicElements extends IntrinsicElementsMap {}
}

// ── Signals JSX namespace (`@bext-stack/framework/signals`) ────────────
// Same strict HTML/SVG attribute names as base PRISM JSX, while permitting
// Signal<T> and () => T thunks on attribute values and children.

type ReactiveAttr<T> = T | Signal<any> | (() => T);

type ReactiveElementProps<T> = {
  [K in keyof T]: K extends "children"
    ? Renderable | Signal<any> | (() => Renderable) | Array<Renderable | Signal<any> | (() => Renderable)>
    : K extends "dangerouslySetInnerHTML" | "key" | "ref"
      ? T[K]
      : ReactiveAttr<T[K]>;
};

export namespace SignalsJSX {
  export type Element = Renderable;

  export interface ElementChildrenAttribute {
    children: {};
  }

  export interface IntrinsicAttributes {
    key?: string | number | null;
  }

  export type LibraryManagedAttributes<C, P> = P;

  export type IntrinsicElements = {
    [Tag in keyof IntrinsicElementsMap]: ReactiveElementProps<IntrinsicElementsMap[Tag]>;
  };
}
