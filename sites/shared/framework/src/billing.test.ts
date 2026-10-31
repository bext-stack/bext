// Tests for the billing module. The Stripe transport is injected (a mock), so
// no network; webhook verification is exercised against self-signed payloads.

import { describe, expect, test } from "bun:test";
import {
  createBilling,
  subscribed,
  encodeForm,
  verifyStripeSignature,
  constructEvent,
  signStripePayload,
  type BillingRequest,
  type Subscription,
} from "./billing";

describe("form encoding (Stripe bracket nesting)", () => {
  test("flat + nested arrays/objects", () => {
    const s = encodeForm({
      mode: "subscription",
      line_items: [{ price: "price_1", quantity: 2 }],
      metadata: { plan: "pro" },
      empty: undefined,
    });
    // order is stable (object key order)
    expect(s).toBe(
      "mode=subscription&line_items%5B0%5D%5Bprice%5D=price_1&line_items%5B0%5D%5Bquantity%5D=2&metadata%5Bplan%5D=pro",
    );
  });
});

describe("client over a mock Stripe transport", () => {
  function mock(): { billing: ReturnType<typeof createBilling>; calls: any[] } {
    const calls: any[] = [];
    const request: BillingRequest = async (method, path, form) => {
      calls.push({ method, path, form });
      if (path === "/v1/checkout/sessions") return { id: "cs_1", url: "https://checkout.stripe/cs_1" };
      if (path === "/v1/billing_portal/sessions") return { id: "bps_1", url: "https://portal/bps_1" };
      if (path === "/v1/subscriptions" && method === "GET")
        return { data: [{ id: "sub_1", status: "active", customer: form?.customer }] };
      if (path.startsWith("/v1/subscriptions/") && method === "DELETE") return { id: "sub_1", status: "canceled" };
      if (path.startsWith("/v1/subscriptions/") && method === "POST") return { id: "sub_1", status: "active", cancel_at_period_end: true };
      if (path === "/v1/customers") return { id: "cus_1", email: form?.email };
      return {};
    };
    return { billing: createBilling({ request }), calls };
  }

  test("checkoutSession posts line_items + urls, returns the url", async () => {
    const { billing, calls } = mock();
    const s = await billing.checkoutSession({ priceId: "price_1", successUrl: "https://ok", cancelUrl: "https://no", customer: "cus_1" });
    expect(s.url).toBe("https://checkout.stripe/cs_1");
    expect(calls[0].form.line_items[0].price).toBe("price_1");
    expect(calls[0].form.mode).toBe("subscription");
  });

  test("listSubscriptions unwraps data; subscribed() reads active/trialing", async () => {
    const { billing } = mock();
    const subs = await billing.listSubscriptions({ customer: "cus_1" });
    expect(subs[0].id).toBe("sub_1");
    expect(subscribed(subs)).toBe(true);
    expect(subscribed([{ id: "x", status: "canceled" }] as Subscription[])).toBe(false);
  });

  test("cancelSubscription: DELETE vs at-period-end POST", async () => {
    const { billing, calls } = mock();
    const now = await billing.cancelSubscription("sub_1");
    expect(now.status).toBe("canceled");
    expect(calls[0].method).toBe("DELETE");
    const later = await billing.cancelSubscription("sub_1", { atPeriodEnd: true });
    expect(later.cancel_at_period_end).toBe(true);
    expect(calls[1].method).toBe("POST");
  });

  test("portalSession returns the url", async () => {
    const { billing } = mock();
    expect((await billing.portalSession({ customer: "cus_1", returnUrl: "https://back" })).url).toBe("https://portal/bps_1");
  });
});

describe("webhook signature verification", () => {
  const secret = "whsec_test";
  const payload = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });

  test("a freshly-signed payload verifies", () => {
    const now = Math.floor(Date.now() / 1000);
    const header = signStripePayload(payload, secret, now);
    expect(verifyStripeSignature(payload, header, secret)).toBe(true);
    expect(constructEvent(payload, header, secret).type).toBe("checkout.session.completed");
  });

  test("a tampered payload fails", () => {
    const now = Math.floor(Date.now() / 1000);
    const header = signStripePayload(payload, secret, now);
    expect(verifyStripeSignature(payload + " ", header, secret)).toBe(false);
    expect(constructEvent(payload + " ", header, secret)).toBeNull();
  });

  test("the wrong secret fails", () => {
    const now = Math.floor(Date.now() / 1000);
    const header = signStripePayload(payload, secret, now);
    expect(verifyStripeSignature(payload, header, "whsec_other")).toBe(false);
  });

  test("an old timestamp fails the replay tolerance", () => {
    const old = Math.floor(Date.now() / 1000) - 3600;
    const header = signStripePayload(payload, secret, old);
    expect(verifyStripeSignature(payload, header, secret, 300)).toBe(false);
  });

  test("a malformed header fails", () => {
    expect(verifyStripeSignature(payload, "garbage", secret)).toBe(false);
    expect(verifyStripeSignature(payload, null, secret)).toBe(false);
  });
});
