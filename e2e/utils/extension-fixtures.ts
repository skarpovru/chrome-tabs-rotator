import { test as base } from '@playwright/test';
import { createHash, createPublicKey } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:https';
import { AddressInfo } from 'node:net';
import { generate } from 'selfsigned';
import { launchExtension, LaunchedExtension } from './launch-extension';
import { STABLE_SET_FOUR } from './stable-domains';

export const test = base.extend<{ ext: LaunchedExtension }, { fixtureArgs: string[] }>({
  // chrome.tabs.create can navigate before Playwright attaches its request handlers.
  fixtureArgs: [async ({}, use) => {
    const { cert, private: key } = generate([{ name: 'commonName', value: 'localhost' }],
      { keySize: 2048, algorithm: 'sha256', days: 1 });
    const spki = createPublicKey(cert).export({ type: 'spki', format: 'der' });
    const server = createServer({ cert, key }, (_, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<title>Rotation fixture</title>');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const { port } = server.address() as AddressInfo;
      const rules = STABLE_SET_FOUR.map(url => `MAP ${new URL(url).hostname} 127.0.0.1:${port}`);
      await use([
        '--no-proxy-server',
        `--ignore-certificate-errors-spki-list=${createHash('sha256').update(spki).digest('base64')}`,
        `--host-resolver-rules=${rules.join(', ')}, MAP * ~NOTFOUND`
      ]);
    } finally {
      await server[Symbol.asyncDispose]();
    }
  }, { scope: 'worker' }],
  ext: async ({ fixtureArgs, headless }, use) => {
    let lastErr: any;
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        const launched = await launchExtension(fixtureArgs, headless);
        try {
          await use(launched);
        } finally {
          try { await launched.context.close(); } catch {}
        }
        return;
      } catch (e) {
        lastErr = e;
        await new Promise(r => setTimeout(r, 400 * attempt));
      }
    }
    throw lastErr || new Error('Failed to launch extension after retries');
  }
});

// Attempt to ensure a clean slate before each test by stopping any active rotation
// no-op beforeEach now; fresh context each test
test.beforeEach(async () => {});

export const expect = test.expect;
