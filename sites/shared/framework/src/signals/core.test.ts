import { describe, expect, test } from "bun:test";
import { signal, computed, effect, batch, untracked, isSignal } from "./core";

describe("signal", () => {
  test("get/set", () => {
    const s = signal(1);
    expect(s.value).toBe(1);
    s.value = 2;
    expect(s.value).toBe(2);
  });

  test("Object.is short-circuit (no notify on identical write)", () => {
    const s = signal(1);
    let runs = 0;
    effect(() => { void s.value; runs++; });
    expect(runs).toBe(1);
    s.value = 1;
    expect(runs).toBe(1);
    s.value = 2;
    expect(runs).toBe(2);
  });

  test("peek does not subscribe", () => {
    const s = signal(1);
    let runs = 0;
    effect(() => { void s.peek(); runs++; });
    expect(runs).toBe(1);
    s.value = 99;
    expect(runs).toBe(1);
  });

  test("isSignal positive/negative", () => {
    expect(isSignal(signal(0))).toBe(true);
    expect(isSignal(computed(() => 1))).toBe(true);
    expect(isSignal(0)).toBe(false);
    expect(isSignal(null)).toBe(false);
    expect(isSignal({ value: 1 })).toBe(false);
  });
});

describe("effect", () => {
  test("re-runs on dep change", () => {
    const s = signal(1);
    const seen: number[] = [];
    effect(() => { seen.push(s.value); });
    s.value = 2;
    s.value = 3;
    expect(seen).toEqual([1, 2, 3]);
  });

  test("dispose stops re-runs", () => {
    const s = signal(1);
    const seen: number[] = [];
    const stop = effect(() => { seen.push(s.value); });
    s.value = 2;
    stop();
    s.value = 3;
    s.value = 4;
    expect(seen).toEqual([1, 2]);
  });

  test("cleanup runs before next run + on dispose", () => {
    const s = signal(1);
    const log: string[] = [];
    const stop = effect(() => {
      const captured = s.value;
      log.push(`run:${captured}`);
      return () => log.push(`cleanup:${captured}`);
    });
    s.value = 2;
    stop();
    expect(log).toEqual(["run:1", "cleanup:1", "run:2", "cleanup:2"]);
  });

  test("untracked does not subscribe", () => {
    const a = signal(1);
    const b = signal(10);
    const seen: number[] = [];
    effect(() => {
      seen.push(a.value + untracked(() => b.value));
    });
    a.value = 2;
    expect(seen).toEqual([11, 12]);
    b.value = 100; // not subscribed; no re-run
    expect(seen).toEqual([11, 12]);
    a.value = 3;
    expect(seen).toEqual([11, 12, 103]);
  });
});

describe("computed", () => {
  test("memoizes until input changes", () => {
    const s = signal(2);
    let runs = 0;
    const c = computed(() => { runs++; return s.value * 10; });
    expect(c.value).toBe(20);
    expect(c.value).toBe(20);
    expect(runs).toBe(1);
    s.value = 3;
    expect(c.value).toBe(30);
    expect(runs).toBe(2);
  });

  test("read-only", () => {
    const c = computed(() => 1);
    expect(() => { (c as any).value = 2; }).toThrow();
  });

  test("chained computeds", () => {
    const a = signal(1);
    const b = computed(() => a.value + 1);
    const c = computed(() => b.value * 10);
    expect(c.value).toBe(20);
    a.value = 5;
    expect(c.value).toBe(60);
  });
});

describe("batch", () => {
  test("collapses notifications", () => {
    const a = signal(1);
    const b = signal(2);
    let runs = 0;
    effect(() => { void a.value; void b.value; runs++; });
    expect(runs).toBe(1);
    batch(() => {
      a.value = 10;
      b.value = 20;
    });
    expect(runs).toBe(2); // one batch → one re-run
  });

  test("nested batches collapse to outer", () => {
    const s = signal(0);
    let runs = 0;
    effect(() => { void s.value; runs++; });
    batch(() => {
      s.value = 1;
      batch(() => {
        s.value = 2;
        s.value = 3;
      });
      s.value = 4;
    });
    expect(runs).toBe(2); // initial + one final
  });

  test("batch returns the function's value", () => {
    expect(batch(() => 42)).toBe(42);
  });
});

describe("diamond dependency", () => {
  test("each effect runs at most once after a batched root update", () => {
    const root = signal(1);
    const a = computed(() => root.value + 1);
    const b = computed(() => root.value * 10);
    let runs = 0;
    effect(() => { void a.value; void b.value; runs++; });
    expect(runs).toBe(1);
    batch(() => { root.value = 5; });
    expect(runs).toBe(2);
  });
});

describe("dynamic dependency pruning", () => {
  test("effect stops re-running when it stops reading a signal", () => {
    const cond = signal(true);
    const a = signal(1);
    const b = signal(100);
    const seen: number[] = [];
    effect(() => {
      seen.push(cond.value ? a.value : b.value);
    });
    expect(seen).toEqual([1]);
    a.value = 2;
    expect(seen).toEqual([1, 2]);
    cond.value = false;
    expect(seen).toEqual([1, 2, 100]);
    // After branch flip, `a` should no longer be a dep.
    a.value = 999;
    expect(seen).toEqual([1, 2, 100]);
    // …but `b` is.
    b.value = 200;
    expect(seen).toEqual([1, 2, 100, 200]);
  });

  test("computed prunes deps too", () => {
    const cond = signal(true);
    const a = signal(1);
    const b = signal(100);
    let runs = 0;
    const c = computed(() => {
      runs++;
      return cond.value ? a.value : b.value;
    });
    expect(c.value).toBe(1);
    expect(runs).toBe(1);
    cond.value = false;
    expect(c.value).toBe(100);
    expect(runs).toBe(2);
    a.value = 999; // no longer a dep — should NOT re-run
    expect(c.value).toBe(100);
    expect(runs).toBe(2);
  });
});

describe("error isolation", () => {
  test("effect that throws does not break later effects", () => {
    const s = signal(1);
    const seen: number[] = [];
    effect(() => { if (s.value > 1) throw new Error("boom"); });
    effect(() => { seen.push(s.value); });
    s.value = 2;
    s.value = 3;
    expect(seen).toEqual([1, 2, 3]);
  });
});
