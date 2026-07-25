import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright';

const repositoryRoot = fileURLToPath(new URL('../', import.meta.url));
const port = 4_173 + (process.pid % 1_000);
const previewOutput = [];
const preview = spawn(
  process.execPath,
  [
    join(repositoryRoot, 'node_modules/vite/bin/vite.js'),
    'preview',
    '--outDir',
    '.browser-dist',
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
  let ready = false;
  let attempts = 0;

  while (!ready && attempts < 100) {
    try {
      ready = (await fetch(`http://127.0.0.1:${port}/`)).ok;
    } catch {
      ready = false;
    }
    if (!ready) await new Promise((resolve) => setTimeout(resolve, 100));
    attempts += 1;
  }

  assert.equal(ready, true, `Vite preview did not become ready.\n${previewOutput.join('')}`);

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1_100, height: 900 } });
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.documentElement.dataset.browserSmokeReady === 'true');

  const primary = page.locator('#primary');
  const secondary = page.locator('#secondary');
  const primarySvg = primary.locator('svg.kinship-graph');
  const secondarySvg = secondary.locator('svg.kinship-graph');

  const invalidOptionErrors = await page.evaluate(() => window.kinshipGraphHarness.invalidOptionErrors);
  assert.equal(invalidOptionErrors.length, 12);
  assert.equal(
    invalidOptionErrors.every(({ code }) => code === 'INVALID_OPTIONS'),
    true,
  );
  assert.equal(await primarySvg.count(), 1);
  assert.equal(await secondarySvg.count(), 1);
  assert.equal(await primarySvg.getAttribute('role'), 'group');
  assert.equal(await primarySvg.getAttribute('aria-label'), 'Browser smoke pedigree');
  assert.equal(await primarySvg.locator(':scope > title').textContent(), 'Browser smoke pedigree');
  assert.match(String(await primarySvg.locator('desc').textContent()), /5 individuals, 2 families/);
  assert.match(String(await secondarySvg.locator('desc').textContent()), /4 individuals, 3 families/);
  assert.equal(await secondary.locator('g.kinship-graph__node').count(), 5);
  assert.equal(await primary.locator('g.kinship-graph__node').count(), 5);
  assert.equal(await primary.locator('g.kinship-graph__family').count(), 2);
  assert.equal(await primary.locator('path.kinship-graph__edge').count(), 6);
  assert.equal(await primary.locator('.kinship-graph__edge-halo').count(), 0);
  assert.equal(await primary.locator('.kinship-graph__junction').count(), 0);
  assert.equal(await primary.locator('[data-custom-node]').count(), 5);
  assert.equal(await primary.locator('[data-custom-family]').count(), 2);
  assert.equal(await primary.locator('[data-custom-edge]').count(), 6);
  assert.equal(await primary.locator('g.kinship-graph__node[tabindex="0"]').count(), 1);

  const geometry = await page.evaluate(() => {
    const layout = window.kinshipGraphHarness.primary.getLayout();
    if (!layout) throw new Error('Primary layout is missing.');
    const parent = layout.individuals.find(({ node }) => node.individualId === 'parent');
    const partner = layout.individuals.find(({ node }) => node.individualId === 'partner');
    const child = layout.individuals.find(({ node }) => node.individualId === 'child');
    const family = layout.families.find(({ node }) => node.id === 'family:parents');
    const partnerEdges = layout.edges.filter(({ edge }) => edge.targetNodeId === 'family:parents');
    return {
      childY: child?.y,
      familyX: family?.x,
      parentX: parent?.x,
      parentY: parent?.y,
      partnerX: partner?.x,
      partnerY: partner?.y,
      partnerPathsAreHorizontal: partnerEdges.every(({ points }) => points.every(({ y }) => y === points[0]?.y)),
      serializable: JSON.parse(JSON.stringify(layout)),
    };
  });

  assert.equal(geometry.parentY, geometry.partnerY);
  assert.ok(Number(geometry.childY) > Number(geometry.parentY));
  assert.ok(Number(geometry.familyX) > Math.min(Number(geometry.parentX), Number(geometry.partnerX)));
  assert.ok(Number(geometry.familyX) < Math.max(Number(geometry.parentX), Number(geometry.partnerX)));
  assert.equal(geometry.partnerPathsAreHorizontal, true);
  assert.equal(Array.isArray(geometry.serializable.individuals), true);

  const renderedPaths = await primary
    .locator('path.kinship-graph__edge')
    .evaluateAll((paths) => paths.map((path) => path.getAttribute('d')));
  assert.equal(
    renderedPaths.every((path) => path && !/NaN|Infinity/.test(path)),
    true,
  );

  const defaultImage = await page.evaluate(() => window.kinshipGraphHarness.defaultImage);
  assert.equal(
    await primary.locator('[data-individual-id="parent"] image.kinship-graph__avatar').getAttribute('href'),
    defaultImage,
  );
  assert.match(String(await primary.locator('[data-individual-id="parent"]').getAttribute('aria-label')), /Rowan/);
  assert.equal(
    await primary.locator('[data-individual-id="parent"] .kinship-graph__node-description').textContent(),
    '',
  );
  assert.doesNotMatch(
    String(await primary.locator('[data-individual-id="parent"]').getAttribute('aria-label')),
    /Second generation/,
  );

  const initialTransform = await primary.locator('g.kinship-graph__viewport').getAttribute('transform');
  await page.evaluate(() => window.kinshipGraphHarness.primary.fit());
  const fittedTransform = await primary.locator('g.kinship-graph__viewport').getAttribute('transform');
  assert.notEqual(fittedTransform, initialTransform);
  await page.evaluate(() => window.kinshipGraphHarness.primary.zoomBy(1.25));
  const zoomedTransform = await primary.locator('g.kinship-graph__viewport').getAttribute('transform');
  assert.notEqual(zoomedTransform, fittedTransform);
  const zoomDisabledTransform = await secondary.locator('g.kinship-graph__viewport').getAttribute('transform');
  await page.evaluate(() => window.kinshipGraphHarness.secondary.zoomBy(1.25));
  assert.equal(await secondary.locator('g.kinship-graph__viewport').getAttribute('transform'), zoomDisabledTransform);

  const parentNode = primary.locator('[data-individual-id="parent"]');
  await parentNode.focus();
  await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(() => window.kinshipGraphHarness.callbacks.activations), ['parent']);
  assert.equal((await page.evaluate(() => window.kinshipGraphHarness.callbacks.focuses)).includes('parent'), true);

  await page.keyboard.press('ArrowDown');
  assert.notEqual(
    await primary.locator('g.kinship-graph__node[tabindex="0"]').getAttribute('data-individual-id'),
    'parent',
  );

  const focusedCount = await page.evaluate(() => {
    const { primary: graph, focusedInput } = window.kinshipGraphHarness;
    return graph.render(focusedInput).individuals.length;
  });
  assert.ok(focusedCount >= 3);
  assert.equal(await primary.locator('g.kinship-graph__node').count(), focusedCount);

  await page.evaluate(() => window.kinshipGraphHarness.secondary.destroy());
  assert.equal(await secondary.locator('svg.kinship-graph').count(), 0);
  assert.equal(await secondary.locator('[data-owner-content="secondary"]').count(), 1);
  await assert.rejects(async () =>
    page.evaluate(() => window.kinshipGraphHarness.secondary.render(window.kinshipGraphHarness.fullInput)),
  );

  assert.deepEqual(pageErrors, []);
} finally {
  await browser?.close();
  preview.kill('SIGTERM');
}
