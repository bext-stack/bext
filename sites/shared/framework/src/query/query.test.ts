import { describe, expect, test } from "bun:test";
import { effect } from "../signals";
import { createQueryClient, createQuery, createMutation } from "./index";

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe("createQuery", () => {
  test("hydrate then createQuery shows synchronous success state", () => {
    const client = createQueryClient();
    client.hydrate({
      queries: [
        { queryKey: ["k"], state: { data: 7, dataUpdatedAt: Date.now(), status: "success" } },
      ],
    });
    const q = createQuery<number>(client, {
      queryKey: ["k"],
      queryFn: async () => { throw new Error("should not run during SSR"); },
      staleTime: 60_000,
    });
    expect(q.status.value).toBe("success");
    expect(q.data.value).toBe(7);
    expect(q.isStale.value).toBe(false);
    q.dispose();
  });

  test("data signal updates fire on refetch", async () => {
    const client = createQueryClient();
    let n = 0;
    const q = createQuery<number>(client, {
      queryKey: ["counter"],
      queryFn: async () => ++n,
    });
    const seen: Array<number | undefined> = [];
    const off = effect(() => { seen.push(q.data.value); });
    await q.refetch();
    await q.refetch();
    expect(q.data.value).toBe(n);
    expect(seen[seen.length - 1]).toBe(n);
    off();
    q.dispose();
  });

  test("error path sets error and status", async () => {
    const client = createQueryClient();
    const q = createQuery<number>(client, {
      queryKey: ["bad"],
      queryFn: async () => { throw new Error("kaboom"); },
      retry: false,
    });
    await q.refetch().catch(() => undefined);
    expect(q.status.value).toBe("error");
    expect(q.isError.value).toBe(true);
    expect(q.error.value?.message).toBe("kaboom");
    q.dispose();
  });

  test("dispose stops gc cleanup countdown by removing observer", async () => {
    const client = createQueryClient({ defaultGcTime: 10 });
    const q = createQuery<number>(client, {
      queryKey: ["gc"],
      queryFn: async () => 1,
    });
    await q.refetch();
    expect(client.getQueryData<number>(["gc"])).toBe(1);
    q.dispose();
    await new Promise((r) => setTimeout(r, 30));
    expect(client.getQueryData(["gc"])).toBeUndefined();
  });
});

describe("createMutation", () => {
  test("mutateAsync resolves with data; signals reflect transitions", async () => {
    const client = createQueryClient();
    const m = createMutation<number, string>(client, {
      mutationFn: async (n) => {
        await new Promise((r) => setTimeout(r, 5));
        return `=${n}`;
      },
    });
    expect(m.isIdle.value).toBe(true);
    const p = m.mutateAsync(3);
    await flush();
    expect(m.isPending.value).toBe(true);
    expect(await p).toBe("=3");
    expect(m.isSuccess.value).toBe(true);
    expect(m.data.value).toBe("=3");
  });

  test("onSuccess fires + onSettled receives data", async () => {
    const client = createQueryClient();
    let success: unknown;
    let settledData: unknown;
    let settledError: unknown;
    const m = createMutation<void, number>(client, {
      mutationFn: async () => 9,
      onSuccess: (d) => { success = d; },
      onSettled: (d, e) => { settledData = d; settledError = e; },
    });
    await m.mutateAsync();
    expect(success).toBe(9);
    expect(settledData).toBe(9);
    expect(settledError).toBeUndefined();
  });

  test("onError fires + status=error", async () => {
    const client = createQueryClient();
    let onErr: unknown;
    const m = createMutation<void, number>(client, {
      mutationFn: async () => { throw new Error("x"); },
      onError: (e) => { onErr = e; },
    });
    await m.mutateAsync().catch(() => undefined);
    expect(m.isError.value).toBe(true);
    expect((onErr as Error).message).toBe("x");
  });

  test("reset returns to idle and clears data/error", async () => {
    const client = createQueryClient();
    const m = createMutation<void, number>(client, {
      mutationFn: async () => 1,
    });
    await m.mutateAsync();
    expect(m.isSuccess.value).toBe(true);
    m.reset();
    expect(m.isIdle.value).toBe(true);
    expect(m.data.value).toBeUndefined();
  });
});
