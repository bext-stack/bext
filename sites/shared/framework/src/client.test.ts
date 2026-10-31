import { describe, expect, it } from "bun:test";
import { clientRuntimeBody } from "./client";

function runRedirectedNavigation(href: string, redirectedUrl: string): {
  clicked: boolean;
  fetched: string[];
  location: { origin: string; pathname: string; search: string; hash: string; href: string };
} {
  const listeners: Record<string, (event: any) => void> = {};
  const fetched: string[] = [];
  const location = {
    origin: "https://manage.inklura.fr",
    pathname: "/manage",
    search: "",
    hash: "",
    href: "https://manage.inklura.fr/manage",
  };
  const document = {
    addEventListener(type: string, listener: (event: any) => void) { listeners[type] = listener; },
    getElementById() { return null; },
    querySelectorAll() { return []; },
  };
  const window = {
    scrollY: 0,
    addEventListener() {},
    scrollTo() {},
  };
  const history = { replaceState() {}, pushState() {} };
  const fetch = async (url: string) => {
    fetched.push(url);
    return { ok: true, redirected: true, url: redirectedUrl };
  };
  const noop = () => {};

  new Function(
    "document", "window", "location", "history", "fetch", "URL", "TextDecoder",
    "DOMParser", "CustomEvent", "clearTimeout", "setTimeout", "console",
    clientRuntimeBody({ navigation: true, viewTransitions: false }),
  )(
    document, window, location, history, fetch, URL, TextDecoder,
    class {}, class {}, noop, noop, noop, console,
  );

  const anchor = {
    target: "",
    closest: () => anchor,
    getAttribute: (name: string) => name === "href" ? href : null,
    hasAttribute: () => false,
  };
  let clicked = false;
  listeners.click({
    target: anchor,
    preventDefault() { clicked = true; },
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
  });
  return { clicked, fetched, location };
}

describe("client navigation auth redirects", () => {
  it("hard-navigates to a followed redirect instead of swapping its document main", async () => {
    const result = runRedirectedNavigation(
      "/manage/projects/alpha?view=board",
      "https://manage.inklura.fr/manage/login?denied=1&next=%2Fmanage%2Fprojects%2Falpha%3Fview%3Dboard",
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(result.clicked).toBe(true);
    expect(result.fetched).toEqual(["/manage/projects/alpha?view=board"]);
    expect(result.location.href).toBe(
      "https://manage.inklura.fr/manage/login?denied=1&next=%2Fmanage%2Fprojects%2Falpha%3Fview%3Dboard",
    );
  });

  it("preserves the requested fragment across the hard auth redirect", async () => {
    const result = runRedirectedNavigation(
      "/manage/projects/alpha?view=board#issue-42",
      "https://manage.inklura.fr/manage/login?denied=1&next=%2Fmanage%2Fprojects%2Falpha%3Fview%3Dboard",
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(result.fetched).toEqual(["/manage/projects/alpha?view=board"]);
    expect(result.location.href).toBe(
      "https://manage.inklura.fr/manage/login?denied=1&next=%2Fmanage%2Fprojects%2Falpha%3Fview%3Dboard#issue-42",
    );
  });

  it("does not expose the requested fragment to a cross-origin redirect", async () => {
    const result = runRedirectedNavigation(
      "/manage/projects/alpha#private-panel",
      "https://login.example.test/sign-in?return=manage",
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(result.location.href).toBe("https://login.example.test/sign-in?return=manage");
  });

  it("keeps a fragment supplied by the redirect target", async () => {
    const result = runRedirectedNavigation(
      "/manage/projects/alpha#requested",
      "https://manage.inklura.fr/manage/login?denied=1#server-target",
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(result.location.href).toBe("https://manage.inklura.fr/manage/login?denied=1#server-target");
  });
});
