// Chromium regression: cancelled callbacks must be collectible while the document lives.
import assert from 'node:assert/strict';
export async function checkPageLifecycleMemory(browser, bootstrap) {
 const page = await browser.newPage();
 try {
  await page.setContent('<main></main>');
  await page.evaluate(() => {
   window.fetch = (_, opts) => new Promise((resolve, reject) => opts.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }));
  });
  await page.addScriptTag({ content: bootstrap });
  await page.evaluate(async () => {
   window.refs = [];
   for (let visit = 0; visit < 40; visit++) {
    (() => {
     const captured = { data: new Uint8Array(64 * 1024) };
     window.refs.push(new WeakRef(captured));
     window.__bextPage.run((_w, _g, _s, _d, fetch) => { fetch('/abandoned').then(() => { captured.data[0] = 1; }); });
    })();
    window.__bextPage.dispose();
    document.querySelector('main').replaceWith(document.createElement('main'));
    for (let i = 0; i < 12; i++) await Promise.resolve();
   }
  });
  const cdp = await page.createCDPSession();
  await cdp.send('HeapProfiler.collectGarbage'); await cdp.send('HeapProfiler.collectGarbage');
  const retainedCallbackPayloads = await page.evaluate(() => window.refs.filter(ref => ref.deref()).length);
  assert.equal(retainedCallbackPayloads, 0, 'Abandoned callbacks must be collectible without a document reload');
  return { iterations: 40, retainedCallbackPayloads };
 } finally { await page.close(); }
}
