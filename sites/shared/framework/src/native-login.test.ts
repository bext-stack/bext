import { describe, expect, test } from "bun:test";
import { NativeLoginError, nativePasswordLogin } from "./native-login";

describe("nativePasswordLogin", () => {
  test("returns all tenants when a workspace choice is required", async () => {
    const result = await nativePasswordLogin({
      issuer: "https://auth.example",
      email: "person@example.com",
      password: "secret",
      fetcher: async () => new Response(JSON.stringify({
        status: "tenant_selection_required",
        tenants: [{ id: "tenant-a", name: "A" }, { id: "tenant-b", name: "B" }],
      })),
    });
    expect(result.kind).toBe("tenant_selection_required");
    if (result.kind === "tenant_selection_required") expect(result.tenants).toHaveLength(2);
  });

  test("forwards the selected tenant and returns the authenticated user", async () => {
    let requestBody: Record<string, string> = {};
    const result = await nativePasswordLogin({
      issuer: "https://auth.example/",
      email: "person@example.com",
      password: "secret",
      tenantId: "tenant-b",
      fetcher: async (url, init) => {
        expect(url).toBe("https://auth.example/api/v1/auth/login");
        requestBody = JSON.parse(String(init?.body));
        return new Response(JSON.stringify({ user: { id: "user-b", tenant_id: "tenant-b" }, token: "session-token" }));
      },
    });
    expect(requestBody.tenant_id).toBe("tenant-b");
    expect(result).toEqual({ kind: "success", user: { id: "user-b", tenant_id: "tenant-b" }, token: "session-token", sessionId: undefined });
  });

  test("maps credential failures without exposing the upstream body", async () => {
    await expect(nativePasswordLogin({
      issuer: "https://auth.example",
      email: "person@example.com",
      password: "wrong",
      fetcher: async () => new Response("database detail", { status: 401 }),
    })).rejects.toEqual(expect.objectContaining({
      status: 401,
      code: "invalid_credentials",
    }));
  });
});
