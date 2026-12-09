// Ambient global JSX namespace for @bext-stack/framework.
//
// Strict JSX typings are now enabled BY DEFAULT via `jsxImportSource:
// "@bext-stack/framework"` (exported directly from `jsx-runtime` and
// `jsx-dev-runtime`). You do NOT need `"types": ["@bext-stack/framework/jsx"]`
// to get strict HTML/SVG checking or required component prop checking.
//
// This file remains exported as `@bext-stack/framework/jsx` for backward
// compatibility and for projects that reference bare global `JSX.Element`
// type annotations without importing `type { JSX }`. It mirrors the exact
// same strict types from `./src/jsx-types` — canonical `class` / `for`,
// strict kebab-case SVG presentation attributes (camelCase SVG misuse is a
// compile-time error), and no permissive `[attr: string]: unknown` index.

import type {
  AnchorHTMLAttributes as BextAnchorHTMLAttributes,
  ButtonHTMLAttributes as BextButtonHTMLAttributes,
  FormHTMLAttributes as BextFormHTMLAttributes,
  HTMLAttributes as BextHTMLAttributes,
  ImgHTMLAttributes as BextImgHTMLAttributes,
  InputHTMLAttributes as BextInputHTMLAttributes,
  IntrinsicElementsMap,
  LabelHTMLAttributes as BextLabelHTMLAttributes,
  LinkHTMLAttributes as BextLinkHTMLAttributes,
  MediaHTMLAttributes as BextMediaHTMLAttributes,
  MetaHTMLAttributes as BextMetaHTMLAttributes,
  OptionHTMLAttributes as BextOptionHTMLAttributes,
  SVGAttributes as BextSVGAttributes,
  ScriptHTMLAttributes as BextScriptHTMLAttributes,
  SelectHTMLAttributes as BextSelectHTMLAttributes,
  SourceHTMLAttributes as BextSourceHTMLAttributes,
  TableCellHTMLAttributes as BextTableCellHTMLAttributes,
  TextareaHTMLAttributes as BextTextareaHTMLAttributes,
} from "./src/jsx-types";
import type { Renderable } from "./src/jsx";

declare global {
  namespace JSX {
    type Element = Renderable;

    interface ElementChildrenAttribute {
      children: {};
    }

    interface IntrinsicAttributes {
      key?: string | number | null;
    }

    type LibraryManagedAttributes<C, P> = P;

    type HTMLAttributes = BextHTMLAttributes;
    type SVGAttributes = BextSVGAttributes;
    type AnchorHTMLAttributes = BextAnchorHTMLAttributes;
    type ImgHTMLAttributes = BextImgHTMLAttributes;
    type InputHTMLAttributes = BextInputHTMLAttributes;
    type FormHTMLAttributes = BextFormHTMLAttributes;
    type ButtonHTMLAttributes = BextButtonHTMLAttributes;
    type LabelHTMLAttributes = BextLabelHTMLAttributes;
    type OptionHTMLAttributes = BextOptionHTMLAttributes;
    type SelectHTMLAttributes = BextSelectHTMLAttributes;
    type TextareaHTMLAttributes = BextTextareaHTMLAttributes;
    type ScriptHTMLAttributes = BextScriptHTMLAttributes;
    type LinkHTMLAttributes = BextLinkHTMLAttributes;
    type MetaHTMLAttributes = BextMetaHTMLAttributes;
    type SourceHTMLAttributes = BextSourceHTMLAttributes;
    type MediaHTMLAttributes = BextMediaHTMLAttributes;
    type TableCellHTMLAttributes = BextTableCellHTMLAttributes;

    interface IntrinsicElements extends IntrinsicElementsMap {}
  }
}

export {};
