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
  assert.equal(invalidOptionErrors.length, 14);
  assert.equal(
    invalidOptionErrors.every(({ code }) => code === 'INVALID_OPTIONS'),
    true,
  );
  assert.equal(await primarySvg.count(), 1);
  assert.equal(await secondarySvg.count(), 1);
  assert.equal(await primarySvg.getAttribute('role'), 'group');
  assert.equal(await primarySvg.getAttribute('aria-label'), 'Browser smoke pedigree');
  assert.equal(await primarySvg.locator(':scope > title').count(), 0);
  assert.match(String(await primarySvg.locator('desc').textContent()), /5 individuals, 2 families/);
  assert.match(String(await secondarySvg.locator('desc').textContent()), /4 individuals, 3 families/);
  assert.equal(await secondary.locator('g.kinship-graph__node').count(), 5);
  assert.equal(await primary.locator('g.kinship-graph__node').count(), 5);
  assert.equal(await primary.locator('g.kinship-graph__family').count(), 2);
  assert.equal(await primary.locator('path.kinship-graph__edge').count(), 6);
  assert.equal(await primary.locator('.kinship-graph__edge-halo').count(), 0);
  assert.equal(await primary.locator('.kinship-graph__junction').count(), 0);
  assert.equal(await primary.locator('.kinship-graph__component').count(), 0);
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

  const generations = page.locator('#generations');
  assert.equal(await generations.locator('g.kinship-graph__node').count(), 5);
  assert.equal(await generations.locator('g.kinship-graph__origin').count(), 2);
  assert.equal(await generations.locator('path.kinship-graph__origin-connector').count(), 3);
  assert.equal(await generations.locator('circle.kinship-graph__junction').count(), 2);
  assert.deepEqual(await generations.locator('.kinship-graph__generation text').allTextContents(), [
    '1세대',
    '2세대',
    '3세대',
  ]);
  assert.equal(await generations.locator('.kinship-graph__origin[aria-label="aa (2)"]').count(), 1);
  assert.equal(await generations.locator('.kinship-graph__origin[aria-label="bb (1)"] text').textContent(), 'bb');
  const generationLayout = await page.evaluate(() => window.kinshipGraphHarness.generations.getLayout());
  assert.ok(generationLayout);
  const founders = generationLayout.individuals.filter(({ node }) => node.lineageDepth === 0);
  assert.equal(new Set(founders.map(({ y }) => y)).size, 1);
  assert.equal(new Set(generationLayout.individuals.map(({ node }) => node.individualId)).size, 5);
  assert.ok(generationLayout.founderGroups.every(({ y, height }) => y + height / 2 < founders[0].y));
  assert.ok(generationLayout.edges.every(({ path }) => !/NaN|Infinity/.test(path)));
  const sharedOriginLabel = '호주 퀸즐랜드 앵무새 전문 브리딩 센터';
  await page.evaluate((label) => {
    const { generations, fullInput } = window.kinshipGraphHarness;
    const graph = fullInput.graph;
    generations.render({
      graph: {
        schemaVersion: 1,
        nodes: [
          ...graph.nodes,
          ...graph.nodes.map((node) =>
            node.kind === 'individual'
              ? { ...node, id: `${node.id}:second`, individualId: `${node.individualId}:second` }
              : { ...node, id: `${node.id}:second`, pairIds: node.pairIds.map((id) => `${id}:second`) },
          ),
        ],
        edges: [
          ...graph.edges,
          ...graph.edges.map((edge) => ({
            ...edge,
            id: `${edge.id}:second`,
            sourceNodeId: `${edge.sourceNodeId}:second`,
            targetNodeId: `${edge.targetNodeId}:second`,
          })),
        ],
        components: [
          ...graph.components,
          ...graph.components.map((component) => ({
            ...component,
            id: `${component.id}:second`,
            nodeIds: component.nodeIds.map((id) => `${id}:second`),
            rootNodeIds: component.rootNodeIds.map((id) => `${id}:second`),
          })),
        ],
      },
      founderGroups: [
        {
          id: 'shared-origin',
          label,
          individualIds: ['grandfather', 'grandmother', 'grandfather:second', 'grandmother:second'],
        },
      ],
    });
  }, sharedOriginLabel);
  const componentFrames = await generations.locator('.kinship-graph__component').evaluateAll((elements) =>
    elements.map((element) => ({
      id: element.getAttribute('data-component-id'),
      x: Number(element.getAttribute('x')),
      y: Number(element.getAttribute('y')),
      width: Number(element.getAttribute('width')),
      height: Number(element.getAttribute('height')),
    })),
  );
  assert.equal(componentFrames.length, 2);
  assert.equal(await generations.locator('.kinship-graph__origin').count(), 1);
  const sharedOrigin = generations.locator('.kinship-graph__origin');
  assert.equal(await sharedOrigin.getAttribute('aria-label'), `${sharedOriginLabel} (4)`);
  assert.equal(await sharedOrigin.locator('title').textContent(), sharedOriginLabel);
  assert.match(await sharedOrigin.locator('text').textContent(), /…$/);
  assert.equal(await sharedOrigin.locator('text').getAttribute('font-size'), '50');
  const originGeometry = await sharedOrigin.evaluate((element) => {
    const text = element.querySelector('text').getBBox();
    const rect = element.querySelector('rect').getBBox();
    return {
      text: { x: text.x, y: text.y, width: text.width, height: text.height },
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    };
  });
  assert.equal(originGeometry.rect.width, 640);
  assert.equal(originGeometry.rect.height, 144);
  assert.ok(originGeometry.text.width > 0);
  assert.ok(originGeometry.text.x >= originGeometry.rect.x + 24);
  assert.ok(
    originGeometry.text.x + originGeometry.text.width <= originGeometry.rect.x + originGeometry.rect.width - 24,
  );
  assert.ok(originGeometry.text.y >= originGeometry.rect.y + 24);
  assert.ok(
    originGeometry.text.y + originGeometry.text.height <= originGeometry.rect.y + originGeometry.rect.height - 24,
  );
  const separatedLayout = await page.evaluate(() => window.kinshipGraphHarness.generations.getLayout());
  componentFrames.forEach((frame) => {
    const component = separatedLayout.components.find(({ sourceComponentId }) => sourceComponentId === frame.id);
    assert.ok(component);
    const edges = separatedLayout.edges.filter(({ occurrenceId }) =>
      component.edgeOccurrenceIds.includes(occurrenceId),
    );
    assert.ok(edges.length > 0);
    assert.ok(
      edges.every(({ points }) =>
        points.every(
          ({ x, y }) => x >= frame.x && x <= frame.x + frame.width && y >= frame.y && y <= frame.y + frame.height,
        ),
      ),
    );
    const origins = separatedLayout.founderGroups.filter(({ individualOccurrenceIds }) =>
      individualOccurrenceIds.some((id) => component.individualOccurrenceIds.includes(id)),
    );
    assert.equal(origins.length, 1);
    assert.ok(origins.every(({ y, height }) => y + height / 2 < frame.y));
  });
  assert.equal(separatedLayout.founderGroups[0].individualOccurrenceIds.length, 4);
  assert.equal(separatedLayout.founderGroups[0].connectors.length, 4);
  const orderedFrames = componentFrames.toSorted((left, right) => left.x - right.x);
  assert.ok(orderedFrames[0].x + orderedFrames[0].width <= orderedFrames[1].x);
  await page.evaluate(() => {
    const { generations, fullInput } = window.kinshipGraphHarness;
    generations.render(fullInput);
  });
  assert.equal(await generations.locator('g.kinship-graph__origin').count(), 0);
  assert.equal(await generations.locator('path.kinship-graph__origin-connector').count(), 0);
  assert.equal(await generations.locator('.kinship-graph__component').count(), 1);
  await page.evaluate(() => window.kinshipGraphHarness.generations.destroy());
  assert.equal(await generations.locator('svg').count(), 0);

  const scrollHost = page.locator('#scroll');
  const scrollContainer = scrollHost.locator('.kinship-graph__scroll-container');
  await scrollContainer.scrollIntoViewIfNeeded();
  const initialScroll = await scrollContainer.evaluate((element) => ({
    width: element.clientWidth,
    height: element.clientHeight,
    contentWidth: element.scrollWidth,
    contentHeight: element.scrollHeight,
    left: element.scrollLeft,
    top: element.scrollTop,
    transform: element.querySelector('svg').__zoom,
  }));
  assert.ok(initialScroll.contentWidth > initialScroll.width);
  assert.ok(initialScroll.contentHeight > initialScroll.height);
  assert.equal(initialScroll.left, 0);
  assert.equal(initialScroll.top, 0);
  assert.equal(initialScroll.transform.k, 0.8);
  const invalidFit = await page.evaluate(() => {
    const graph = window.kinshipGraphHarness.scroll;
    const container = document.querySelector('#scroll .kinship-graph__scroll-container');
    const before = container.innerHTML;
    const errors = [
      null,
      true,
      [],
      'invalid',
      { minScale: 0 },
      { minScale: -1 },
      { minScale: NaN },
      { minScale: Infinity },
      { minScale: 0.001 },
      { minScale: 4.1 },
      { minScale: null },
      { minScale: '0.8' },
    ].map((options) => {
      try {
        graph.fit(options);
        return 'NO_ERROR';
      } catch (error) {
        return error.code;
      }
    });
    return { errors, domPreserved: container.innerHTML === before };
  });
  assert.equal(invalidFit.errors.length, 12);
  assert.ok(invalidFit.errors.every((code) => code === 'INVALID_OPTIONS'));
  assert.equal(invalidFit.domPreserved, true);
  await scrollHost.evaluate((element) => {
    element.style.width = '440px';
  });
  await page.waitForFunction(
    () =>
      document.querySelector('#scroll svg').getAttribute('width') ===
      String(document.querySelector('#scroll .kinship-graph__scroll-container').clientWidth),
  );
  assert.equal(await scrollContainer.evaluate((element) => element.querySelector('svg').__zoom.k), 0.8);
  await page.evaluate(() => window.kinshipGraphHarness.scroll.zoomBy(0.5));
  assert.equal(await scrollContainer.evaluate((element) => element.querySelector('svg').__zoom.k), 0.4);
  await page.evaluate(() => window.kinshipGraphHarness.scroll.zoomBy(0.0001));
  assert.equal(await scrollContainer.evaluate((element) => element.querySelector('svg').__zoom.k), 0.01);
  await page.evaluate(() => window.kinshipGraphHarness.scroll.fit());
  const overview = await scrollContainer.evaluate((element) => ({
    scale: element.querySelector('svg').__zoom.k,
    width: element.clientWidth,
    height: element.clientHeight,
    contentWidth: element.scrollWidth,
    contentHeight: element.scrollHeight,
  }));
  assert.ok(overview.scale < 0.8);
  assert.equal(overview.contentWidth, overview.width);
  assert.equal(overview.contentHeight, overview.height);
  await scrollHost.evaluate((element) => {
    element.style.width = '420px';
  });
  await page.waitForFunction(
    () =>
      document.querySelector('#scroll svg').getAttribute('width') ===
      String(document.querySelector('#scroll .kinship-graph__scroll-container').clientWidth),
  );
  assert.ok((await scrollContainer.evaluate((element) => element.querySelector('svg').__zoom.k)) < 0.8);
  await page.evaluate(() => window.kinshipGraphHarness.scroll.fit({ minScale: 0.8 }));
  await scrollContainer.hover({ position: { x: 200, y: 150 } });
  const pageScroll = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 120);
  await page.waitForFunction(() => document.querySelector('#scroll .kinship-graph__scroll-container').scrollTop > 0);
  assert.equal(await page.evaluate(() => window.scrollY), pageScroll);
  await page.mouse.wheel(100, 0);
  await page.waitForFunction(() => document.querySelector('#scroll .kinship-graph__scroll-container').scrollLeft > 0);
  const beforeShift = await scrollContainer.evaluate((element) => element.scrollLeft);
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, 80);
  await page.keyboard.up('Shift');
  await page.waitForFunction(
    (left) => document.querySelector('#scroll .kinship-graph__scroll-container').scrollLeft > left,
    beforeShift,
  );

  await scrollContainer.evaluate((element) => {
    element.scrollLeft = 250;
    element.scrollTop = 180;
  });
  await page.waitForFunction(() => document.querySelector('#scroll svg').__zoom.x === -250);
  const nativeTransform = await scrollContainer.evaluate((element) => element.querySelector('svg').__zoom);
  assert.equal(nativeTransform.y, -180);
  assert.equal(nativeTransform.k, 0.8);
  await page.evaluate(() => {
    const { scroll, fullInput } = window.kinshipGraphHarness;
    scroll.render(fullInput);
  });
  assert.equal(await scrollContainer.evaluate((element) => element.scrollLeft), 250);
  assert.equal(await scrollContainer.evaluate((element) => element.scrollTop), 180);
  const bounds = await scrollContainer.boundingBox();
  assert.ok(bounds);
  await page.mouse.move(bounds.x + 210, bounds.y + 160);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 250, bounds.y + 190, { steps: 5 });
  await page.mouse.up();
  const dragged = await scrollContainer.evaluate((element) => ({
    left: element.scrollLeft,
    top: element.scrollTop,
    transform: element.querySelector('svg').__zoom,
  }));
  assert.ok(dragged.left < 250);
  assert.ok(dragged.top < 180);
  assert.equal(dragged.transform.x, -dragged.left);
  assert.equal(dragged.transform.y, -dragged.top);
  await scrollHost.evaluate((element) => {
    element.style.width = '360px';
  });
  await page.waitForFunction(
    () =>
      document.querySelector('#scroll svg').getAttribute('width') ===
      String(document.querySelector('#scroll .kinship-graph__scroll-container').clientWidth),
  );
  assert.equal(await scrollContainer.evaluate((element) => element.scrollLeft), dragged.left);
  assert.equal(await scrollContainer.evaluate((element) => element.scrollTop), dragged.top);

  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -30);
  await page.keyboard.up('Control');
  await page.waitForFunction(() => document.querySelector('#scroll svg').__zoom.k > 0.8);
  const zoomedScale = await scrollContainer.evaluate((element) => element.querySelector('svg').__zoom.k);
  await page.evaluate(() => window.kinshipGraphHarness.scroll.zoomBy(1.25));
  assert.ok((await scrollContainer.evaluate((element) => element.querySelector('svg').__zoom.k)) > zoomedScale);
  await page.evaluate(() => window.kinshipGraphHarness.scroll.fit({ minScale: 0.8 }));
  assert.equal(await scrollContainer.evaluate((element) => element.scrollLeft), 0);
  assert.equal(await scrollContainer.evaluate((element) => element.scrollTop), 0);
  await scrollHost.locator('[data-individual-id="child"]').focus();
  const childVisibility = await scrollHost.locator('[data-individual-id="child"]').evaluate((element) => {
    const node = element.getBoundingClientRect();
    const viewport = element.closest('.kinship-graph__scroll-container').getBoundingClientRect();
    return node.top >= viewport.top && node.bottom <= viewport.bottom;
  });
  assert.equal(childVisibility, true);
  await page.evaluate(() => {
    const { scroll, focusedInput } = window.kinshipGraphHarness;
    scroll.render(focusedInput);
    scroll.fit({ minScale: 0.8 });
  });
  const focusVisibility = await scrollHost.locator('[data-individual-id="parent"]').evaluate((element) => {
    const node = element.getBoundingClientRect();
    const viewport = element.closest('.kinship-graph__scroll-container').getBoundingClientRect();
    return (
      node.left >= viewport.left &&
      node.right <= viewport.right &&
      node.top >= viewport.top &&
      node.bottom <= viewport.bottom
    );
  });
  assert.equal(focusVisibility, true);
  await page.evaluate(() => window.kinshipGraphHarness.scroll.destroy());
  assert.equal(await scrollHost.locator('.kinship-graph__scroll-container').count(), 0);
  assert.equal(await scrollHost.locator('[data-owner-content="scroll"]').count(), 1);

  assert.deepEqual(pageErrors, []);
} finally {
  await browser?.close();
  preview.kill('SIGTERM');
}
