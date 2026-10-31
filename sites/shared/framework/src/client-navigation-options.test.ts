import { afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { clientRuntimeBody } from "./client";
import { pageLifecycleBody, scopePageScripts } from "./page-lifecycle";
const windows: Window[] = [];
afterEach(() => { for (const win of windows.splice(0)) win.happyDOM.cancelAsync(); });
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
function fixture(navigationContext?: Record<string, string>) {
  const win: any = new Window({ url: "https://example.test/app/a", settings: { enableJavaScriptEvaluation: true } }); windows.push(win);
  win.document.write('<html><head><meta name="bext-shell" content="same"></head><body><aside><a id="go" href="/app/b">B</a></aside><main>Initial</main></body></html>');
  const requests: any[] = [], events: string[] = [];
  win.fetch = (path: string, options: any) => new Promise((resolve, reject) => requests.push({ path, options, resolve, reject }));
  for (const name of ['start', 'end', 'cancel', 'error']) win.document.addEventListener('bext:navigation-' + name, (e: any) => events.push(name + ':' + e.detail.path));
  win.eval(pageLifecycleBody()); win.eval(clientRuntimeBody({ navigationRoot: '/app', hardNavigationParams: ['site', 'place'], navigationContext, prefetch: false, softErrors: true, viewTransitions: false }));
  const response = (body: string) => ({ ok: true, redirected: false, body: null, text: async () => '<html data-bext-shell="same"><body>' + scopePageScripts('<main>' + body + '</main>') + '</body></html>' });
  return { win, requests, events, response };
}
test('same-context filters retain the shell; changed, conflicting and unconfigured contexts stay native', async () => {
  const { win, requests, response } = fixture({ site: 'first' });
  const link = win.document.getElementById('go');
  link.href = '/app/b?site=first&days=7'; link.click();
  expect(requests).toHaveLength(1); expect(requests[0].options.headers['X-Bext-Nav']).toBe('1');
  requests[0].resolve(response('Week')); await settle();
  expect(win.location.search).toBe('?site=first&days=7');
  win.document.cookie = 'seo_ctx_site=second';
  for (const query of ['site=second', 'site=first&site=second', 'place=here']) {
    link.href = '/app/b?' + query;
    const click = new win.MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
  }
  expect(requests).toHaveLength(1);
  const strict = fixture(); strict.win.__bextNavigate('/app/b?site=first');
  expect(strict.requests).toHaveLength(0);
});
test('context values cannot close the inline runtime script', () => {
  const script = clientRuntimeBody({ navigationContext: { site: '</script><script>alert(1)</script>' } });
  expect(script).not.toContain('</script>');
  expect(() => new Function(script)).not.toThrow();
});
test('programmatic filters use relative URLs, replace history and cancel page reads', async () => {
  const { win, requests, events, response } = fixture();
  win.__bextPage.run((_w: any, _g: any, _s: any, _d: any, fetch: any) => fetch('/api/data'));
  win.__bextNavigate('?filter=one', { replace: true });
  expect(requests[0].options.signal.aborted).toBe(true);
  expect(requests[1].path).toBe('/app/a?filter=one');
  expect(requests[1].options.headers['X-Bext-Shell']).toBe('same');
  requests[1].resolve(response('Filtered')); await settle();
  expect(win.location.search).toBe('?filter=one'); expect(win.history.length).toBe(1);
  expect(events).toEqual(['start:/app/a?filter=one', 'end:/app/a?filter=one']);
});
test('failed navigation retains usable content and can retry without an obsolete completion', async () => {
  const { win, requests, events, response } = fixture();
  win.__bextNavigate('/app/b'); requests[0].reject(Error('offline')); await settle();
  expect(win.location.pathname).toBe('/app/a'); expect(win.document.querySelector('main').textContent).toBe('Initial');
  expect(events).toEqual(['start:/app/b', 'cancel:/app/b', 'error:/app/b']);
  win.__bextNavigate('/app/b'); win.__bextNavigate('/app/c'); requests[2].resolve(response('Current')); await settle(); requests[1].resolve(response('Stale')); await settle();
  expect(win.location.pathname).toBe('/app/c'); expect(events.at(-1)).toBe('end:/app/c'); expect(events.filter(x => x === 'end:/app/b')).toHaveLength(0);
});
test('revisits do not duplicate page handlers; consumed and modified clicks stay native', async () => {
  const { win, requests, response } = fixture(); let clicks = 0; win.clicked = () => clicks++;
  const content = '<button id="action">Save</button><script>document.addEventListener("click",function(e){if(e.target.id==="action")window.clicked();});</script>';
  for (let visit = 0; visit < 3; visit++) {
    win.__bextNavigate('/app/b', { force: true }); requests.at(-1).resolve(response(content)); await settle(); win.document.getElementById('action').click();
  }
  expect(clicks).toBe(3);
  const a = win.document.getElementById('go');
  const event = new win.MouseEvent('click', { bubbles: true, cancelable: true }); event.preventDefault(); a.dispatchEvent(event);
  a.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
  a.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true, button: 1 }));
  expect(requests).toHaveLength(3);
  a.dispatchEvent(new win.MouseEvent('mouseover', { bubbles: true })); await new Promise(r => setTimeout(r, 80)); expect(requests).toHaveLength(3);
});
