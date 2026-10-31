import { expect, test } from "bun:test";
import { safe } from "./jsx";
import { runRoute, type RunRouteArgs } from "./prism-runtime";

type MetadataInputs = Pick<RunRouteArgs, "staticMetadata" | "layoutMetadata">;

async function renderedStage(metadata: MetadataInputs, depth: number, streaming: boolean): Promise<number> {
  let stage = 0;
  let observed = -1;
  let pending = Promise.resolve();
  await runRoute({
    ...metadata,
    Page: () => {
      observed = stage;
      return safe("<p>Callback scheduling</p>");
    },
    layouts: [],
    loader: () => {
      for (let n = 1; n <= depth; n++) pending = pending.then(() => { stage = n; });
      return undefined;
    },
    dynamic: "force-dynamic",
    envelope: {
      request: { method: "GET", url: "https://fixture.invalid/schedule", headers: {}, body: null },
      params: {},
      searchParams: {},
    },
    ...(streaming ? { chunkSink: (_chunk: string) => {} } : {}),
  });
  await pending;
  return observed;
}

// An empty static metadata object emits no tags. Omitting that object must
// preserve when queued loader callbacks become visible to the page, over
// both buffered and streaming rendering. No exact promise count is assumed.
for (const streaming of [false, true]) {
  for (let depth = 0; depth <= 12; depth++) {
    test(`empty metadata retains callback order: streaming=${streaming}, depth=${depth}`, async () => {
      const expected = await renderedStage({ staticMetadata: {} }, depth, streaming);
      for (const metadata of [{}, { staticMetadata: { description: undefined } }, { layoutMetadata: [] }]) {
        expect(await renderedStage(metadata, depth, streaming)).toBe(expected);
      }
    });
  }
}
