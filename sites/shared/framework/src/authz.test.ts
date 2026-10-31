// Tests for the authorization primitive. Pure — no bridge/native needed.

import { describe, expect, test } from "bun:test";
import { defineGate, hasRole, hasAllRoles, hasPermission, AuthorizationError, forbidden } from "./authz";

interface User {
  id: string;
  role: "guest" | "user" | "admin" | "superadmin";
}
interface Post {
  authorId: string;
}

const gate = defineGate<User>(
  {
    "members.view": (u) => hasRole(u, "user", "admin"),
    "admin.access": (u) => hasRole(u, "admin"),
    "post.update": (u, post: Post) => hasRole(u, "admin") || (!!u && post.authorId === u.id),
  },
  { before: (u) => (hasRole(u, "superadmin") ? true : undefined) },
);

describe("role helpers are null-safe", () => {
  test("hasRole reads role/roles, guests are false", () => {
    expect(hasRole({ role: "admin" }, "admin")).toBe(true);
    expect(hasRole({ roles: ["a", "b"] }, "b", "c")).toBe(true);
    expect(hasRole(null, "admin")).toBe(false); // a guest never throws
    expect(hasAllRoles({ roles: ["a", "b"] }, ["a", "b"])).toBe(true);
    expect(hasAllRoles({ roles: ["a"] }, ["a", "b"])).toBe(false);
    expect(hasPermission({ permissions: ["posts.write"] }, "posts.write")).toBe(true);
    expect(hasPermission(null, "posts.write")).toBe(false);
  });
});

describe("allows / denies", () => {
  const guest = null;
  const user: User = { id: "u1", role: "user" };
  const admin: User = { id: "a1", role: "admin" };

  test("role-gated abilities", () => {
    expect(gate.allows(guest, "members.view")).toBe(false);
    expect(gate.allows(user, "members.view")).toBe(true);
    expect(gate.allows(user, "admin.access")).toBe(false);
    expect(gate.allows(admin, "admin.access")).toBe(true);
    expect(gate.denies(guest, "members.view")).toBe(true);
  });

  test("resource-aware ability (ownership)", () => {
    const own: Post = { authorId: "u1" };
    const other: Post = { authorId: "u2" };
    expect(gate.allows(user, "post.update", own)).toBe(true); // owns it
    expect(gate.allows(user, "post.update", other)).toBe(false); // not owner
    expect(gate.allows(admin, "post.update", other)).toBe(true); // admin overrides
  });

  test("unknown ability fails closed", () => {
    expect(gate.allows(admin, "nonexistent")).toBe(false);
  });
});

describe("before hook (super-admin bypass)", () => {
  test("short-circuits every ability", () => {
    const god: User = { id: "s1", role: "superadmin" };
    expect(gate.allows(god, "admin.access")).toBe(true);
    expect(gate.allows(god, "post.update", { authorId: "someone-else" })).toBe(true);
    expect(gate.allows(god, "anything-unregistered")).toBe(true); // before wins over deny-unknown
  });
});

describe("authorize throws AuthorizationError (403)", () => {
  test("throws when denied, silent when allowed", () => {
    const user: User = { id: "u1", role: "user" };
    expect(() => gate.authorize(user, "admin.access")).toThrow(AuthorizationError);
    try {
      gate.authorize(user, "admin.access");
    } catch (e) {
      expect(e).toBeInstanceOf(AuthorizationError);
      expect((e as AuthorizationError).status).toBe(403);
      expect((e as AuthorizationError).ability).toBe("admin.access");
      expect((e as AuthorizationError).toResponse().status).toBe(403);
    }
    expect(() => gate.authorize(user, "members.view")).not.toThrow();
  });

  test("forbidden() gives a 403 Response for PRISM loaders", () => {
    expect(forbidden().status).toBe(403);
    expect(forbidden("nope").status).toBe(403);
  });
});

describe("policy() and for()/abilities() ergonomics", () => {
  test("policy registers resource.action keys", () => {
    const g = defineGate<User>().policy("invoice", {
      view: (u) => hasRole(u, "user", "admin"),
      void: (u) => hasRole(u, "admin"),
    });
    expect(g.names.sort()).toEqual(["invoice.view", "invoice.void"]);
    expect(g.allows({ id: "x", role: "user" }, "invoice.void")).toBe(false);
  });

  test("for(user) binds; abilities() maps a menu", () => {
    const admin: User = { id: "a1", role: "admin" };
    const acl = gate.for(admin);
    expect(acl.can("admin.access")).toBe(true);
    expect(acl.cannot("admin.access")).toBe(false);

    const menu = gate.abilities({ id: "u1", role: "user" }, ["members.view", "admin.access"]);
    expect(menu).toEqual({ "members.view": true, "admin.access": false });
  });
});
