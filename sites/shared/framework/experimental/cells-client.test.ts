import { afterEach, beforeEach, expect, test } from "bun:test";
import { callCell, CellCallError, cellClient, CLOSE } from "./cells-client";

const original = {
  WebSocket: globalThis.WebSocket,
  setTimeout: globalThis.setTimeout,
  fetch: globalThis.fetch,
};
let sockets: FakeSocket[];
let reconnects: Array<() => void>;

class FakeSocket {
  sent: unknown[] = [];
  onmessage?: (ev: { data: string }) => void;
  onclose?: (ev: { code: number; reason: string }) => void;

  constructor(readonly url: string) {
    sockets.push(this);
  }

  send(data: string) {
    this.sent.push(JSON.parse(data));
  }

  receive(frame: unknown) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }

  close(code: number = CLOSE.NORMAL, reason = "") {
    this.onclose?.({ code, reason });
  }
}

beforeEach(() => {
  sockets = [];
  reconnects = [];
  Object.assign(globalThis, {
    WebSocket: FakeSocket,
    setTimeout(callback: () => void) {
      reconnects.push(callback);
      return reconnects.length;
    },
  });
});

afterEach(() => {
  Object.assign(globalThis, original);
});

test("actions wait for hello, use encoded paths, and resolve by id", async () => {
  const client = cellClient("SeatMap", "tenant/show", { url: "wss://shop.test" });
  const result = client.action("hold", { seat: "14B" });
  const socket = sockets[0];
  expect(socket.url).toBe("wss://shop.test/__bext/cells/SeatMap/tenant%2Fshow/ws");
  expect(socket.sent).toEqual([]);
  socket.receive({ t: "hello", conn: "c1", cell: "cell1" });
  expect(client.conn).toBe("c1");
  expect(socket.sent).toEqual([{ t: "action", id: 1, name: "hold", args: { seat: "14B" } }]);
  socket.receive({ t: "result", id: 1, ok: true, result: "held" });
  expect(await result).toBe("held");
  client.close();
});

test("a disconnect before hello rejects queued actions and never sends them on reconnect", async () => {
  const client = cellClient("SeatMap", "show", { url: "wss://shop.test" });
  const failed = client.action("hold", { seat: "14B" }).catch((err) => err);
  sockets[0].close(1006);
  expect(await failed).toMatchObject({ code: "disconnected", retryable: false });
  expect(reconnects).toHaveLength(1);
  reconnects.shift()!();
  const reconnected = sockets[1];
  reconnected.receive({ t: "hello", conn: "c2", cell: "cell1" });
  expect(reconnected.sent).toEqual([]);

  const next = client.action("hold", { seat: "15B" });
  expect(reconnected.sent).toEqual([{ t: "action", id: 2, name: "hold", args: { seat: "15B" } }]);
  reconnected.receive({ t: "result", id: 2, ok: true, result: "held" });
  expect(await next).toBe("held");
  client.close();
});

test("a sent action with a lost reply is never retried", async () => {
  const client = cellClient("Counter", "one", { url: "wss://shop.test" });
  const failed = client.action("inc").catch((err) => err);
  sockets[0].receive({ t: "hello", conn: "c1", cell: "cell1" });
  expect(sockets[0].sent).toHaveLength(1);
  sockets[0].close(1006);
  expect(await failed).toMatchObject({ code: "disconnected", retryable: false });
  reconnects.shift()!();
  sockets[1].receive({ t: "hello", conn: "c2", cell: "cell1" });
  expect(sockets[1].sent).toEqual([]);
  client.close();
});

test("queued messages from a failed connection are not replayed either", () => {
  const client = cellClient("Room", "one", { url: "wss://shop.test" });
  client.send("old message");
  sockets[0].close(1006);
  reconnects.shift()!();
  sockets[1].receive({ t: "hello", conn: "c2", cell: "cell1" });
  expect(sockets[1].sent).toEqual([]);
  client.close();
});

test("an explicit close rejects calls and messages and prevents reconnect", async () => {
  const client = cellClient("Room", "one", { url: "wss://shop.test" });
  const failed = client.action("say").catch((err) => err);
  sockets[0].close(1006);
  expect(await failed).toBeInstanceOf(CellCallError);
  client.close();
  reconnects.shift()!();
  expect(sockets).toHaveLength(1);
  await expect(client.action("say")).rejects.toMatchObject({ code: "closed" });
  expect(() => client.send("after close")).toThrow(CellCallError);
});

test("fatal close codes stop reconnecting", async () => {
  const client = cellClient("Room", "one", { url: "wss://shop.test" });
  const failed = client.action("say").catch((err) => err);
  sockets[0].close(CLOSE.FORBIDDEN);
  expect(await failed).toBeInstanceOf(CellCallError);
  expect(reconnects).toHaveLength(0);
  await expect(client.action("say")).rejects.toMatchObject({ code: "closed" });
});

test("HTTP errors without a cell response do not promise a safe retry", async () => {
  Object.assign(globalThis, { fetch: async () => new Response("Bad Gateway", { status: 502 }) });
  const error = await callCell("Counter", "one", "inc").catch((err) => err);
  expect(error).toBeInstanceOf(CellCallError);
  expect(error).toMatchObject({ status: 502, code: "outcome_unknown", retryable: false });
});

test("HTTP cell errors preserve the server's retry decision", async () => {
  Object.assign(globalThis, {
    fetch: async () => Response.json({
      ok: false,
      error: { code: "overloaded", message: "try later", retryable: true, user: false },
    }, { status: 503 }),
  });
  const error = await callCell("Counter", "one", "inc").catch((err) => err);
  expect(error).toMatchObject({ status: 503, code: "overloaded", retryable: true });
});
