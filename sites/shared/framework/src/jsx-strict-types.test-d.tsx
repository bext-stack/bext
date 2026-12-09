// Compile-time type tests for strict default JSX typings in @bext-stack/framework.
//
// Checked with ONLY `jsx: "react-jsx"` and `jsxImportSource: "@bext-stack/framework"`
// (or `"."` inside the framework package) — ZERO opt-in `"types": ["@bext-stack/framework/jsx"]`.
//
// Every `@ts-expect-error` below MUST trigger a real TypeScript error; if a permissive
// index signature or missing IntrinsicElements ever sneaks back in, TypeScript fails
// with TS2578 ("Unused '@ts-expect-error' directive").

import type { Component, PropsWithChildren, Renderable } from "./index";

// ── 1. Positive tests: canonical HTML attributes ───────────────────────

const validHtml = (
  <div
    id="root"
    class="container mx-auto"
    style={{ padding: 12, color: "inherit" }}
    tabindex={0}
    role="region"
    data-testid="card"
    aria-label="Main card"
    hx-get="/api/items"
    onclick="handleClick()"
  >
    <label for="email-input">Email</label>
    <input
      id="email-input"
      type="email"
      name="email"
      autocomplete="email"
      maxlength={120}
      minlength={3}
      readonly={false}
      required
      inputmode="email"
    />
    <textarea rows={4} maxlength={500} spellcheck={true} />
    <output for="email-input" name="result" />
    <table>
      <tbody>
        <tr>
          <th scope="col" colspan={2}>Header</th>
          <td rowspan={1}>Cell</td>
        </tr>
      </tbody>
    </table>
    <a href="/docs" hreflang="en" rel="noopener" target="_blank">Docs</a>
    <meta charset="utf-8" />
    <meta http-equiv="X-UA-Compatible" content="IE=edge" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
    <details open={true}><summary>More</summary></details>
    <div contenteditable="true" dangerouslySetInnerHTML={{ __html: "<b>ok</b>" }} />
  </div>
);

// ── 2. Positive tests: valid SVG kebab-case + genuinely camelCase spec attrs ──

const validSvg = (
  <svg
    class="icon"
    width={24}
    height={24}
    viewBox="0 0 24 24"
    preserveAspectRatio="xMidYMid meet"
    fill="none"
    stroke="currentColor"
    stroke-width={2}
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="g1" gradientUnits="userSpaceOnUse" gradientTransform="rotate(45)" spreadMethod="pad">
        <stop offset="0%" stop-color="#000" stop-opacity={1} />
        <stop offset="100%" stop-color="#fff" stop-opacity={0.2} />
      </linearGradient>
      <pattern id="p1" patternUnits="userSpaceOnUse" patternContentUnits="objectBoundingBox" width={10} height={10} />
      <clipPath id="c1" clipPathUnits="objectBoundingBox" />
      <filter id="f1" filterUnits="objectBoundingBox">
        <feGaussianBlur stdDeviation={4} />
        <feTurbulence baseFrequency="0.05" numOctaves={2} />
      </filter>
      <marker id="m1" markerUnits="strokeWidth" markerWidth={6} markerHeight={6} refX={3} refY={3} />
    </defs>
    <g clip-path="url(#c1)" fill-opacity={0.9}>
      <path d="M4 12h16" fill-rule="evenodd" clip-rule="evenodd" vector-effect="non-scaling-stroke" />
      <circle cx={12} cy={12} r={8} stroke-dasharray="4 2" stroke-dashoffset={1} stroke-opacity={0.8} />
      <rect x={1} y={1} width={10} height={10} rx={2} shape-rendering="crispEdges" />
      <line x1={0} y1={0} x2={10} y2={10} stroke-miterlimit={4} />
      <text x={12} y={12} text-anchor="middle" dominant-baseline="central" font-size={12}>Hi</text>
    </g>
  </svg>
);

// ── 3. Positive tests: custom elements + typed components ──────────────

const validCustomElement = <bext-island data-island="counter" customProp="allowed" />;

const StrictCard: Component<PropsWithChildren<{ title: string; count?: number }>> = ({ title, children }) => (
  <section class="card">
    <h2>{title}</h2>
    {children}
  </section>
);

const validComponent: Renderable = <StrictCard title="Hello"><p>World</p></StrictCard>;

