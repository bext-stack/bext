// Tests for the notifications primitive. Channel transports are injected, so
// no network / real provider is touched; the database channel runs against a
// real bun:sqlite via the ORM.

import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  createNotifier,
  mailChannel,
  smsChannel,
  slackChannel,
  databaseChannel,
  defineChannel,
  type Notification,
} from "./notifications";
import { defineModel, type Executor } from "./orm";
import { migrate } from "./migrate";

interface User {
  id: number;
  name: string;
  email: string;
  phone?: string;
}

const Welcome: Notification<User> = {
  via: () => ["mail", "database"],
  toMail: (u) => ({ subject: "Welcome", html: `<p>Hi ${u.name}</p>` }),
  toDatabase: (u) => ({ type: "welcome", user_id: u.id, read: 0 }),
};

describe("routing / fan-out", () => {
  test("sends only to channels via() lists, collecting per-channel results", async () => {
    const sent: any[] = [];
    const notifier = createNotifier([
      mailChannel({ appId: "t", deliver: async (m) => (sent.push(m), { channel: "mail", ok: true }) }),
      smsChannel({ send: async () => ({ ok: true }) }), // present but not in via()
    ]);
    const res = await notifier.send({ id: 1, name: "Ada", email: "ada@x.co" }, {
      via: () => ["mail"],
      toMail: (u) => ({ subject: "Hi", text: `hi ${u.name}` }),
    });
    expect(res.mail.ok).toBe(true);
    expect(res.sms).toBeUndefined(); // never invoked
    expect(sent[0].to).toEqual(["ada@x.co"]); // recipient email resolved
  });

  test("unknown channel in via() reports an error, doesn't throw", async () => {
    const notifier = createNotifier([]);
    const res = await notifier.send({}, { via: () => ["carrier-pigeon"] });
    expect(res["carrier-pigeon"]).toEqual({ channel: "carrier-pigeon", ok: false, error: "no such channel registered" });
  });

  test("a channel that throws is captured as a failed result, others still run", async () => {
    const notifier = createNotifier([
      defineChannel("boom", async () => {
        throw new Error("kaboom");
      }),
      defineChannel("fine", async () => ({ channel: "fine", ok: true })),
    ]);
    const res = await notifier.send({}, { via: () => ["boom", "fine"] });
    expect(res.boom).toEqual({ channel: "boom", ok: false, error: "kaboom" });
    expect(res.fine.ok).toBe(true);
  });

  test("a channel is skipped when the notification lacks its builder", async () => {
    const notifier = createNotifier([slackChannel({ webhookUrl: "https://hook" })]);
    const res = await notifier.send({}, { via: () => ["slack"] }); // no toSlack
    expect(res.slack.skipped).toBe(true);
    expect(res.slack.ok).toBe(true);
  });
});

describe("built-in channels", () => {
  test("mail: missing recipient email → error", async () => {
    const notifier = createNotifier([mailChannel({ appId: "t", deliver: async () => ({ channel: "mail", ok: true }) })]);
    const res = await notifier.send({ id: 1 }, { via: () => ["mail"], toMail: () => ({ subject: "x" }) });
    expect(res.mail).toEqual({ channel: "mail", ok: false, error: "no recipient email" });
  });

  test("sms: injected transport receives resolved recipient phone", async () => {
    const calls: any[] = [];
    const notifier = createNotifier([smsChannel({ send: async (m) => (calls.push(m), { ok: true, id: "SM1" }) })]);
    const res = await notifier.send({ phone: "+15551234" }, { via: () => ["sms"], toSms: () => ({ text: "code 1234" }) });
    expect(res.sms).toEqual({ channel: "sms", ok: true, id: "SM1", error: undefined });
    expect(calls[0]).toEqual({ to: "+15551234", text: "code 1234" });
  });

  test("slack: default webhook used, injected deliver", async () => {
    let hit = "";
    const notifier = createNotifier([slackChannel({ webhookUrl: "https://hook", deliver: async (url) => ((hit = url), { channel: "slack", ok: true }) })]);
    const res = await notifier.send({}, { via: () => ["slack"], toSlack: () => ({ text: "deploy done" }) });
    expect(res.slack.ok).toBe(true);
    expect(hit).toBe("https://hook");
  });
});

describe("database channel composes with the ORM (real SQLite)", () => {
  test("persists an in-app notification row and returns its id", async () => {
    const db = new Database(":memory:");
    const executor: Executor = {
      rows: (t, p) => db.query(t).all(...(p as any[])) as any[],
      run: (t, p) => {
        const r = db.run(t, ...(p as any[]));
        return { changes: r.changes, lastInsertRowid: Number(r.lastInsertRowid) };
      },
    };
    migrate({ executor }, [
      {
        id: "0001_notifications",
        up: (d) =>
          d.schema.createTable("notifications", (t) => {
            t.id();
            t.text("type").notNull();
            t.integer("user_id").notNull();
            t.integer("read").notNull().default(0);
            t.timestamps();
          }),
      },
    ]);
    const Notifications = defineModel<any>({ table: "notifications", executor, timestamps: true });
    const notifier = createNotifier([
      mailChannel({ appId: "t", deliver: async () => ({ channel: "mail", ok: true }) }),
      databaseChannel({ model: Notifications }),
    ]);

    const res = await notifier.send({ id: 7, name: "Ada", email: "ada@x.co" }, Welcome);
    expect(res.mail.ok).toBe(true);
    expect(res.database.ok).toBe(true);
    expect(res.database.id).toBe("1");
    expect(Notifications.count()).toBe(1);
    expect(Notifications.find(1).type).toBe("welcome");
  });
});
