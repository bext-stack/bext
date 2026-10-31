// Tests for the event bus. Pure — no bridge needed.

import { describe, expect, test } from "bun:test";
import { createEventBus, subscribe } from "./events";

interface Events {
  "user.registered": { id: string; email: string };
  "order.paid": { orderId: string; amount: number };
  ping: void;
}

describe("typed fan-out", () => {
  test("emit fans out to every listener with the typed payload", async () => {
    const bus = createEventBus<Events>();
    const seen: string[] = [];
    bus.on("user.registered", (u) => void seen.push(`welcome:${u.email}`));
    bus.on("user.registered", (u) => void seen.push(`provision:${u.id}`));
    await bus.emit("user.registered", { id: "u1", email: "a@b.co" });
    expect(seen.sort()).toEqual(["provision:u1", "welcome:a@b.co"]);
  });

  test("emit awaits async listeners", async () => {
    const bus = createEventBus<Events>();
    let done = false;
    bus.on("order.paid", async () => {
      await new Promise((r) => setTimeout(r, 5));
      done = true;
    });
    await bus.emit("order.paid", { orderId: "o1", amount: 10 });
    expect(done).toBe(true);
  });

  test("no listeners → emit is a no-op", async () => {
    const bus = createEventBus<Events>();
     expect(bus.emit("ping", undefined)).resolves.toBeUndefined();
  });
});

describe("subscription lifecycle", () => {
  test("on returns an unsubscribe; off removes", async () => {
    const bus = createEventBus<Events>();
    let n = 0;
    const off = bus.on("ping", () => void n++);
    await bus.emit("ping", undefined);
    off();
    await bus.emit("ping", undefined);
    expect(n).toBe(1);
    expect(bus.listenerCount("ping")).toBe(0);
  });

  test("once fires exactly once", async () => {
    const bus = createEventBus<Events>();
    let n = 0;
    bus.once("ping", () => void n++);
    await bus.emit("ping", undefined);
    await bus.emit("ping", undefined);
    expect(n).toBe(1);
  });

  test("removeAll clears listeners", async () => {
    const bus = createEventBus<Events>();
    bus.on("ping", () => {});
    bus.on("order.paid", () => {});
    bus.removeAll("ping");
    expect(bus.listenerCount("ping")).toBe(0);
    expect(bus.listenerCount("order.paid")).toBe(1);
    bus.removeAll();
    expect(bus.listenerCount("order.paid")).toBe(0);
  });
});

describe("error handling", () => {
  test("a failing listener doesn't stop the others; error surfaces after", async () => {
    const bus = createEventBus<Events>();
    const ran: string[] = [];
    bus.on("ping", () => {
      ran.push("a");
      throw new Error("boom");
    });
    bus.on("ping", () => void ran.push("b"));
     expect(bus.emit("ping", undefined)).rejects.toThrow("boom");
    expect(ran.sort()).toEqual(["a", "b"]); // both ran
  });

  test("multiple failures → AggregateError", async () => {
    const bus = createEventBus<Events>();
    bus.on("ping", () => {
      throw new Error("x");
    });
    bus.on("ping", () => {
      throw new Error("y");
    });
     expect(bus.emit("ping", undefined)).rejects.toThrow(AggregateError);
  });
});

describe("subscribe() helper", () => {
  test("registers a listener map (incl. arrays) and returns a single unsub", async () => {
    const bus = createEventBus<Events>();
    const seen: string[] = [];
    const off = subscribe(bus, {
      "user.registered": [(u) => void seen.push(`a:${u.id}`), (u) => void seen.push(`b:${u.id}`)],
      "order.paid": (o) => void seen.push(`paid:${o.orderId}`),
    });
    await bus.emit("user.registered", { id: "u1", email: "x" });
    await bus.emit("order.paid", { orderId: "o1", amount: 1 });
    expect(seen.sort()).toEqual(["a:u1", "b:u1", "paid:o1"]);
    off();
    expect(bus.listenerCount("user.registered")).toBe(0);
    expect(bus.listenerCount("order.paid")).toBe(0);
  });
});