// ── 4. Negative tests: SVG camelCase misuse MUST be a type error ───────

const badSvgStrokeWidth = (
  // @ts-expect-error SVG presentation attr must be kebab-case `stroke-width`
  <svg viewBox="0 0 24 24" strokeWidth={2} />
);

const badSvgStrokeLinecap = (
  // @ts-expect-error SVG presentation attr must be kebab-case `stroke-linecap`
  <svg viewBox="0 0 24 24" strokeLinecap="round" />
);

const badSvgStrokeLinejoin = (
  // @ts-expect-error SVG presentation attr must be kebab-case `stroke-linejoin`
  <svg viewBox="0 0 24 24" strokeLinejoin="round" />
);

const badPathFillRule = (
  // @ts-expect-error SVG presentation attr must be kebab-case `fill-rule`
  <path fillRule="evenodd" d="M0 0" />
);

const badPathClipRule = (
  // @ts-expect-error SVG presentation attr must be kebab-case `clip-rule`
  <path clipRule="evenodd" d="M0 0" />
);

const badCircleDasharray = (
  // @ts-expect-error SVG presentation attr must be kebab-case `stroke-dasharray`
  <circle cx={12} cy={12} r={6} strokeDasharray="4 2" />
);

const badCircleDashoffset = (
  // @ts-expect-error SVG presentation attr must be kebab-case `stroke-dashoffset`
  <circle cx={12} cy={12} r={6} strokeDashoffset={2} />
);

const badRectFillOpacity = (
  // @ts-expect-error SVG presentation attr must be kebab-case `fill-opacity`
  <rect width={10} height={10} fillOpacity={0.5} />
);

const badLineStrokeOpacity = (
  // @ts-expect-error SVG presentation attr must be kebab-case `stroke-opacity`
  <line x1={0} y1={0} x2={10} y2={10} strokeOpacity={0.5} />
);

const badStopColor = (
  // @ts-expect-error SVG presentation attr must be kebab-case `stop-color`
  <stop offset="0%" stopColor="#000" />
);

const badStopOpacity = (
  // @ts-expect-error SVG presentation attr must be kebab-case `stop-opacity`
  <stop offset="100%" stopOpacity={0.5} />
);

const badTextAnchor = (
  // @ts-expect-error SVG presentation attr must be kebab-case `text-anchor`
  <text textAnchor="middle">Hello</text>
);

// ── 5. Negative tests: React HTML aliases & bogus attributes MUST error ─

const badClassName = (
  // @ts-expect-error PRISM HTML uses canonical `class`, not React `className`
  <div className="card" />
);

const badHtmlFor = (
  // @ts-expect-error PRISM HTML uses canonical `for`, not React `htmlFor`
  <label htmlFor="email">Email</label>
);

const badMaxLength = (
  // @ts-expect-error PRISM HTML uses canonical `maxlength`
  <input maxLength={10} />
);

const badColSpan = (
  // @ts-expect-error PRISM HTML uses canonical `colspan`
  <td colSpan={2}>Cell</td>
);

const badCharSet = (
  // @ts-expect-error PRISM HTML uses canonical `charset`
  <meta charSet="utf-8" />
);

const badUnknownHtmlAttr = (
  // @ts-expect-error Unknown HTML attributes must be rejected (no catch-all index)
  <div notARealAttribute="x" />
);

const badUnknownSvgAttr = (
  // @ts-expect-error Unknown SVG attributes must be rejected (no catch-all index)
  <svg notARealSvgAttr="x" />
);

// ── 6. Negative test: required component props MUST remain required ────

const badMissingRequiredProp = (
  // @ts-expect-error `title` is required on StrictCard
  <StrictCard />
);

export {
  validHtml,
  validSvg,
  validCustomElement,
  validComponent,
  badSvgStrokeWidth,
  badSvgStrokeLinecap,
  badSvgStrokeLinejoin,
  badPathFillRule,
  badPathClipRule,
  badCircleDasharray,
  badCircleDashoffset,
  badRectFillOpacity,
  badLineStrokeOpacity,
  badStopColor,
  badStopOpacity,
  badTextAnchor,
  badClassName,
  badHtmlFor,
  badMaxLength,
  badColSpan,
  badCharSet,
  badUnknownHtmlAttr,
  badUnknownSvgAttr,
  badMissingRequiredProp,
};
