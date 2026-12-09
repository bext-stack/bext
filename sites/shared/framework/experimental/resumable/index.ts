// @bext-stack/framework/experimental/resumable
//
// Experimental Qwik-style resumability runtime ("use resumable").
// Moved out of the default `@bext-stack/framework/signals` product path per
// `plan/adr-reactive-core.md` (CLI-05). The supported product reactive core is
// `@bext-stack/framework/signals` (`signal`, `computed`, `effect`, `batch`,
// `signalsIsland`, and fine-grained hydration).

import * as resumableMod from "./resumable";
import type { Renderable } from "../../src/jsx";

export const __rsig = resumableMod.__rsig;
export const __rcomp = resumableMod.__rcomp;
export const __rread = resumableMod.__rread;
export const __rhref = resumableMod.__rhref;
export const renderResumableToString = resumableMod.renderResumableToString;
export const wrapResumableIsland = resumableMod.wrapResumableIsland;
export const resumeIsland = resumableMod.resumeIsland;
export type {
  ResumeState,
  ResumableRenderResult,
  ResumeModule,
} from "./resumable";

/** SSR a "use resumable" component into a resumable `<bext-island>` host (HTML +
 *  a serialized state container). Experimental — not part of the product path. */
export function resumableIsland(
  name: string,
  Component: (props: any) => Renderable,
  props: any = {},
  opts: { lazy?: boolean } = {},
): string {
  return wrapResumableIsland(
    name,
    renderResumableToString(Component, props),
    opts.lazy,
  );
}
