/**
 * BrowserViewer against a real headless Chromium, with a second CDP client
 * standing in for the CLI (what `--cdp-url` does in browser-use and friends).
 */
import { chromium } from 'playwright-core';
import type { Browser } from 'playwright-core';
import { afterEach, describe, expect, it } from 'vitest';

import { BrowserViewer } from '../browser-viewer';

let canLaunchBrowser = true;
const probe = new BrowserViewer({ cli: 'browser-use', headless: true });
try {
  await probe.launch('probe');
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  if (!/Executable doesn't exist|browserType\.launch|Cannot find module|ENOENT/.test(message)) throw error;
  canLaunchBrowser = false;
} finally {
  await probe.close().catch(() => {});
}

const html = (body: string) => `data:text/html,<title>${body}</title>${body}`;

/** Poll until the viewer reports the expected URL; the viewer learns about CLI pages asynchronously. */
async function waitForUrl(viewer: BrowserViewer, expected: string, threadId?: string) {
  const deadline = Date.now() + 5_000;
  let url = await viewer.getCurrentUrl(threadId);
  while (url !== expected && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 50));
    url = await viewer.getCurrentUrl(threadId);
  }
  return url;
}

describe.skipIf(!canLaunchBrowser)('BrowserViewer with pages opened by the CLI', () => {
  let viewer: BrowserViewer | undefined;
  let cli: Browser | undefined;

  afterEach(async () => {
    await cli?.close().catch(() => {});
    await viewer?.close().catch(() => {});
    cli = undefined;
    viewer = undefined;
  }, 10_000);

  it.each(['thread', 'shared'] as const)(
    'reports the page the CLI opened (%s scope)',
    async scope => {
      viewer = new BrowserViewer({ cli: 'browser-use', headless: true, scope });
      await viewer.launch('thread-1');
      const cdpUrl = viewer.getCdpUrl('thread-1');
      expect(cdpUrl).toBeTruthy();

      cli = await chromium.connectOverCDP(cdpUrl!);
      const page = await cli.contexts()[0]!.newPage();
      await page.goto(html('shop'));

      expect(await waitForUrl(viewer, html('shop'), 'thread-1')).toBe(html('shop'));
      const state = await viewer.getBrowserState('thread-1');
      expect(state?.tabs[state.activeTabIndex]).toMatchObject({ url: html('shop'), isActive: true });
    },
    30_000,
  );

  it('falls back to its own page when the CLI closes its page', async () => {
    viewer = new BrowserViewer({ cli: 'browser-use', headless: true });
    await viewer.launch('thread-1');
    cli = await chromium.connectOverCDP(viewer.getCdpUrl('thread-1')!);
    const page = await cli.contexts()[0]!.newPage();
    await page.goto(html('shop'));
    expect(await waitForUrl(viewer, html('shop'), 'thread-1')).toBe(html('shop'));

    await page.close();

    expect(await waitForUrl(viewer, 'about:blank', 'thread-1')).toBe('about:blank');
  }, 30_000);

  it('streams and injects input into the page the CLI opened', async () => {
    viewer = new BrowserViewer({ cli: 'browser-use', headless: true });
    await viewer.launch('thread-1');
    cli = await chromium.connectOverCDP(viewer.getCdpUrl('thread-1')!);
    const page = await cli.contexts()[0]!.newPage();
    await page.goto(html('cart'));
    expect(await waitForUrl(viewer, html('cart'), 'thread-1')).toBe(html('cart'));

    // The screencast must be attached to the CLI's page: navigating it is reported as a URL update.
    const stream = await viewer.startScreencast({ threadId: 'thread-1' });
    try {
      const urlSeen = new Promise<string>(resolve => stream.on('url', resolve));
      await page.goto(html('checkout'));
      expect(await urlSeen).toBe(html('checkout'));
    } finally {
      await stream.stop();
    }

    // Input from Studio lands in the CLI's page, not the viewer's blank page.
    await page.setContent('<input autofocus>');
    await page.focus('input');
    await viewer.injectKeyboardEvent({ type: 'char', text: 'x' }, 'thread-1');
    expect(await page.inputValue('input')).toBe('x');
  }, 30_000);
});
