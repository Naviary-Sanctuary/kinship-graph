import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const outputDirectoryArgument = process.argv[2];
assert.equal(typeof outputDirectoryArgument, 'string', 'Pass the packed browser build output directory.');

const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));
const outputDirectory = resolve(outputDirectoryArgument);
const port = 5_173 + (process.pid % 1_000);
const previewOutput = [];
const preview = spawn(
  process.execPath,
  [
    join(repositoryRoot, 'node_modules/vite/bin/vite.js'),
    'preview',
    '--outDir',
    outputDirectory,
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--strictPort',
  ],
  {
    cwd: repositoryRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);
preview.stdout.on('data', (chunk) => previewOutput.push(String(chunk)));
preview.stderr.on('data', (chunk) => previewOutput.push(String(chunk)));

let browser;

try {
  let previewReady = false;
  let previewAttempts = 0;
  while (!previewReady && previewAttempts < 100) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`);
      previewReady = response.ok;
    } catch {
      previewReady = false;
    }
    if (!previewReady) {
      await new Promise((resolveReady) => setTimeout(resolveReady, 100));
    }
    previewAttempts += 1;
  }

  assert.equal(previewReady, true, `Packed Vite preview did not become ready.\n${previewOutput.join('')}`);

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.documentElement.dataset.packedGraphReady === 'true');

  assert.equal(await page.locator('svg.kinship-graph').count(), 2);
  assert.equal(await page.locator('g.kinship-graph__node').count(), 2);
  assert.equal(
    await page
      .locator('svg.kinship-graph')
      .evaluateAll(
        (elements) => new Set(elements.map((element) => element.getAttribute('data-kinship-graph-instance'))).size,
      ),
    2,
  );
  assert.deepEqual(pageErrors, []);
} finally {
  await browser?.close();
  preview.kill('SIGTERM');
  if (preview.exitCode === null && preview.signalCode === null) {
    await Promise.race([
      new Promise((resolveExit) => preview.once('exit', resolveExit)),
      new Promise((resolveExit) => setTimeout(resolveExit, 2_000)),
    ]);
  }
}
