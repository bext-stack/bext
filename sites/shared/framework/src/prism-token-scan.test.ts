import { afterEach, expect, test } from "bun:test";
import { injectMetadata, runRoute } from "./prism-runtime";
import { safe } from "./jsx";
import { SUSPENSE_CLIENT_RUNTIME } from "./streaming";

const host = globalThis as any;
const previous = host.__bextPrismTokenScan;
afterEach(() => { host.__bextPrismTokenScan = previous; });

function inject(html: string, fragment: string, enabled: boolean) {
  host.__bextPrismTokenScan = enabled;
  return injectMetadata(html, fragment);
}

test("token scans preserve Unicode offsets, casing and raw-text contents", () => {
  const prefix = '<!--İ--><HTML LANG="tr"><HEAD data-label="İ">';
  const raw = '<SCRIPT>const decoy="</head><meta name=description content=keep>";const İ=1;</ScRiPt\r>';
  const css = '<STYLE>.İ{content:"</head>"}</StYlE\n>';
  const tail = '</HEAD><BODY>İ𐐀</BODY></HTML>';
  expect(inject(prefix + raw + '<TITLE>İ old</TITLE>' + css + tail, '<title>İ new</title>', true))
    .toBe(prefix + raw + '<title>İ new</title>' + css + tail);
});

test("case-insensitive raw-text closes require an HTML token boundary", () => {
  const raw = '<ScRiPt>const a="</scriptx><title>keep</title>";</SCRIPT\t>';
  const html = '<HTML><HEAD>' + raw + '<TITLE>old</TITLE><LINK REL="StyleSheet" href="x"></HEAD><BODY>x</BODY></HTML>';
  expect(inject(html, '<title>new</title>', true)).toBe('<HTML><HEAD>' + raw + '<title>new</title><LINK REL="StyleSheet" href="x"></HEAD><BODY>x</BODY></HTML>');
});

test("metadata and CSS placement agree with legacy across mixed-case heads", () => {
  const fragments = ['<title>new</title>', '<meta name="description" content="new">', '<meta name="robots" content="index,follow">', '<link rel="canonical" href="/new">'];
  const tags = ['<TITLE>old</tItLe>', '<META NAME="description" content="old">', '<meta NAME="robots" CONTENT="noindex">', '<LiNk REL="canonical StyleSheet" href="/old">', '<!--<style>ignored</style>-->', '<SCRIPT>const a="<STYLE>ignored</STYLE>";</SCRIPT>', '<STYLE>body{COLOR:RED}</STYLE>', '<LINK REL="StyleSheet" href="/x">'];
  for (let i = 0; i < 256; i++) {
    const head = tags.filter((_, n) => (i & (1 << n)) !== 0).join("");
    const html = '<!doctype html><HTML><HEAD>' + head + '</HEAD><BODY>untouched</BODY></HTML>';
    const fragment = fragments[i % fragments.length];
    expect(inject(html, fragment, true)).toBe(inject(html, fragment, false));
  }
});

test("buffered and split-head streaming preserve Unicode and document order", async () => {
  host.__bextPrismTokenScan = true;
  const envelope = { request: { method: "GET", url: "https://fixture.invalid/p", headers: {}, body: null }, params: {}, searchParams: {} };
  const prefix = '<HTML><HEAD data-x="İ"><SCRIPT>const a="</head>";</SCRIPT>';
  const layout = ({ children }: any) => safe(prefix + '<TITLE>old</TITLE><STYLE>.İ{COLOR:RED}</STYLE></HEAD><BODY>' + children + '</BODY></HTML>');
  const args = { Page: () => safe('<p>İ𐐀</p>'), layouts: [layout], staticMetadata: { title: "İ new" }, envelope };
  const buffered: any = await runRoute(args);
  const chunks: string[] = [];
  const splitLayout = ({ children }: any) => (async function* () {
    yield prefix.slice(0, 19);
    yield prefix.slice(19);
    yield '<TITLE>old</TITLE><STYLE>.İ{COLOR:RED}</STYLE></HEAD><BODY>';
    yield String(children);
    yield '</BODY></HTML>';
  })();
  await runRoute({ ...args, layouts: [splitLayout], chunkSink: (s: string) => chunks.push(s) } as any);
  const expected = '<!DOCTYPE html>' + prefix + '<title>İ new</title><STYLE>.İ{COLOR:RED}</STYLE>' + SUSPENSE_CLIENT_RUNTIME + '</HEAD><BODY><p>İ𐐀</p></BODY></HTML>';
  expect(buffered.body).toBe(expected);
  expect(chunks.join("").replace('<!--bext-shell-end-->', '')).toBe(expected);
});

test("the host flag never reads the environment or marks a pure render impure", async () => {
  const originalProcess = host.process;
  const originalImpure = host.__bextImpure;
  try {
    host.process = { env: new Proxy({}, { get() { throw new Error("unexpected environment read"); } }) };
    for (const enabled of [false, true]) {
      host.__bextPrismTokenScan = enabled;
      host.__bextImpure = false;
      expect(injectMetadata('<html><head><title>old</title></head></html>', '<title>new</title>')).toContain('<title>new</title>');
      expect(host.__bextImpure).toBe(false);
    }
  } finally {
    host.process = originalProcess;
    host.__bextImpure = originalImpure;
  }
});

test("backward closing-tag searches terminate at offset zero for headless fragments", async () => {
  host.__bextPrismTokenScan = true;
  const envelope = { request: { method: "GET", url: "https://fixture.invalid/p", headers: {}, body: null }, params: {}, searchParams: {} };
  for (const fragment of ['</div>', '</html>', '</BODY>', '</BODY></HTML>']) {
    const result: any = await runRoute({ Page: () => safe(fragment), layouts: [], envelope });
    expect(result.body).toBe(SUSPENSE_CLIENT_RUNTIME + fragment);
  }
});
