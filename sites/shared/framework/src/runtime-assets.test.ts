import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Window } from "happy-dom";
import { clientRuntime, clientRuntimeBody, clientRuntimeExternal } from "./client";
import { EDITORIAL_TEXT_JS } from "./editorial-text";
import { FORM_CLIENT_RUNTIME } from "./form";
import { getInspectScript } from "./inspect";
import { islandScript } from "./island";
import { INKLURA_LOGIN_CLIENT_SCRIPT, NATIVE_LOGIN_CLIENT_SCRIPT } from "./native-login-client";
import { pageLifecycleBody } from "./page-lifecycle";
import {
  DEV_ERROR_CSS,
  NATIVE_LOGIN_BUSY_CSS,
  NATIVE_LOGIN_INKLURA_CSS,
  NATIVE_LOGIN_LEGACY_CSS,
  RUNTIME_ASSET_MANIFEST,
} from "./runtime-assets/generated/manifest";
import { serverIslandScript } from "./server-island";
import { SUSPENSE_CLIENT_RUNTIME } from "./streaming";

const ASSETS_DIR = join(import.meta.dir, "runtime-assets");
const GENERATED_DIR = join(ASSETS_DIR, "generated");

describe("CLI-04 runtime assets pipeline", () => {
  test("every manifest entry maps to an existing source module and matching generated file", () => {
    const entries = Object.values(RUNTIME_ASSET_MANIFEST);
    expect(entries.length).toBeGreaterThanOrEqual(20);
    for (const entry of entries) {
      const srcPath = join(ASSETS_DIR, entry.source);
      const outPath = join(GENERATED_DIR, entry.output);
      expect(existsSync(srcPath)).toBe(true);
      expect(existsSync(outPath)).toBe(true);
      const actual = readFileSync(outPath, "utf8").trim();
      const digest = createHash("sha256").update(actual, "utf8").digest("hex");
      expect(digest).toBe(entry.sha256);
      expect(Buffer.byteLength(actual, "utf8")).toBe(entry.bytes);
      expect(actual.toLowerCase()).not.toContain("</script");
    }
  });

  test("CSS runtime assets are bundled from real .css source files", () => {
    expect(NATIVE_LOGIN_LEGACY_CSS).toContain("@keyframes native-login-spin");
    expect(NATIVE_LOGIN_LEGACY_CSS).toContain(".native-login-choice");
    expect(NATIVE_LOGIN_INKLURA_CSS).toContain(".native-login-modal");
    expect(NATIVE_LOGIN_INKLURA_CSS).toContain("calc(100% - 32px)");
    expect(NATIVE_LOGIN_BUSY_CSS).toContain(".native-login-busy-spin");
    expect(DEV_ERROR_CSS).toContain(".badge");
    expect(DEV_ERROR_CSS).toContain("PRISM".toLowerCase().slice(0, 0) + ".stack");
  });

  test("SUSPENSE_CLIENT_RUNTIME swaps placeholder with resolved template in DOM", () => {
    expect(SUSPENSE_CLIENT_RUNTIME.startsWith("<script>")).toBe(true);
    expect(SUSPENSE_CLIENT_RUNTIME.endsWith("</script>")).toBe(true);
    const win = new Window({ url: "https://example.test/" });
    win.document.body.innerHTML =
      '<bext-suspense data-id="7"><span>loading</span></bext-suspense>' +
      '<template data-suspense-real="7"><p id="done">Resolved</p></template>';
    const body = SUSPENSE_CLIENT_RUNTIME.slice(8, -9);
    new Function("window", "document", body)(win, win.document);
    (win as any).__bextSuspense.swap(7);
    expect(win.document.querySelector("#done")?.textContent).toBe("Resolved");
    expect(win.document.querySelector("bext-suspense")).toBeNull();
  });

  test("EDITORIAL_TEXT_JS installs window.InkluraEditorialText and preserves links", () => {
    const win = new Window({ url: "https://example.test/" });
    new Function("window", "document", EDITORIAL_TEXT_JS)(win, win.document);
    const api = (win as any).InkluraEditorialText;
    expect(api).toBeDefined();
    const result = api.htmlWithLinks('<p>Visit <a href="https://bext.dev">Bext</a> now.</p>', "Check Bext today.");
    expect(result).toContain('href="https://bext.dev"');
    expect(result).toContain(">Bext</a>");
    expect(api.plain("<p>Hello</p><script>alert(1)</script>")).toBe("Hello");
  });

  test("getInspectScript posts bext:inspect-ready handshake to parent window", () => {
    const html = getInspectScript();
    expect(html).toContain('data-bext-inspect="1"');
    const inner = html.replace(/^<script[^>]*>/, "").replace(/<\/script>$/, "");
    const posted: unknown[] = [];
    const fakeWin = {
      parent: {
        postMessage(msg: unknown, origin: string) {
          posted.push({ msg, origin });
        },
      },
    };
    const fakeDoc = { readyState: "complete", addEventListener() {} };
    new Function("window", "document", "location", inner)(
      fakeWin,
      fakeDoc,
      { href: "https://preview.test/home" },
    );
    expect(posted).toHaveLength(1);
    expect((posted[0] as any).msg.type).toBe("bext:inspect-ready");
    expect((posted[0] as any).msg.v).toBe(1);
    expect((posted[0] as any).msg.href).toBe("https://preview.test/home");
  });

  test("all client runtime exports parse cleanly and never embed </script>", () => {
    for (const code of [
      clientRuntimeBody({ navigation: true, liveReload: true }),
      clientRuntimeBody({ navigation: false, liveReload: "sse" }),
      clientRuntimeBody({ navigation: false, liveReload: "poll" }),
      FORM_CLIENT_RUNTIME.slice(8, -9),
      String(serverIslandScript()).slice(8, -9),
      pageLifecycleBody(),
      EDITORIAL_TEXT_JS,
      INKLURA_LOGIN_CLIENT_SCRIPT,
      NATIVE_LOGIN_CLIENT_SCRIPT,
    ]) {
      expect(code.toLowerCase()).not.toContain("</script");
      expect(() => new Function(code)).not.toThrow();
    }
    expect(clientRuntimeBody({ navigation: false, liveReload: false })).toBe("");
    expect(String(clientRuntime({ navigation: true }))).toContain("data-bext-runtime");
    const extRuntime = String(clientRuntimeExternal("/_bext/runtime/navigate.abc123.js", { navigation: true }));
    expect(extRuntime).toContain('data-bext-runtime-config type="application/json"');
    expect(extRuntime).toContain('src="/_bext/runtime/navigate.abc123.js" defer');
    const islandHtml = String(islandScript("/islands</script>"));
    expect(islandHtml.startsWith('<script type="module">') || islandHtml.startsWith('\x01<script type="module">')).toBe(true);
    expect(islandHtml.slice(0, -9).toLowerCase()).not.toContain("</script");
  });
});
