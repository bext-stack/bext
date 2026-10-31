// Tests for the jobs primitive, using the in-memory dispatcher (no SDK/network).

import { describe, expect, test } from "bun:test";
import { createJobs, memoryDispatcher, type JobDef } from "./jobs";

function setup(jobDefs: Record<string, JobDef>) {
  const disp = memoryDispatcher();
  const jobs = createJobs({ jobs: jobDefs, dispatcher: disp });
  disp.bind(jobs);
  return { jobs, disp };
}

describe("dispatch + process", () => {
  test("dispatch enqueues; drain routes to the typed handler", async () => {
    const seen: any[] = [];
    const { jobs, disp } = setup({
      sendInvoice: { handler: (p: { orderId: string }, ctx) => void seen.push({ p, attempt: ctx.attempt }) },
    });
    const id = await jobs.dispatch("sendInvoice", { orderId: "o1" });
    expect(id).toMatch(/^mem-/);
    expect(disp.pending.length).toBe(1);

    const results = await disp.drain();
    expect(results).toEqual([{ job: "sendInvoice", ok: true, attempt: 1 }]);
    expect(seen).toEqual([{ p: { orderId: "o1" }, attempt: 1 }]);
    expect(disp.pending.length).toBe(0);
  });

  test("routes multiple job types by name", async () => {
    const log: string[] = [];
    const { jobs, disp } = setup({
      a: { handler: () => void log.push("a") },
      b: { handler: () => void log.push("b") },
    });
    await jobs.dispatch("a", {});
    await jobs.dispatch("b", {});
    await disp.drain();
    expect(log.sort()).toEqual(["a", "b"]);
  });

  test("unknown job / malformed envelope don't throw", async () => {
    const { jobs } = setup({ a: { handler: () => {} } });
    expect(await jobs.process(JSON.stringify({ job: "nope", payload: {}, attempt: 1 }))).toMatchObject({ ok: false, error: "no such job" });
    expect(await jobs.process("{not json")).toMatchObject({ ok: false, error: "malformed envelope" });
  });
});

describe("retries", () => {
  test("a throwing handler re-enqueues (attempt+1) until maxAttempts, then gives up", async () => {
    let calls = 0;
    const { jobs, disp } = setup({
      flaky: {
        maxAttempts: 3,
        handler: () => {
          calls++;
          throw new Error("boom");
        },
      },
    });
    await jobs.dispatch("flaky", {});
    const results = await disp.drain(); // drain processes retries too (re-pushed each fail)
    expect(calls).toBe(3); // attempts 1,2,3
    // last result is the final give-up (not retried)
    const last = results[results.length - 1];
    expect(last).toMatchObject({ job: "flaky", ok: false, attempt: 3, error: "boom" });
    expect(last.retried).toBeUndefined();
    // earlier results were retried
    expect(results[0]).toMatchObject({ attempt: 1, retried: true });
  });

  test("a handler that recovers on a later attempt succeeds", async () => {
    const { jobs, disp } = setup({
      eventually: {
        maxAttempts: 5,
        handler: (_p, ctx) => {
          if (ctx.attempt < 3) throw new Error("not yet");
        },
      },
    });
    await jobs.dispatch("eventually", {});
    const results = await disp.drain();
    expect(results[results.length - 1]).toMatchObject({ ok: true, attempt: 3 });
  });

  test("default maxAttempts is 1 (no retry)", async () => {
    let calls = 0;
    const { jobs, disp } = setup({ once: { handler: () => { calls++; throw new Error("x"); } } });
    await jobs.dispatch("once", {});
    await disp.drain();
    expect(calls).toBe(1);
  });
});

describe("dispatcher selection", () => {
  test("no dispatcher and no appId throws with guidance", () => {
    expect(() => createJobs({ jobs: { a: { handler: () => {} } } }).dispatch("a", {})).toThrow(/appId|dispatcher/);
  });
});
