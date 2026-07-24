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
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    previewAttempts += 1;
  }

  assert.equal(previewReady, true, `Vite preview did not become ready.\n${previewOutput.join('')}`);

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({
    viewport: {
      width: 1_100,
      height: 900,
    },
  });
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.documentElement.dataset.browserSmokeReady === 'true');
  await page.addScriptTag({
    path: join(repositoryRoot, 'node_modules/d3/dist/d3.min.js'),
  });

  const primary = page.locator('#primary');
  const secondary = page.locator('#secondary');
  const navigation = page.locator('#navigation');
  const primarySvg = primary.locator('svg.kinship-graph');
  const secondarySvg = secondary.locator('svg.kinship-graph');
  const navigationSvg = navigation.locator('svg.kinship-graph');

  assert.equal(await primarySvg.count(), 1);
  assert.equal(await secondarySvg.count(), 1);
  assert.equal(await navigationSvg.count(), 1);
  assert.equal(await primarySvg.getAttribute('role'), 'group');
  assert.equal(await primarySvg.getAttribute('aria-label'), 'Browser smoke pedigree');
  assert.equal(await primarySvg.locator('title').textContent(), 'Browser smoke pedigree');
  assert.equal(await primarySvg.locator('desc').textContent(), '5 individuals, 1 family, and 1 component.');
  assert.equal(await secondarySvg.locator('desc').textContent(), '1 individual, 0 families, and 1 component.');
  assert.equal(await primary.locator('g.kinship-graph__edges').getAttribute('aria-hidden'), 'true');
  assert.equal(await primary.locator('g.kinship-graph__families').getAttribute('aria-hidden'), 'true');
  assert.equal(await primary.locator('g.kinship-graph__node').count(), 5);
  assert.deepEqual(
    await primary
      .locator('g.kinship-graph__node')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-individual-id'))),
    ['father', 'mother', 'child', 'child-b', 'child-c'],
  );
  const primaryAccessibilityExpectations = await primary.locator('g.kinship-graph__node').evaluateAll((nodes) =>
    nodes.map((node) => ({
      individualId: node.getAttribute('data-individual-id'),
      name: node.getAttribute('aria-label'),
    })),
  );
  const cdpSession = await page.context().newCDPSession(page);
  const { root: documentNode } = await cdpSession.send('DOM.getDocument');
  const { nodeId: primaryNodeId } = await cdpSession.send('DOM.querySelector', {
    nodeId: documentNode.nodeId,
    selector: '#primary',
  });
  const { nodeIds: primaryGraphNodeIds } = await cdpSession.send('DOM.querySelectorAll', {
    nodeId: primaryNodeId,
    selector: 'g.kinship-graph__node',
  });
  const primaryGraphBackendNodeIds = await Promise.all(
    primaryGraphNodeIds.map(async (nodeId) => {
      const { node } = await cdpSession.send('DOM.describeNode', { nodeId });
      return node.backendNodeId;
    }),
  );
  const primaryAccessibilityExpectationByBackendNodeId = new Map(
    primaryGraphBackendNodeIds.map((backendNodeId, index) => [backendNodeId, primaryAccessibilityExpectations[index]]),
  );
  const { nodes: fullAccessibilityTree } = await cdpSession.send('Accessibility.getFullAXTree');
  const { nodeId: secondaryGraphNodeId } = await cdpSession.send('DOM.querySelector', {
    nodeId: documentNode.nodeId,
    selector: '#secondary svg.kinship-graph',
  });
  const { node: secondaryGraphNode } = await cdpSession.send('DOM.describeNode', {
    nodeId: secondaryGraphNodeId,
  });
  const secondaryAccessibilityNode = fullAccessibilityTree.find(
    (node) => node.backendDOMNodeId === secondaryGraphNode.backendNodeId,
  );
  assert.equal(secondaryAccessibilityNode?.description?.value, '1 individual, 0 families, and 1 component.');
  const accessibilityNodeById = new Map(fullAccessibilityTree.map((node) => [node.nodeId, node]));
  const pendingAccessibilityNodeIds = [
    fullAccessibilityTree.find((node) => node.parentId === undefined)?.nodeId,
  ].filter(Boolean);
  const accessibilityReadingOrder = [];
  while (pendingAccessibilityNodeIds.length > 0) {
    const nodeId = pendingAccessibilityNodeIds.pop();
    const node = accessibilityNodeById.get(nodeId);
    if (node) {
      accessibilityReadingOrder.push(node);
      node.childIds
        ?.slice()
        .reverse()
        .forEach((childId) => pendingAccessibilityNodeIds.push(childId));
    }
  }
  const primaryAccessibilityReadingOrder = accessibilityReadingOrder
    .filter((node) => {
      const expectation = primaryAccessibilityExpectationByBackendNodeId.get(node.backendDOMNodeId);
      return node.role?.value === 'button' && expectation?.name === node.name?.value;
    })
    .map((node) => {
      const expectation = primaryAccessibilityExpectationByBackendNodeId.get(node.backendDOMNodeId);
      return {
        individualId: expectation?.individualId,
        name: node.name?.value,
        role: node.role?.value,
      };
    });
  await cdpSession.detach();
  assert.deepEqual(
    primaryAccessibilityReadingOrder.map(({ individualId }) => individualId),
    ['father', 'mother', 'child', 'child-b', 'child-c'],
  );
  assert.deepEqual(
    primaryAccessibilityReadingOrder.map(({ name }) => name),
    primaryAccessibilityExpectations.map(({ name }) => name),
  );
  assert.deepEqual(
    primaryAccessibilityReadingOrder.map(({ role }) => role),
    ['button', 'button', 'button', 'button', 'button'],
  );
  assert.equal(await primary.locator('g.kinship-graph__family').count(), 1);
  assert.equal(await primary.locator('path.kinship-graph__edge').count(), 5);
  assert.equal(await primary.locator('g.kinship-graph__edge-route').count(), 5);
  assert.equal(await primary.locator('path.kinship-graph__edge-halo').count(), 5);
  assert.equal(await primary.locator('path.kinship-graph__edge-halo[aria-hidden="true"]').count(), 5);
  assert.equal(await primary.locator('[data-custom-node]').count(), 5);
  assert.equal(await primary.locator('[data-custom-family]').count(), 1);
  assert.equal(await primary.locator('[data-custom-edge]').count(), 5);
  assert.equal(await primary.locator('g.kinship-graph__node[tabindex="0"]').count(), 1);
  assert.equal(
    await primary.locator('g.kinship-graph__node[tabindex="0"]').getAttribute('data-individual-id'),
    'father',
  );
  assert.equal(await navigation.locator('g.kinship-graph__node[tabindex="0"]').count(), 1);
  assert.equal(
    await navigation.locator('g.kinship-graph__node[tabindex="0"]').getAttribute('data-individual-id'),
    'father',
  );
  assert.match(
    String(await navigation.locator('[data-individual-id="father"]').getAttribute('aria-label')),
    /Children: Child/,
  );
  assert.equal(
    await navigation.locator('[data-individual-id="father"] text.kinship-graph__node-description').textContent(),
    '',
  );
  assert.equal(
    await navigation.locator('[data-individual-id="father"] image.kinship-graph__avatar').getAttribute('href'),
    await page.evaluate(() => window.kinshipGraphHarness.defaultImage),
  );

  const labelFallbackState = await page.evaluate(() => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    return [
      { name: 'whitespace', getLabel: () => '   ' },
      { name: 'null', getLabel: () => null },
      { name: 'non-string', getLabel: () => 42 },
    ].map(({ name, getLabel }) => {
      const container = document.createElement('div');
      container.style.width = '720px';
      document.body.append(container);
      const renderer = Reflect.construct(GraphConstructor, [
        container,
        {
          getLabel,
          initialFit: false,
        },
      ]);
      renderer.render(window.kinshipGraphHarness.navigationInput);
      const node = container.querySelector('[data-individual-id="father"]');
      const result = {
        ariaLabel: node?.getAttribute('aria-label'),
        name,
        visualLabel: node?.querySelector('text.kinship-graph__node-label')?.textContent,
      };
      renderer.destroy();
      container.remove();
      return result;
    });
  });
  assert.deepEqual(labelFallbackState, [
    {
      ariaLabel: 'Root, This description must be suppressed. Children: Child',
      name: 'whitespace',
      visualLabel: 'Root',
    },
    {
      ariaLabel: 'Root, This description must be suppressed. Children: Child',
      name: 'null',
      visualLabel: 'Root',
    },
    {
      ariaLabel: 'Root, This description must be suppressed. Children: Child',
      name: 'non-string',
      visualLabel: 'Root',
    },
  ]);
  const validCustomLabelState = await page.evaluate(() => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    const container = document.createElement('div');
    container.style.width = '720px';
    document.body.append(container);
    let nameAccessCount = 0;
    const father = { id: 'father' };
    Object.defineProperty(father, 'name', {
      enumerable: true,
      get: () => {
        nameAccessCount += 1;
        return 'This name must not be read';
      },
    });
    const renderer = Reflect.construct(GraphConstructor, [
      container,
      {
        getLabel: (_individual, node) => `Custom ${node.individualId}`,
        initialFit: false,
      },
    ]);
    renderer.render({
      ...window.kinshipGraphHarness.navigationInput,
      individuals: [father, { id: 'child', name: 'Child' }],
    });
    const result = {
      nameAccessCount,
      visualLabel: container.querySelector('[data-individual-id="father"] text.kinship-graph__node-label')?.textContent,
    };
    renderer.destroy();
    container.remove();
    return result;
  });
  assert.deepEqual(validCustomLabelState, {
    nameAccessCount: 0,
    visualLabel: 'Custom father',
  });

  const maliciousNode = primary.locator('[data-individual-id="father"]');
  assert.equal(
    await maliciousNode
      .locator(
        ':scope > rect.kinship-graph__node-card, :scope > circle.kinship-graph__avatar-background, :scope > text.kinship-graph__avatar-placeholder, :scope > image.kinship-graph__avatar, :scope > text.kinship-graph__node-label, :scope > text.kinship-graph__node-description',
      )
      .count(),
    6,
  );
  assert.equal(
    await maliciousNode
      .locator(
        ':scope > rect.kinship-graph__node-card[aria-hidden="true"], :scope > circle.kinship-graph__avatar-background[aria-hidden="true"], :scope > text.kinship-graph__avatar-placeholder[aria-hidden="true"], :scope > image.kinship-graph__avatar[aria-hidden="true"], :scope > text.kinship-graph__node-label[aria-hidden="true"], :scope > text.kinship-graph__node-description[aria-hidden="true"]',
      )
      .count(),
    6,
  );
  assert.equal(
    (await maliciousNode.locator('text.kinship-graph__node-label').textContent())?.startsWith('<script'),
    true,
  );
  assert.equal(await maliciousNode.locator('script').count(), 0);
  assert.equal(await page.evaluate(() => window.__kinshipInjected), false);
  assert.match(await maliciousNode.getAttribute('aria-label'), /^<script>x<\/script>/);

  const defaultImageHref = await maliciousNode.locator('image.kinship-graph__avatar').getAttribute('href');
  const expectedDefaultImage = await page.evaluate(() => window.kinshipGraphHarness.defaultImage);
  assert.equal(defaultImageHref, expectedDefaultImage);
  assert.notEqual(await maliciousNode.locator('image.kinship-graph__avatar').getAttribute('display'), 'none');
  await page.waitForFunction(
    (defaultImage) =>
      document
        .querySelector('#primary [data-individual-id="child"] image.kinship-graph__avatar')
        ?.getAttribute('href') === defaultImage,
    expectedDefaultImage,
  );
  assert.match(await maliciousNode.getAttribute('aria-label'), /Partners: Mina/);
  assert.match(await maliciousNode.getAttribute('aria-label'), /Children: Bibi, Charlie, Coco/);

  const placeholderNode = secondary.locator('[data-individual-id="unknown"]');
  assert.equal(await placeholderNode.locator('text.kinship-graph__avatar-placeholder').textContent(), 'U');
  assert.equal(await placeholderNode.locator('image.kinship-graph__avatar').getAttribute('display'), 'none');

  const instanceIds = await page
    .locator('svg.kinship-graph')
    .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-kinship-graph-instance')));
  assert.equal(instanceIds.length, 3);
  assert.notEqual(instanceIds[0], instanceIds[1]);
  assert.notEqual(instanceIds[1], instanceIds[2]);

  const textAndIdentifierState = await page.evaluate(async () => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    const instanceCounterKey = Symbol.for('@naviary-sanctuary/kinship-graph.document-instance-counter');
    const svgNamespace = 'http://www.w3.org/2000/svg';
    const wideName = 'W'.repeat(200);
    const wideDescription = 'W'.repeat(180);
    const decoySvg = document.createElementNS(svgNamespace, 'svg');
    const preconstructorCandidate = Number(Reflect.get(document, instanceCounterKey));
    const preconstructorDecoy = document.createElementNS(svgNamespace, 'clipPath');
    preconstructorDecoy.id = `kinship-graph-${preconstructorCandidate}-host-decoy`;
    decoySvg.append(preconstructorDecoy);
    document.body.append(decoySvg);

    const wideContainer = document.createElement('div');
    wideContainer.style.setProperty('--kinship-graph-font', 'Georgia, serif');
    wideContainer.style.width = '720px';
    document.body.append(wideContainer);
    const wideRenderer = Reflect.construct(GraphConstructor, [
      wideContainer,
      {
        initialFit: false,
      },
    ]);
    const wideSvg = wideContainer.querySelector('svg.kinship-graph');
    const wideInstanceBeforeRender = Number(wideSvg?.getAttribute('data-kinship-graph-instance'));
    const postconstructorDecoy = document.createElementNS(svgNamespace, 'clipPath');
    postconstructorDecoy.id = `kinship-graph-${wideInstanceBeforeRender}-clip-1`;
    decoySvg.append(postconstructorDecoy);
    wideRenderer.render({
      ...window.kinshipGraphHarness.navigationInput,
      individuals: window.kinshipGraphHarness.navigationInput.individuals.map((individual) => ({
        ...individual,
        description: wideDescription,
        name: wideName,
      })),
    });
    const wideInstanceAfterRender = Number(wideSvg?.getAttribute('data-kinship-graph-instance'));
    const wideNode = wideContainer.querySelector('[data-individual-id="father"]');
    const wideCard = wideNode?.querySelector('rect.kinship-graph__node-card');
    const wideLabel = wideNode?.querySelector('text.kinship-graph__node-label');
    const wideNodeDescription = wideNode?.querySelector('text.kinship-graph__node-description');
    const wideImage = wideNode?.querySelector('image.kinship-graph__avatar');
    const wideTextClipId = wideLabel?.getAttribute('clip-path')?.match(/^url\(#(.+)\)$/u)?.[1];
    const wideDescriptionClipId = wideNodeDescription?.getAttribute('clip-path')?.match(/^url\(#(.+)\)$/u)?.[1];
    const wideImageClipId = wideImage?.getAttribute('clip-path')?.match(/^url\(#(.+)\)$/u)?.[1];
    const wideTextClip = wideTextClipId ? wideSvg?.querySelector(`clipPath[id="${CSS.escape(wideTextClipId)}"]`) : null;
    const wideTextClipRect = wideTextClip?.querySelector('rect');
    const wideLabelBox = wideLabel?.getBBox();
    const wideDescriptionBox = wideNodeDescription?.getBBox();
    const wideCardBox = wideCard?.getBBox();
    const wideState = {
      ariaContainsFullDescription: wideNode?.getAttribute('aria-label')?.includes(wideDescription),
      ariaStartsWithFullName: wideNode?.getAttribute('aria-label')?.startsWith(wideName),
      descriptionClipMatches: wideDescriptionClipId === wideTextClipId,
      descriptionEndsWithEllipsis: wideNodeDescription?.textContent?.endsWith('…'),
      descriptionLength: wideNodeDescription?.getComputedTextLength(),
      descriptionWithinCard:
        wideDescriptionBox &&
        wideCardBox &&
        wideDescriptionBox.x >= wideCardBox.x &&
        wideDescriptionBox.x + wideDescriptionBox.width <= wideCardBox.x + wideCardBox.width,
      imageClipOwned:
        Boolean(wideImageClipId) && wideSvg?.querySelector(`clipPath[id="${CSS.escape(wideImageClipId)}"]`) !== null,
      instanceAvoidedPreconstructorDecoy: wideInstanceBeforeRender !== preconstructorCandidate,
      instanceAvoidedPostconstructorDecoy: wideInstanceAfterRender !== wideInstanceBeforeRender,
      labelEndsWithEllipsis: wideLabel?.textContent?.endsWith('…'),
      labelLength: wideLabel?.getComputedTextLength(),
      labelWithinCard:
        wideLabelBox &&
        wideCardBox &&
        wideLabelBox.x >= wideCardBox.x &&
        wideLabelBox.x + wideLabelBox.width <= wideCardBox.x + wideCardBox.width,
      textClipDimensions: wideTextClipRect
        ? {
            height: Number(wideTextClipRect.getAttribute('height')),
            width: Number(wideTextClipRect.getAttribute('width')),
            x: Number(wideTextClipRect.getAttribute('x')),
            y: Number(wideTextClipRect.getAttribute('y')),
          }
        : null,
      textClipOwned: Boolean(wideTextClipId) && wideTextClip?.ownerSVGElement === wideSvg,
      uniqueClipIds: [wideTextClipId, wideImageClipId].every(
        (id) => Boolean(id) && document.querySelectorAll(`[id="${CSS.escape(id)}"]`).length === 1,
      ),
    };
    const graphemeName = 'AAAAAAAA👨‍👩‍👧‍👦 family family family';
    const graphemeDescription = 'BBBBBB e\u0301 🇰🇷 description description';
    wideRenderer.render({
      ...window.kinshipGraphHarness.navigationInput,
      individuals: window.kinshipGraphHarness.navigationInput.individuals.map((individual) => ({
        ...individual,
        description: graphemeDescription,
        name: graphemeName,
      })),
    });
    const graphemeLabel = wideContainer.querySelector(
      '[data-individual-id="father"] text.kinship-graph__node-label',
    )?.textContent;
    const graphemeNodeDescription = wideContainer.querySelector(
      '[data-individual-id="father"] text.kinship-graph__node-description',
    )?.textContent;
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    const nameGraphemes = Array.from(segmenter.segment(graphemeName), ({ segment }) => segment);
    const descriptionGraphemes = Array.from(segmenter.segment(graphemeDescription), ({ segment }) => segment);
    const visibleGraphemeLabel = graphemeLabel?.endsWith('…') ? graphemeLabel.slice(0, -1) : graphemeLabel;
    const visibleGraphemeDescription = graphemeNodeDescription?.endsWith('…')
      ? graphemeNodeDescription.slice(0, -1)
      : graphemeNodeDescription;
    const graphemeState = {
      descriptionEndsWithEllipsis: graphemeNodeDescription?.endsWith('…'),
      descriptionIsGraphemePrefix: descriptionGraphemes.some(
        (_grapheme, index) => descriptionGraphemes.slice(0, index + 1).join('') === visibleGraphemeDescription,
      ),
      labelEndsWithEllipsis: graphemeLabel?.endsWith('…'),
      labelIsGraphemePrefix: nameGraphemes.some(
        (_grapheme, index) => nameGraphemes.slice(0, index + 1).join('') === visibleGraphemeLabel,
      ),
      labelLeavesNoDanglingJoiner: !visibleGraphemeLabel?.endsWith('\u200d'),
    };
    const nfcName = 'é'.repeat(20);
    const nfdName = 'e\u0301'.repeat(20);
    wideRenderer.render({
      ...window.kinshipGraphHarness.navigationInput,
      individuals: window.kinshipGraphHarness.navigationInput.individuals.map((individual) => ({
        ...individual,
        name: nfcName,
      })),
    });
    const nfcVisualLabel = wideContainer.querySelector(
      '[data-individual-id="father"] text.kinship-graph__node-label',
    )?.textContent;
    wideRenderer.render({
      ...window.kinshipGraphHarness.navigationInput,
      individuals: window.kinshipGraphHarness.navigationInput.individuals.map((individual) => ({
        ...individual,
        name: nfdName,
      })),
    });
    const nfdVisualLabel = wideContainer.querySelector(
      '[data-individual-id="father"] text.kinship-graph__node-label',
    )?.textContent;
    const normalizedWidthState = {
      equivalentVisibleText: nfcVisualLabel?.normalize('NFC') === nfdVisualLabel?.normalize('NFC'),
      nfcEndsWithEllipsis: nfcVisualLabel?.endsWith('…'),
      nfdEndsWithEllipsis: nfdVisualLabel?.endsWith('…'),
    };
    const placeholderState = ['🇰🇷 Nori', 'e\u0301clair', '👨‍👩‍👧‍👦 Family'].map((name) => {
      wideRenderer.render({
        ...window.kinshipGraphHarness.navigationInput,
        individuals: window.kinshipGraphHarness.navigationInput.individuals.map((individual) => ({
          ...individual,
          image: null,
          name,
        })),
      });
      return wideContainer.querySelector('[data-individual-id="father"] text.kinship-graph__avatar-placeholder')
        ?.textContent;
    });
    wideRenderer.destroy();
    wideContainer.remove();

    const getterContainer = document.createElement('div');
    getterContainer.style.width = '720px';
    document.body.append(getterContainer);
    const getterDecoySvg = document.createElementNS(svgNamespace, 'svg');
    document.body.append(getterDecoySvg);
    let getterInjectedInstance = null;
    const getterRenderer = Reflect.construct(GraphConstructor, [
      getterContainer,
      {
        getLabel: (_individual, node) => {
          if (getterInjectedInstance === null) {
            getterInjectedInstance = getterContainer
              .querySelector('svg.kinship-graph')
              ?.getAttribute('data-kinship-graph-instance');
            const getterDecoy = document.createElementNS(svgNamespace, 'clipPath');
            getterDecoy.id = `kinship-graph-${getterInjectedInstance}-clip-1`;
            getterDecoy.setAttribute('data-getter-decoy', 'true');
            getterDecoySvg.append(getterDecoy);
          }
          return node.individualId;
        },
        initialFit: false,
      },
    ]);
    getterRenderer.render(window.kinshipGraphHarness.navigationInput);
    const getterSvg = getterContainer.querySelector('svg.kinship-graph');
    const getterTextClipId = getterContainer
      .querySelector('text.kinship-graph__node-label')
      ?.getAttribute('clip-path')
      ?.match(/^url\(#(.+)\)$/u)?.[1];
    const getterState = {
      instanceChanged: getterSvg?.getAttribute('data-kinship-graph-instance') !== getterInjectedInstance,
      referenceAvoidedGetterDecoy:
        Boolean(getterTextClipId) &&
        getterSvg?.querySelector(`clipPath[id="${CSS.escape(getterTextClipId)}"]`) !==
          getterDecoySvg.querySelector('[data-getter-decoy="true"]'),
      uniqueReference:
        Boolean(getterTextClipId) && document.querySelectorAll(`[id="${CSS.escape(getterTextClipId)}"]`).length === 1,
    };
    getterRenderer.destroy();
    getterContainer.remove();
    getterDecoySvg.remove();

    const detachedCandidate = Number(Reflect.get(document, instanceCounterKey));
    const detachedContainer = document.createElement('div');
    detachedContainer.id = `kinship-graph-${detachedCandidate}-root-decoy`;
    const detachedRenderer = Reflect.construct(GraphConstructor, [
      detachedContainer,
      {
        initialFit: false,
      },
    ]);
    const detachedState = {
      instanceAvoidedRoot:
        Number(detachedContainer.querySelector('svg.kinship-graph')?.getAttribute('data-kinship-graph-instance')) !==
        detachedCandidate,
    };
    detachedRenderer.destroy();

    const shadowHost = document.createElement('div');
    document.body.append(shadowHost);
    const shadowRoot = shadowHost.attachShadow({ mode: 'open' });
    const shadowCandidate = Number(Reflect.get(document, instanceCounterKey));
    const shadowDecoySvg = document.createElementNS(svgNamespace, 'svg');
    const shadowPrefixDecoy = document.createElementNS(svgNamespace, 'clipPath');
    shadowPrefixDecoy.id = `kinship-graph-${shadowCandidate}-host-decoy`;
    shadowDecoySvg.append(shadowPrefixDecoy);
    const shadowContainer = document.createElement('div');
    shadowContainer.style.width = '720px';
    shadowRoot.append(shadowDecoySvg, shadowContainer);
    const shadowRenderer = Reflect.construct(GraphConstructor, [
      shadowContainer,
      {
        initialFit: false,
      },
    ]);
    const shadowSvg = shadowContainer.querySelector('svg.kinship-graph');
    const shadowInstanceBeforeRender = Number(shadowSvg?.getAttribute('data-kinship-graph-instance'));
    const shadowExactDecoy = document.createElementNS(svgNamespace, 'clipPath');
    shadowExactDecoy.id = `kinship-graph-${shadowInstanceBeforeRender}-clip-1`;
    shadowDecoySvg.append(shadowExactDecoy);
    shadowRenderer.render(window.kinshipGraphHarness.navigationInput);
    const shadowTextClipId = shadowContainer
      .querySelector('text.kinship-graph__node-label')
      ?.getAttribute('clip-path')
      ?.match(/^url\(#(.+)\)$/u)?.[1];
    const shadowState = {
      instanceAvoidedExactDecoy:
        Number(shadowSvg?.getAttribute('data-kinship-graph-instance')) !== shadowInstanceBeforeRender,
      instanceAvoidedPrefixDecoy: shadowInstanceBeforeRender !== shadowCandidate,
      referenceOwned:
        Boolean(shadowTextClipId) &&
        shadowSvg?.querySelector(`clipPath[id="${CSS.escape(shadowTextClipId)}"]`) !== null,
      uniqueReference:
        Boolean(shadowTextClipId) && shadowRoot.querySelectorAll(`[id="${CSS.escape(shadowTextClipId)}"]`).length === 1,
    };
    shadowRenderer.destroy();
    shadowHost.remove();

    const movingHost = document.createElement('div');
    const movingShadowRoot = movingHost.attachShadow({ mode: 'open' });
    const movingContainer = document.createElement('div');
    movingContainer.style.width = '720px';
    document.body.append(movingHost, movingContainer);
    const movingRenderer = Reflect.construct(GraphConstructor, [
      movingContainer,
      {
        initialFit: false,
      },
    ]);
    movingRenderer.render(window.kinshipGraphHarness.navigationInput);
    const movingSvg = movingContainer.querySelector('svg.kinship-graph');
    const movingInstanceBefore = movingSvg?.getAttribute('data-kinship-graph-instance');
    const movingTextClipBefore = movingContainer
      .querySelector('text.kinship-graph__node-label')
      ?.getAttribute('clip-path')
      ?.match(/^url\(#(.+)\)$/u)?.[1];
    const movingDecoySvg = document.createElementNS(svgNamespace, 'svg');
    const movingInstanceDecoy = document.createElementNS(svgNamespace, 'clipPath');
    movingInstanceDecoy.id = `kinship-graph-${movingInstanceBefore}-host-decoy`;
    const movingClipDecoy = document.createElementNS(svgNamespace, 'clipPath');
    movingClipDecoy.id = String(movingTextClipBefore);
    movingDecoySvg.append(movingInstanceDecoy, movingClipDecoy);
    movingShadowRoot.append(movingDecoySvg, movingContainer);
    movingRenderer.render(window.kinshipGraphHarness.navigationInput);
    const movingTextClipAfter = movingContainer
      .querySelector('text.kinship-graph__node-label')
      ?.getAttribute('clip-path')
      ?.match(/^url\(#(.+)\)$/u)?.[1];
    const movingState = {
      instanceChanged: movingSvg?.getAttribute('data-kinship-graph-instance') !== movingInstanceBefore,
      referenceChanged: movingTextClipAfter !== movingTextClipBefore,
      referenceOwned:
        Boolean(movingTextClipAfter) &&
        movingSvg?.querySelector(`clipPath[id="${CSS.escape(movingTextClipAfter)}"]`) !== null,
      uniqueReference:
        Boolean(movingTextClipAfter) &&
        movingShadowRoot.querySelectorAll(`[id="${CSS.escape(movingTextClipAfter)}"]`).length === 1,
    };
    movingRenderer.destroy();
    movingHost.remove();

    const iframe = document.createElement('iframe');
    iframe.srcdoc = '<!doctype html><html><body></body></html>';
    const iframeLoaded = new Promise((resolve) => iframe.addEventListener('load', resolve, { once: true }));
    document.body.append(iframe);
    await iframeLoaded;
    const iframeContainer = document.createElement('div');
    iframeContainer.style.width = '720px';
    document.body.append(iframeContainer);
    const iframeRenderer = Reflect.construct(GraphConstructor, [
      iframeContainer,
      {
        initialFit: false,
      },
    ]);
    iframeRenderer.render(window.kinshipGraphHarness.navigationInput);
    const iframeSvg = iframeContainer.querySelector('svg.kinship-graph');
    const iframeInstanceBefore = iframeSvg?.getAttribute('data-kinship-graph-instance');
    const iframeTextClipBefore = iframeContainer
      .querySelector('text.kinship-graph__node-label')
      ?.getAttribute('clip-path')
      ?.match(/^url\(#(.+)\)$/u)?.[1];
    const iframeDocument = iframe.contentDocument;
    const iframeDecoySvg = iframeDocument?.createElementNS(svgNamespace, 'svg');
    const iframeInstanceDecoy = iframeDocument?.createElementNS(svgNamespace, 'clipPath');
    const iframeClipDecoy = iframeDocument?.createElementNS(svgNamespace, 'clipPath');
    if (iframeDocument?.body && iframeDecoySvg && iframeInstanceDecoy && iframeClipDecoy) {
      iframeInstanceDecoy.id = `kinship-graph-${iframeInstanceBefore}-host-decoy`;
      iframeClipDecoy.id = String(iframeTextClipBefore);
      iframeDecoySvg.append(iframeInstanceDecoy, iframeClipDecoy);
      iframeDocument.body.append(iframeDecoySvg, iframeContainer);
    }
    iframeRenderer.render(window.kinshipGraphHarness.navigationInput);
    const iframeTextClipAfter = iframeContainer
      .querySelector('text.kinship-graph__node-label')
      ?.getAttribute('clip-path')
      ?.match(/^url\(#(.+)\)$/u)?.[1];
    const iframeState = {
      instanceChanged: iframeSvg?.getAttribute('data-kinship-graph-instance') !== iframeInstanceBefore,
      ownerDocumentChanged: iframeContainer.ownerDocument === iframeDocument,
      referenceChanged: iframeTextClipAfter !== iframeTextClipBefore,
      referenceOwned:
        Boolean(iframeTextClipAfter) &&
        iframeSvg?.querySelector(`clipPath[id="${CSS.escape(iframeTextClipAfter)}"]`) !== null,
      uniqueReference:
        Boolean(iframeTextClipAfter) &&
        iframeDocument?.querySelectorAll(`[id="${CSS.escape(iframeTextClipAfter)}"]`).length === 1,
    };
    iframeRenderer.destroy();
    iframe.remove();
    decoySvg.remove();

    return {
      detachedState,
      getterState,
      graphemeState,
      iframeState,
      movingState,
      normalizedWidthState,
      placeholderState,
      shadowState,
      wideState,
    };
  });
  assert.deepEqual(textAndIdentifierState.wideState, {
    ariaContainsFullDescription: true,
    ariaStartsWithFullName: true,
    descriptionClipMatches: true,
    descriptionEndsWithEllipsis: true,
    descriptionLength: textAndIdentifierState.wideState.descriptionLength,
    descriptionWithinCard: true,
    imageClipOwned: true,
    instanceAvoidedPostconstructorDecoy: true,
    instanceAvoidedPreconstructorDecoy: true,
    labelEndsWithEllipsis: true,
    labelLength: textAndIdentifierState.wideState.labelLength,
    labelWithinCard: true,
    textClipDimensions: {
      height: 144,
      width: 120,
      x: -60,
      y: -72,
    },
    textClipOwned: true,
    uniqueClipIds: true,
  });
  assert.equal(
    Number.isFinite(textAndIdentifierState.wideState.labelLength) && textAndIdentifierState.wideState.labelLength > 0,
    true,
  );
  assert.equal(
    Number.isFinite(textAndIdentifierState.wideState.descriptionLength) &&
      textAndIdentifierState.wideState.descriptionLength > 0,
    true,
  );
  assert.deepEqual(textAndIdentifierState.graphemeState, {
    descriptionEndsWithEllipsis: true,
    descriptionIsGraphemePrefix: true,
    labelEndsWithEllipsis: true,
    labelIsGraphemePrefix: true,
    labelLeavesNoDanglingJoiner: true,
  });
  assert.deepEqual(textAndIdentifierState.normalizedWidthState, {
    equivalentVisibleText: true,
    nfcEndsWithEllipsis: true,
    nfdEndsWithEllipsis: true,
  });
  assert.deepEqual(textAndIdentifierState.placeholderState, ['🇰🇷', 'E\u0301', '👨‍👩‍👧‍👦']);
  const localePlaceholderStates = await Promise.all(
    ['en-US', 'tr-TR'].map(async (locale) => {
      const context = await browser.newContext({
        locale,
        viewport: {
          width: 800,
          height: 600,
        },
      });
      const localePage = await context.newPage();
      const localePageErrors = [];
      localePage.on('pageerror', (error) => localePageErrors.push(error.message));
      await localePage.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });
      await localePage.waitForFunction(() => document.documentElement.dataset.browserSmokeReady === 'true');
      const state = await localePage.evaluate(() => {
        const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
        const container = document.createElement('div');
        container.style.width = '720px';
        document.body.append(container);
        const renderer = Reflect.construct(GraphConstructor, [
          container,
          {
            defaultImage: null,
            getImage: () => null,
            initialFit: false,
          },
        ]);
        renderer.render({
          ...window.kinshipGraphHarness.navigationInput,
          individuals: window.kinshipGraphHarness.navigationInput.individuals.map((individual) => ({
            ...individual,
            image: null,
            name: 'istanbul',
          })),
        });
        const placeholder = container.querySelector(
          '[data-individual-id="father"] text.kinship-graph__avatar-placeholder',
        )?.textContent;
        renderer.destroy();
        container.remove();
        return {
          language: navigator.language,
          placeholder,
        };
      });
      await context.close();
      return {
        ...state,
        locale,
        pageErrors: localePageErrors,
      };
    }),
  );
  assert.deepEqual(localePlaceholderStates, [
    {
      language: 'en-US',
      locale: 'en-US',
      pageErrors: [],
      placeholder: 'I',
    },
    {
      language: 'tr-TR',
      locale: 'tr-TR',
      pageErrors: [],
      placeholder: 'I',
    },
  ]);
  assert.deepEqual(textAndIdentifierState.getterState, {
    instanceChanged: true,
    referenceAvoidedGetterDecoy: true,
    uniqueReference: true,
  });
  assert.deepEqual(textAndIdentifierState.detachedState, {
    instanceAvoidedRoot: true,
  });
  assert.deepEqual(textAndIdentifierState.shadowState, {
    instanceAvoidedExactDecoy: true,
    instanceAvoidedPrefixDecoy: true,
    referenceOwned: true,
    uniqueReference: true,
  });
  assert.deepEqual(textAndIdentifierState.movingState, {
    instanceChanged: true,
    referenceChanged: true,
    referenceOwned: true,
    uniqueReference: true,
  });
  assert.deepEqual(textAndIdentifierState.iframeState, {
    instanceChanged: true,
    ownerDocumentChanged: true,
    referenceChanged: true,
    referenceOwned: true,
    uniqueReference: true,
  });

  await maliciousNode.focus();
  assert.equal(
    await maliciousNode.locator('rect.kinship-graph__node-card').getAttribute('stroke'),
    'var(--kinship-graph-focus, #d65b35)',
  );
  assert.equal(await maliciousNode.locator('rect.kinship-graph__node-card').getAttribute('stroke-width'), '4');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await maliciousNode.click();
  await maliciousNode.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-individual-id')), 'mother');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-individual-id')), 'father');
  await page.keyboard.press('ArrowDown');

  const keyboardState = await page.evaluate(() => ({
    activeIndividualId: document.activeElement?.getAttribute('data-individual-id'),
    activations: window.kinshipGraphHarness.callbackEvents.activations.slice(),
    focuses: window.kinshipGraphHarness.callbackEvents.focuses.slice(),
  }));
  assert.equal(keyboardState.activeIndividualId, 'child');
  assert.deepEqual(
    keyboardState.activations.map(({ key, individualId }) => ({ key, individualId })),
    [
      { key: 'Enter', individualId: 'father' },
      { key: ' ', individualId: 'father' },
      { key: '', individualId: 'father' },
    ],
  );
  assert.equal(
    keyboardState.focuses.some(({ individualId }) => individualId === 'father'),
    true,
  );
  assert.equal(
    keyboardState.focuses.some(({ individualId }) => individualId === 'child'),
    true,
  );

  const motherNode = primary.locator('[data-individual-id="mother"]');
  await motherNode.focus();
  await page.evaluate(() => window.kinshipGraphHarness.primary.render(window.kinshipGraphHarness.fullInput));
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-individual-id')), 'mother');
  assert.equal(await primary.locator('g.kinship-graph__node[tabindex="0"]').count(), 1);
  assert.equal(await motherNode.getAttribute('tabindex'), '0');
  assert.equal(await motherNode.locator('rect.kinship-graph__node-card').getAttribute('stroke-width'), '4');
  assert.equal(
    await motherNode.locator('rect.kinship-graph__node-card').getAttribute('stroke'),
    'var(--kinship-graph-focus, #d65b35)',
  );
  await page.keyboard.press('Home');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-individual-id')), 'father');
  await page.keyboard.press('End');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-individual-id')), 'child-c');

  const inactiveSpaceNotCancelled = await placeholderNode.evaluate((element) =>
    element.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })),
  );
  assert.equal(inactiveSpaceNotCancelled, true);

  const publicState = await page.evaluate(() => ({
    primaryIndividuals: window.kinshipGraphHarness.primary.getLayout()?.individuals.length,
    secondaryTransform: document.querySelector('#secondary g.kinship-graph__viewport')?.getAttribute('transform'),
    invalidZoomCode: (() => {
      try {
        window.kinshipGraphHarness.primary.zoomBy(Number.NaN);
        return null;
      } catch (error) {
        return typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
      }
    })(),
    invalidConstructionCodes: [
      [document.createElementNS('http://www.w3.org/2000/svg', 'svg'), {}],
      [document.createElement('div'), { height: Number.MAX_VALUE }],
      [document.createElement('div'), { maxZoom: Number.MAX_VALUE }],
    ].map(([container, options]) => {
      try {
        const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
        Reflect.construct(GraphConstructor, [container, options]);
        return null;
      } catch (error) {
        return typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
      }
    }),
  }));
  assert.equal(publicState.primaryIndividuals, 5);
  assert.equal(publicState.invalidZoomCode, 'INVALID_OPTIONS');
  assert.deepEqual(publicState.invalidConstructionCodes, ['INVALID_CONTAINER', 'INVALID_OPTIONS', 'INVALID_OPTIONS']);

  const hardeningState = await page.evaluate(() => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    const graph = window.kinshipGraphHarness.navigationInput.graph;
    const container = document.createElement('div');
    container.style.width = '720px';
    document.body.append(container);
    const renderer = Reflect.construct(GraphConstructor, [container, { height: 320 }]);
    const frozenIndividuals = Object.freeze([
      Object.freeze({ id: 'father', name: 'Frozen father' }),
      Object.freeze({ id: 'child', name: 'Frozen child' }),
    ]);
    const frozenInput = Object.freeze({ graph, individuals: frozenIndividuals });
    const frozenBefore = JSON.stringify(frozenInput);
    renderer.render(frozenInput);
    const frozenUnchanged = JSON.stringify(frozenInput) === frozenBefore;
    const invalidIndividuals = [
      {},
      (() => {
        const sparse = [];
        sparse.length = 1;
        return sparse;
      })(),
      [{ id: '' }],
      [{ id: ' padded ' }],
      [{ id: 'duplicate' }, { id: 'duplicate' }],
    ];
    const invalidPresentationCodes = invalidIndividuals.map((individuals) => {
      try {
        renderer.render({ graph, individuals });
        return null;
      } catch (error) {
        return typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
      }
    });
    renderer.destroy();
    container.remove();

    const resizeDescriptor = Object.getOwnPropertyDescriptor(window, 'ResizeObserver');
    Object.defineProperty(window, 'ResizeObserver', {
      configurable: true,
      value: undefined,
      writable: true,
    });
    const resizeContainer = document.createElement('div');
    resizeContainer.style.width = '720px';
    document.body.append(resizeContainer);
    const resizeRenderer = Reflect.construct(GraphConstructor, [resizeContainer, { height: 320 }]);
    resizeRenderer.render(window.kinshipGraphHarness.navigationInput);
    const viewBoxBeforeManualFit = resizeContainer.querySelector('svg')?.getAttribute('viewBox');
    resizeContainer.style.width = '480px';
    resizeRenderer.fit();
    const viewBoxAfterManualFit = resizeContainer.querySelector('svg')?.getAttribute('viewBox');
    resizeRenderer.destroy();
    resizeContainer.remove();
    if (resizeDescriptor) {
      Object.defineProperty(window, 'ResizeObserver', resizeDescriptor);
    } else {
      Reflect.deleteProperty(window, 'ResizeObserver');
    }

    const overflowContainer = document.createElement('div');
    overflowContainer.style.width = '720px';
    document.body.append(overflowContainer);
    const overflowRenderer = Reflect.construct(GraphConstructor, [
      overflowContainer,
      {
        height: 320,
        maxZoom: 100,
        minZoom: 100,
        nodeWidth: 1e307,
      },
    ]);
    let overflowCode = null;
    try {
      overflowRenderer.render(window.kinshipGraphHarness.navigationInput);
    } catch (error) {
      overflowCode = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
    }
    const overflowTransform = overflowContainer.querySelector('g.kinship-graph__viewport')?.getAttribute('transform');
    const overflowLayoutCommitted = overflowRenderer.getLayout() !== null;
    const overflowNodeCount = overflowContainer.querySelectorAll('g.kinship-graph__node').length;
    overflowRenderer.destroy();
    overflowContainer.remove();

    const siblingGraph = {
      schemaVersion: 1,
      nodes: [
        {
          id: 'individual:shared-parent',
          kind: 'individual',
          individualId: 'shared-parent',
          resolution: 'resolved',
          gender: 'male',
          lineageDepth: 0,
        },
        {
          id: 'individual:focus-child',
          kind: 'individual',
          individualId: 'focus-child',
          resolution: 'resolved',
          gender: 'female',
          lineageDepth: 1,
        },
        {
          id: 'individual:half-sibling',
          kind: 'individual',
          individualId: 'half-sibling',
          resolution: 'resolved',
          gender: 'male',
          lineageDepth: 1,
        },
        {
          id: 'family:focus',
          kind: 'family',
          pairIds: [],
          origin: 'parentage',
          missingParentRoles: ['mother'],
          lineageDepth: 0,
        },
        {
          id: 'family:sibling',
          kind: 'family',
          pairIds: [],
          origin: 'parentage',
          missingParentRoles: ['mother'],
          lineageDepth: 0,
        },
      ],
      edges: [
        {
          id: 'edge:parent-focus-family',
          kind: 'partner',
          sourceNodeId: 'individual:shared-parent',
          targetNodeId: 'family:focus',
          role: 'male',
        },
        {
          id: 'edge:focus-child',
          kind: 'child',
          sourceNodeId: 'family:focus',
          targetNodeId: 'individual:focus-child',
        },
        {
          id: 'edge:parent-sibling-family',
          kind: 'partner',
          sourceNodeId: 'individual:shared-parent',
          targetNodeId: 'family:sibling',
          role: 'male',
        },
        {
          id: 'edge:half-sibling',
          kind: 'child',
          sourceNodeId: 'family:sibling',
          targetNodeId: 'individual:half-sibling',
        },
      ],
      components: [
        {
          id: 'component:siblings',
          nodeIds: [
            'individual:shared-parent',
            'individual:focus-child',
            'individual:half-sibling',
            'family:focus',
            'family:sibling',
          ],
          rootNodeIds: ['individual:shared-parent'],
          minLineageDepth: 0,
          maxLineageDepth: 1,
        },
      ],
    };
    const siblingContainer = document.createElement('div');
    siblingContainer.style.width = '720px';
    document.body.append(siblingContainer);
    const siblingRenderer = Reflect.construct(GraphConstructor, [siblingContainer, { height: 420 }]);
    const siblingLayout = siblingRenderer.render({
      graph: siblingGraph,
      individuals: [
        { id: 'shared-parent', name: 'Shared parent' },
        { id: 'focus-child', name: 'Focus child' },
        { id: 'half-sibling', name: 'Half sibling' },
      ],
      focusId: 'focus-child',
      depth: 0,
    });
    const focusSiblingLabel = siblingContainer
      .querySelector('[data-individual-id="focus-child"]')
      ?.getAttribute('aria-label');
    siblingRenderer.destroy();
    siblingContainer.remove();

    const siblingCount = 22;
    const siblingNodes = Array.from({ length: siblingCount }, (_value, index) => ({
      id: `individual:child-${index}`,
      kind: 'individual',
      individualId: `child-${index}`,
      resolution: 'resolved',
      gender: 'unknown',
      lineageDepth: 1,
    }));
    const largeSiblingGraph = {
      schemaVersion: 1,
      nodes: [
        {
          id: 'individual:parent-a',
          kind: 'individual',
          individualId: 'parent-a',
          resolution: 'resolved',
          gender: 'male',
          lineageDepth: 0,
        },
        {
          id: 'individual:parent-b',
          kind: 'individual',
          individualId: 'parent-b',
          resolution: 'resolved',
          gender: 'female',
          lineageDepth: 0,
        },
        ...siblingNodes,
        {
          id: 'family:large-siblings',
          kind: 'family',
          pairIds: ['pair:large-siblings'],
          origin: 'both',
          missingParentRoles: [],
          lineageDepth: 0,
        },
      ],
      edges: [
        {
          id: 'edge:parent-a',
          kind: 'partner',
          sourceNodeId: 'individual:parent-a',
          targetNodeId: 'family:large-siblings',
          role: 'male',
        },
        {
          id: 'edge:parent-b',
          kind: 'partner',
          sourceNodeId: 'individual:parent-b',
          targetNodeId: 'family:large-siblings',
          role: 'female',
        },
        ...siblingNodes.map((node, index) => ({
          id: `edge:large-child-${index}`,
          kind: 'child',
          sourceNodeId: 'family:large-siblings',
          targetNodeId: node.id,
        })),
      ],
      components: [
        {
          id: 'component:large-siblings',
          nodeIds: [
            'individual:parent-a',
            'individual:parent-b',
            ...siblingNodes.map((node) => node.id),
            'family:large-siblings',
          ],
          rootNodeIds: ['individual:parent-a', 'individual:parent-b'],
          minLineageDepth: 0,
          maxLineageDepth: 1,
        },
      ],
    };
    const largeSiblingContainer = document.createElement('div');
    largeSiblingContainer.style.width = '720px';
    document.body.append(largeSiblingContainer);
    const largeSiblingRenderer = Reflect.construct(GraphConstructor, [
      largeSiblingContainer,
      { height: 420, maxVisibleNodes: 100 },
    ]);
    largeSiblingRenderer.render({
      graph: largeSiblingGraph,
      individuals: [
        { id: 'parent-a', name: 'Parent A' },
        { id: 'parent-b', name: 'Parent B' },
        ...siblingNodes.map((node, index) => ({ id: node.individualId, name: `Child ${index}` })),
      ],
    });
    const parentRelationshipLabel = largeSiblingContainer
      .querySelector('[data-individual-id="parent-a"]')
      ?.getAttribute('aria-label');
    const childRelationshipLabel = largeSiblingContainer
      .querySelector('[data-individual-id="child-0"]')
      ?.getAttribute('aria-label');
    largeSiblingRenderer.destroy();
    largeSiblingContainer.remove();

    return {
      childRelationshipLabel,
      focusSiblingLabel,
      frozenUnchanged,
      invalidPresentationCodes,
      overflowCode,
      overflowLayoutCommitted,
      overflowNodeCount,
      overflowTransform,
      parentRelationshipLabel,
      siblingFamilyCount: siblingLayout.families.length,
      siblingIndividualIds: siblingLayout.individuals.map(({ node }) => node.individualId).sort(),
      viewBoxAfterManualFit,
      viewBoxBeforeManualFit,
    };
  });
  assert.equal(hardeningState.frozenUnchanged, true);
  assert.deepEqual(hardeningState.invalidPresentationCodes, [
    'INVALID_INDIVIDUAL_DATA',
    'INVALID_INDIVIDUAL_DATA',
    'INVALID_INDIVIDUAL_DATA',
    'INVALID_INDIVIDUAL_DATA',
    'INVALID_INDIVIDUAL_DATA',
  ]);
  assert.equal(hardeningState.viewBoxBeforeManualFit?.split(' ')[2], '720');
  assert.equal(hardeningState.viewBoxAfterManualFit?.split(' ')[2], '480');
  assert.equal(hardeningState.overflowCode, 'INVALID_OPTIONS');
  assert.equal(hardeningState.overflowLayoutCommitted, false);
  assert.equal(hardeningState.overflowNodeCount, 0);
  assert.doesNotMatch(String(hardeningState.overflowTransform), /Infinity|NaN/);
  assert.equal(hardeningState.siblingFamilyCount, 2);
  assert.deepEqual(hardeningState.siblingIndividualIds, ['focus-child', 'half-sibling', 'shared-parent']);
  assert.match(String(hardeningState.focusSiblingLabel), /Siblings: Half sibling/);
  assert.match(String(hardeningState.parentRelationshipLabel), /and 2 more/);
  assert.match(String(hardeningState.childRelationshipLabel), /and 1 more/);

  const resizeFitModeState = await page.evaluate(() => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    const NativeResizeObserver = window.ResizeObserver;
    const resizeCallbacks = [];
    window.ResizeObserver = class {
      constructor(callback) {
        resizeCallbacks.push(callback);
      }

      observe() {}

      disconnect() {}
    };
    try {
      return [true, false].map((zoomEnabled) => {
        const container = document.createElement('div');
        container.style.width = '720px';
        document.body.append(container);
        const renderer = Reflect.construct(GraphConstructor, [
          container,
          {
            height: 320,
            initialFit: false,
            zoom: zoomEnabled,
          },
        ]);
        const resizeCallback = resizeCallbacks.at(-1);
        renderer.render(window.kinshipGraphHarness.navigationInput);
        const unfittedTransform = container.querySelector('g.kinship-graph__viewport')?.getAttribute('transform');
        container.style.width = '680px';
        resizeCallback?.([]);
        const transformAfterUnfittedResize = container
          .querySelector('g.kinship-graph__viewport')
          ?.getAttribute('transform');

        renderer.fit();
        const manualFitTransform = container.querySelector('g.kinship-graph__viewport')?.getAttribute('transform');
        container.style.width = '480px';
        resizeCallback?.([]);
        const transformAfterFittedResize = container
          .querySelector('g.kinship-graph__viewport')
          ?.getAttribute('transform');

        let interactionResizePreserved = null;
        if (zoomEnabled) {
          renderer.zoomBy(1.25);
          const interactedTransform = container.querySelector('g.kinship-graph__viewport')?.getAttribute('transform');
          container.style.width = '420px';
          resizeCallback?.([]);
          interactionResizePreserved =
            container.querySelector('g.kinship-graph__viewport')?.getAttribute('transform') === interactedTransform;
        }

        renderer.fit();
        renderer.render(window.kinshipGraphHarness.fullInput);
        const transformAfterNonFitRender = container
          .querySelector('g.kinship-graph__viewport')
          ?.getAttribute('transform');
        container.style.width = '390px';
        resizeCallback?.([]);
        const nonFitRenderResizePreserved =
          container.querySelector('g.kinship-graph__viewport')?.getAttribute('transform') ===
          transformAfterNonFitRender;
        const viewBoxAfterResize = container.querySelector('svg')?.getAttribute('viewBox');
        renderer.destroy();
        container.remove();
        return {
          fittedResizeRecomputed: transformAfterFittedResize !== manualFitTransform,
          interactionResizePreserved,
          nonFitRenderResizePreserved,
          unfittedResizePreserved: transformAfterUnfittedResize === unfittedTransform,
          viewBoxAfterResize,
          zoomEnabled,
        };
      });
    } finally {
      window.ResizeObserver = NativeResizeObserver;
    }
  });
  assert.deepEqual(resizeFitModeState, [
    {
      fittedResizeRecomputed: true,
      interactionResizePreserved: true,
      nonFitRenderResizePreserved: true,
      unfittedResizePreserved: true,
      viewBoxAfterResize: '0 0 390 320',
      zoomEnabled: true,
    },
    {
      fittedResizeRecomputed: true,
      interactionResizePreserved: null,
      nonFitRenderResizePreserved: true,
      unfittedResizePreserved: true,
      viewBoxAfterResize: '0 0 390 320',
      zoomEnabled: false,
    },
  ]);

  const snapshotBoundaryState = await page.evaluate(() => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    const container = document.createElement('div');
    container.style.width = '720px';
    document.body.append(container);
    let activationCount = 0;
    let activationOptionReads = 0;
    const optionNames = [
      'nodeWidth',
      'nodeHeight',
      'horizontalGap',
      'generationGap',
      'componentGap',
      'padding',
      'maxVisibleNodes',
      'maxVisibleEdges',
      'height',
      'minZoom',
      'maxZoom',
      'zoom',
      'initialFit',
      'ariaLabel',
      'defaultImage',
      'getLabel',
      'getDescription',
      'getImage',
      'getAriaLabel',
      'renderNode',
      'renderFamily',
      'renderEdge',
      'onNodeActivate',
      'onNodeFocus',
    ];
    const optionReads = {};
    const options = new Proxy(
      {},
      {
        get: (_target, property) => {
          if (typeof property !== 'string' || !optionNames.includes(property)) return undefined;
          optionReads[property] = (optionReads[property] ?? 0) + 1;
          if (property === 'height') return 320;
          if (property === 'zoom') return true;
          if (property === 'initialFit') return false;
          if (property === 'ariaLabel') return 'Snapshot boundary graph';
          if (property === 'defaultImage') return null;
          if (property === 'onNodeActivate') {
            activationOptionReads += 1;
            if (activationOptionReads > 1) throw new Error('onNodeActivate option was read twice');
            return () => {
              activationCount += 1;
            };
          }
          return undefined;
        },
      },
    );
    const renderer = Reflect.construct(GraphConstructor, [container, options]);
    const arrayReads = {
      individuals: 0,
      length: 0,
      own: 0,
      index: 0,
      id: 0,
      name: 0,
      description: 0,
      image: 0,
    };
    const presentationRecords = [
      { individualId: 'father', name: 'Snapshot father' },
      { individualId: 'child', name: 'Snapshot child' },
    ].map(({ individualId, name }) => {
      const record = {};
      Object.defineProperties(record, {
        id: {
          enumerable: true,
          get: () => {
            arrayReads.id += 1;
            return individualId;
          },
        },
        name: {
          enumerable: true,
          get: () => {
            arrayReads.name += 1;
            return name;
          },
        },
        description: {
          enumerable: true,
          get: () => {
            arrayReads.description += 1;
            return `${name} description`;
          },
        },
        image: {
          enumerable: true,
          get: () => {
            arrayReads.image += 1;
            return null;
          },
        },
      });
      return record;
    });
    const presentationArray = new Proxy(presentationRecords, {
      get: (target, property, receiver) => {
        if (property === 'length') arrayReads.length += 1;
        if (property === '0' || property === '1') arrayReads.index += 1;
        return Reflect.get(target, property, receiver);
      },
      getOwnPropertyDescriptor: (target, property) => {
        if (property === '0' || property === '1') arrayReads.own += 1;
        return Reflect.getOwnPropertyDescriptor(target, property);
      },
    });
    const input = {
      graph: window.kinshipGraphHarness.navigationInput.graph,
      get individuals() {
        arrayReads.individuals += 1;
        return presentationArray;
      },
    };
    renderer.render(input);
    container
      .querySelector('[data-individual-id="father"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    const customContainer = document.createElement('div');
    customContainer.style.width = '720px';
    document.body.append(customContainer);
    const customRenderer = Reflect.construct(GraphConstructor, [
      customContainer,
      {
        getDescription: () => null,
        getImage: () => null,
        getLabel: (_individual, node) => `Custom ${node.individualId}`,
      },
    ]);
    const delegatedReads = { description: 0, id: 0, image: 0, name: 0 };
    const customIndividuals = ['father', 'child'].map((individualId) => {
      const record = {};
      Object.defineProperties(record, {
        id: {
          enumerable: true,
          get: () => {
            delegatedReads.id += 1;
            return individualId;
          },
        },
        name: {
          enumerable: true,
          get: () => {
            delegatedReads.name += 1;
            throw new Error('custom label delegated to record');
          },
        },
        description: {
          enumerable: true,
          get: () => {
            delegatedReads.description += 1;
            throw new Error('custom description delegated to record');
          },
        },
        image: {
          enumerable: true,
          get: () => {
            delegatedReads.image += 1;
            throw new Error('custom image delegated to record');
          },
        },
      });
      return record;
    });
    customRenderer.render({
      graph: window.kinshipGraphHarness.navigationInput.graph,
      individuals: customIndividuals,
    });
    customRenderer.destroy();
    customContainer.remove();

    let invalidHeightLaterReads = 0;
    let invalidHeightCode = null;
    const invalidHeightOptions = { height: -1 };
    Object.defineProperty(invalidHeightOptions, 'getLabel', {
      get: () => {
        invalidHeightLaterReads += 1;
        throw new Error('late height option getter ran');
      },
    });
    try {
      Reflect.construct(GraphConstructor, [document.createElement('div'), invalidHeightOptions]);
    } catch (error) {
      invalidHeightCode =
        typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
    }

    let invalidZoomLaterReads = 0;
    let invalidZoomCode = null;
    const invalidZoomOptions = { zoom: 'invalid' };
    Object.defineProperty(invalidZoomOptions, 'initialFit', {
      get: () => {
        invalidZoomLaterReads += 1;
        throw new Error('late zoom option getter ran');
      },
    });
    try {
      Reflect.construct(GraphConstructor, [document.createElement('div'), invalidZoomOptions]);
    } catch (error) {
      invalidZoomCode = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
    }

    let invalidGraphIndividualsReads = 0;
    let invalidGraphCode = null;
    try {
      renderer.render({
        graph: { schemaVersion: 2, nodes: [], edges: [], components: [] },
        get individuals() {
          invalidGraphIndividualsReads += 1;
          throw new Error('individuals ran before graph validation');
        },
      });
    } catch (error) {
      invalidGraphCode =
        typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
    }
    renderer.destroy();
    container.remove();

    const destroyContainer = document.createElement('div');
    destroyContainer.style.width = '720px';
    document.body.append(destroyContainer);
    let destroyRenderer = Reflect.construct(GraphConstructor, [destroyContainer]);
    let postDestroyIndividualsReads = 0;
    let destroyBoundaryCode = null;
    try {
      destroyRenderer.render({
        get graph() {
          destroyRenderer.destroy();
          return window.kinshipGraphHarness.navigationInput.graph;
        },
        get individuals() {
          postDestroyIndividualsReads += 1;
          return [];
        },
      });
    } catch (error) {
      destroyBoundaryCode =
        typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
    }
    destroyRenderer = null;
    destroyContainer.remove();

    return {
      activationCount,
      activationOptionReads,
      allOptionReadsOnce:
        Object.keys(optionReads).length === optionNames.length && optionNames.every((name) => optionReads[name] === 1),
      arrayReads,
      delegatedReads,
      destroyBoundaryCode,
      invalidGraphCode,
      invalidGraphIndividualsReads,
      invalidHeightCode,
      invalidHeightLaterReads,
      invalidZoomCode,
      invalidZoomLaterReads,
      postDestroyIndividualsReads,
    };
  });
  assert.deepEqual(snapshotBoundaryState, {
    activationCount: 1,
    activationOptionReads: 1,
    allOptionReadsOnce: true,
    arrayReads: {
      description: 2,
      id: 2,
      image: 2,
      individuals: 1,
      index: 2,
      length: 1,
      name: 2,
      own: 2,
    },
    delegatedReads: {
      description: 0,
      id: 2,
      image: 0,
      name: 0,
    },
    destroyBoundaryCode: 'DESTROYED',
    invalidGraphCode: 'UNSUPPORTED_SCHEMA_VERSION',
    invalidGraphIndividualsReads: 0,
    invalidHeightCode: 'INVALID_OPTIONS',
    invalidHeightLaterReads: 0,
    invalidZoomCode: 'INVALID_OPTIONS',
    invalidZoomLaterReads: 0,
    postDestroyIndividualsReads: 0,
  });

  const callbackAndTransactionState = await page.evaluate(() => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    const crossingNodes = [
      {
        id: 'individual:crossing-father',
        kind: 'individual',
        individualId: 'crossing-father',
        resolution: 'resolved',
        gender: 'male',
        lineageDepth: 0,
      },
      {
        id: 'individual:crossing-mother',
        kind: 'individual',
        individualId: 'crossing-mother',
        resolution: 'resolved',
        gender: 'female',
        lineageDepth: 0,
      },
      {
        id: 'individual:crossing-child',
        kind: 'individual',
        individualId: 'crossing-child',
        resolution: 'resolved',
        gender: 'unknown',
        lineageDepth: 1,
      },
      {
        id: 'individual:crossing-unknown',
        kind: 'individual',
        individualId: 'crossing-unknown',
        resolution: 'unresolved',
        gender: 'unknown',
        lineageDepth: 1,
      },
      {
        id: 'family:crossing-known',
        kind: 'family',
        pairIds: ['pair:crossing-known'],
        origin: 'both',
        missingParentRoles: [],
        lineageDepth: 0,
      },
      {
        id: 'family:crossing-single',
        kind: 'family',
        pairIds: [],
        origin: 'parentage',
        missingParentRoles: ['mother'],
        lineageDepth: 0,
      },
    ];
    const crossingEdges = [
      {
        id: 'edge:crossing-father-known',
        kind: 'partner',
        sourceNodeId: 'individual:crossing-father',
        targetNodeId: 'family:crossing-known',
        role: 'male',
      },
      {
        id: 'edge:crossing-mother-known',
        kind: 'partner',
        sourceNodeId: 'individual:crossing-mother',
        targetNodeId: 'family:crossing-known',
        role: 'female',
      },
      {
        id: 'edge:crossing-child',
        kind: 'child',
        sourceNodeId: 'family:crossing-known',
        targetNodeId: 'individual:crossing-child',
      },
      {
        id: 'edge:crossing-father-single',
        kind: 'partner',
        sourceNodeId: 'individual:crossing-father',
        targetNodeId: 'family:crossing-single',
        role: 'male',
      },
      {
        id: 'edge:crossing-unknown',
        kind: 'child',
        sourceNodeId: 'family:crossing-single',
        targetNodeId: 'individual:crossing-unknown',
      },
    ];
    const crossingGraph = {
      schemaVersion: 1,
      nodes: crossingNodes,
      edges: crossingEdges,
      components: [
        {
          id: 'component:crossing',
          nodeIds: crossingNodes.map((node) => node.id),
          rootNodeIds: ['individual:crossing-father', 'individual:crossing-mother'],
          minLineageDepth: 0,
          maxLineageDepth: 1,
        },
      ],
    };
    const crossingContainer = document.createElement('div');
    crossingContainer.style.width = '760px';
    crossingContainer.style.setProperty('--audit-width', '12px');
    document.body.append(crossingContainer);
    const crossingRenderer = Reflect.construct(GraphConstructor, [
      crossingContainer,
      {
        height: 520,
        renderEdge: ({ element, layoutEdge }) => {
          element.setAttribute('data-audit-edge-id', layoutEdge.edge.id);
          if (layoutEdge.edge.id === 'edge:crossing-unknown') {
            element.setAttribute('stroke-width', '12');
          }
          if (layoutEdge.edge.id === 'edge:crossing-father-single') {
            element.setAttribute('display', 'none');
          }
          if (layoutEdge.edge.id === 'edge:crossing-mother-known') {
            element.setAttribute('stroke-width', 'var(--audit-width)');
          }
          if (layoutEdge.edge.id === 'edge:crossing-father-known') {
            element.setAttribute('stroke-width', '12junk');
            element.setAttribute('stroke', 'rgba(0, 0, 0, 0)');
          }
          if (layoutEdge.edge.id === 'edge:crossing-child') {
            element.setAttribute('stroke-width', '2.5%');
          }
        },
      },
    ]);
    crossingRenderer.render({
      graph: crossingGraph,
      individuals: [
        { id: 'crossing-father', name: 'Father' },
        { id: 'crossing-mother', name: 'Mother' },
        { id: 'crossing-child', name: 'Child' },
        { id: 'crossing-unknown', name: 'Unknown' },
      ],
    });
    const wideMain = crossingContainer.querySelector('[data-audit-edge-id="edge:crossing-unknown"]');
    const hiddenMain = crossingContainer.querySelector('[data-audit-edge-id="edge:crossing-father-single"]');
    const variableMain = crossingContainer.querySelector('[data-audit-edge-id="edge:crossing-mother-known"]');
    const percentageMain = crossingContainer.querySelector('[data-audit-edge-id="edge:crossing-child"]');
    const invalidMain = crossingContainer.querySelector('[data-audit-edge-id="edge:crossing-father-known"]');
    const transparentMain = crossingContainer.querySelector('[data-audit-edge-id="edge:crossing-father-known"]');
    const wideHalo = wideMain?.parentElement?.querySelector('path.kinship-graph__edge-halo');
    const hiddenHalo = hiddenMain?.parentElement?.querySelector('path.kinship-graph__edge-halo');
    const variableHalo = variableMain?.parentElement?.querySelector('path.kinship-graph__edge-halo');
    const percentageHalo = percentageMain?.parentElement?.querySelector('path.kinship-graph__edge-halo');
    const invalidHalo = invalidMain?.parentElement?.querySelector('path.kinship-graph__edge-halo');
    const transparentHalo = transparentMain?.parentElement?.querySelector('path.kinship-graph__edge-halo');
    const edgeCustomization = {
      hiddenHaloDisplay: hiddenHalo?.getAttribute('display'),
      invalidMainAttributeWidth: Number(invalidMain?.getAttribute('stroke-width')),
      invalidHaloAttributeWidth: invalidHalo?.getAttribute('stroke-width'),
      invalidHaloWidth: Number.parseFloat(getComputedStyle(invalidHalo).strokeWidth),
      invalidMainWidth: Number.parseFloat(getComputedStyle(invalidMain).strokeWidth),
      percentageHaloAttributeWidth: percentageHalo?.getAttribute('stroke-width'),
      percentageMainAttributeWidth: percentageMain?.getAttribute('stroke-width'),
      transparentHaloDisplay: transparentHalo?.getAttribute('display'),
      variableHaloAttributeWidth: variableHalo?.getAttribute('stroke-width'),
      variableHaloWidth: Number.parseFloat(getComputedStyle(variableHalo).strokeWidth),
      variableMainAttributeWidth: variableMain?.getAttribute('stroke-width'),
      variableMainWidth: Number.parseFloat(getComputedStyle(variableMain).strokeWidth),
      wideHaloAttributeWidth: wideHalo?.getAttribute('stroke-width'),
      wideHaloWidth: Number.parseFloat(getComputedStyle(wideHalo).strokeWidth),
      wideMainWidth: Number.parseFloat(getComputedStyle(wideMain).strokeWidth),
    };
    crossingRenderer.destroy();
    crossingContainer.remove();

    let getterFailure = false;
    const getterContainer = document.createElement('div');
    getterContainer.style.width = '720px';
    document.body.append(getterContainer);
    const getterRenderer = Reflect.construct(GraphConstructor, [
      getterContainer,
      {
        height: 500,
        getLabel: (individual, node) => {
          if (getterFailure) throw new Error('presentation getter failed');
          return individual?.name ?? node.individualId;
        },
      },
    ]);
    getterRenderer.render(window.kinshipGraphHarness.navigationInput);
    const previousLayout = getterRenderer.getLayout();
    const previousRovingNode = getterContainer.querySelector('g.kinship-graph__node[tabindex="0"]');
    previousRovingNode?.focus();
    const previousMarkup = getterContainer.querySelector('svg')?.innerHTML;
    const previousTransform = getterContainer.querySelector('g.kinship-graph__viewport')?.getAttribute('transform');
    getterFailure = true;
    let getterError = null;
    try {
      getterRenderer.render(window.kinshipGraphHarness.fullInput);
    } catch (error) {
      getterError = String(error);
    }
    const getterFailureState = {
      activePreserved: document.activeElement === previousRovingNode,
      error: getterError,
      layoutPreserved: getterRenderer.getLayout() === previousLayout,
      markupPreserved: getterContainer.querySelector('svg')?.innerHTML === previousMarkup,
      nodeCount: getterContainer.querySelectorAll('g.kinship-graph__node').length,
      rovingPreserved: previousRovingNode?.getAttribute('tabindex'),
      transformPreserved:
        getterContainer.querySelector('g.kinship-graph__viewport')?.getAttribute('transform') === previousTransform,
    };
    getterFailure = false;
    getterRenderer.render(window.kinshipGraphHarness.fullInput);
    const clipNumbers = Array.from(getterContainer.querySelectorAll('clipPath.kinship-graph__image-clip'))
      .map((clipPath) => Number(clipPath.id.match(/clip-(\d+)$/)?.[1]))
      .filter(Number.isFinite);
    getterFailureState.maximumClipNumber = Math.max(...clipNumbers);
    getterRenderer.destroy();
    getterContainer.remove();

    let reentrantGetterMode = 'off';
    const reentrantGetterContainer = document.createElement('div');
    reentrantGetterContainer.style.width = '720px';
    document.body.append(reentrantGetterContainer);
    let reentrantGetterRenderer;
    reentrantGetterRenderer = Reflect.construct(GraphConstructor, [
      reentrantGetterContainer,
      {
        height: 500,
        getLabel: (individual, node) => {
          if (reentrantGetterMode === 'label') {
            reentrantGetterRenderer.render(window.kinshipGraphHarness.fullInput);
          }
          return individual?.name ?? node.individualId;
        },
        getAriaLabel: (individual, layoutNode) => {
          if (reentrantGetterMode === 'aria') {
            reentrantGetterRenderer.render(window.kinshipGraphHarness.reducedInput);
          }
          return individual?.name ?? layoutNode.node.individualId;
        },
      },
    ]);
    reentrantGetterRenderer.render(window.kinshipGraphHarness.navigationInput);
    const reentrantGetterPreviousLayout = reentrantGetterRenderer.getLayout();
    const reentrantGetterFocusedNode = reentrantGetterContainer.querySelector('[data-individual-id="father"]');
    reentrantGetterFocusedNode?.focus();
    reentrantGetterRenderer.zoomBy(1.25);
    const reentrantGetterPreviousMarkup = reentrantGetterContainer.querySelector('svg')?.innerHTML;
    const reentrantGetterPreviousTransform = reentrantGetterContainer
      .querySelector('g.kinship-graph__viewport')
      ?.getAttribute('transform');
    reentrantGetterMode = 'label';
    let reentrantLabelCode = null;
    try {
      reentrantGetterRenderer.render(window.kinshipGraphHarness.fullInput);
    } catch (error) {
      reentrantLabelCode =
        typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
    }
    const reentrantLabelState = {
      activePreserved: document.activeElement === reentrantGetterFocusedNode,
      layoutPreserved: reentrantGetterRenderer.getLayout() === reentrantGetterPreviousLayout,
      markupPreserved: reentrantGetterContainer.querySelector('svg')?.innerHTML === reentrantGetterPreviousMarkup,
      nodeCount: reentrantGetterContainer.querySelectorAll('g.kinship-graph__node').length,
      transformPreserved:
        reentrantGetterContainer.querySelector('g.kinship-graph__viewport')?.getAttribute('transform') ===
        reentrantGetterPreviousTransform,
    };
    reentrantGetterMode = 'aria';
    let reentrantAriaCode = null;
    try {
      reentrantGetterRenderer.render(window.kinshipGraphHarness.fullInput);
    } catch (error) {
      reentrantAriaCode =
        typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
    }
    const reentrantAriaState = {
      activePreserved: document.activeElement === reentrantGetterFocusedNode,
      layoutPreserved: reentrantGetterRenderer.getLayout() === reentrantGetterPreviousLayout,
      markupPreserved: reentrantGetterContainer.querySelector('svg')?.innerHTML === reentrantGetterPreviousMarkup,
      nodeCount: reentrantGetterContainer.querySelectorAll('g.kinship-graph__node').length,
      transformPreserved:
        reentrantGetterContainer.querySelector('g.kinship-graph__viewport')?.getAttribute('transform') ===
        reentrantGetterPreviousTransform,
    };
    reentrantGetterMode = 'off';
    const reentrantGetterReusableLayout = reentrantGetterRenderer.render(window.kinshipGraphHarness.fullInput);
    const reentrantGetterState = {
      aria: reentrantAriaState,
      ariaCode: reentrantAriaCode,
      label: reentrantLabelState,
      labelCode: reentrantLabelCode,
      reusableLayoutCount: reentrantGetterReusableLayout.individuals.length,
      reusableNodeCount: reentrantGetterContainer.querySelectorAll('g.kinship-graph__node').length,
    };
    reentrantGetterRenderer.destroy();
    reentrantGetterContainer.remove();

    let domCallbackFailure = false;
    const domCallbackMarker = new Error('DOM callback failed');
    const domCallbackContainer = document.createElement('div');
    domCallbackContainer.style.width = '720px';
    document.body.append(domCallbackContainer);
    const domCallbackRenderer = Reflect.construct(GraphConstructor, [
      domCallbackContainer,
      {
        height: 500,
        renderEdge: ({ element }) => {
          element.setAttribute(
            domCallbackFailure ? 'data-partial-customization' : 'data-success-customization',
            'true',
          );
        },
        renderNode: ({ element }) => {
          if (domCallbackFailure) {
            const removedNodeLayer = element.parentElement;
            const removedViewport = removedNodeLayer?.parentElement;
            const removedSvg = removedViewport?.parentElement;
            const removedDefs = removedSvg?.querySelector(':scope > defs');
            const removedEdgeLayer = removedViewport?.querySelector(':scope > g.kinship-graph__edges');
            const removedFamilyLayer = removedViewport?.querySelector(':scope > g.kinship-graph__families');
            removedDefs?.remove();
            removedEdgeLayer?.remove();
            removedFamilyLayer?.remove();
            removedNodeLayer?.remove();
            removedViewport?.remove();
            removedSvg?.remove();
            throw domCallbackMarker;
          }
        },
      },
    ]);
    domCallbackRenderer.render(window.kinshipGraphHarness.fullInput);
    const focusedNodeBeforeFailure = domCallbackContainer.querySelector('[data-individual-id="father"]');
    focusedNodeBeforeFailure?.focus();
    domCallbackFailure = true;
    let domCallbackError = null;
    try {
      domCallbackRenderer.render(window.kinshipGraphHarness.reducedInput);
    } catch (error) {
      domCallbackError = error;
    }
    const domCallbackControlContainer = document.createElement('div');
    domCallbackControlContainer.style.width = '720px';
    document.body.append(domCallbackControlContainer);
    const domCallbackControlRenderer = Reflect.construct(GraphConstructor, [
      domCallbackControlContainer,
      {
        height: 500,
      },
    ]);
    domCallbackControlRenderer.render(window.kinshipGraphHarness.reducedInput);
    const domCallbackSvg = domCallbackContainer.querySelector('svg.kinship-graph');
    const domCallbackZoomState = domCallbackContainer.querySelector('g.kinship-graph__zoom-state');
    const domCallbackViewport = domCallbackContainer.querySelector('g.kinship-graph__viewport');
    const domCallbackDefs = domCallbackContainer.querySelector('defs');
    const domCallbackEdgeLayer = domCallbackContainer.querySelector('g.kinship-graph__edges');
    const domCallbackFamilyLayer = domCallbackContainer.querySelector('g.kinship-graph__families');
    const domCallbackNodeLayer = domCallbackContainer.querySelector('g.kinship-graph__nodes');
    const focusedNodeAfterFailure = domCallbackContainer.querySelector('[data-individual-id="father"]');
    domCallbackRenderer.zoomBy(1.1);
    domCallbackRenderer.fit();
    const domCallbackFailureState = {
      activeRestored: document.activeElement === focusedNodeAfterFailure,
      componentCount: domCallbackRenderer.getLayout()?.components.length,
      customAttributeCount: domCallbackContainer.querySelectorAll(
        '[data-partial-customization], [data-success-customization]',
      ).length,
      defsCount: domCallbackContainer.querySelectorAll('svg.kinship-graph > defs').length,
      defsParentIsSvg: domCallbackDefs?.parentElement === domCallbackSvg,
      edgeCount: domCallbackContainer.querySelectorAll('path.kinship-graph__edge').length,
      edgeLayerCount: domCallbackContainer.querySelectorAll(
        'svg.kinship-graph > g.kinship-graph__viewport > g.kinship-graph__edges',
      ).length,
      edgeLayerParentIsViewport: domCallbackEdgeLayer?.parentElement === domCallbackViewport,
      error: String(domCallbackError),
      errorIdentityPreserved: domCallbackError === domCallbackMarker,
      familyCount: domCallbackContainer.querySelectorAll('g.kinship-graph__family').length,
      familyLayerCount: domCallbackContainer.querySelectorAll(
        'svg.kinship-graph > g.kinship-graph__viewport > g.kinship-graph__families',
      ).length,
      familyLayerParentIsViewport: domCallbackFamilyLayer?.parentElement === domCallbackViewport,
      focusedNodeRebuilt: focusedNodeAfterFailure !== focusedNodeBeforeFailure,
      haloCount: domCallbackContainer.querySelectorAll('path.kinship-graph__edge-halo').length,
      individualCount: domCallbackRenderer.getLayout()?.individuals.length,
      nodeCount: domCallbackContainer.querySelectorAll('g.kinship-graph__node').length,
      nodeLayerCount: domCallbackContainer.querySelectorAll(
        'svg.kinship-graph > g.kinship-graph__viewport > g.kinship-graph__nodes',
      ).length,
      nodeLayerParentIsViewport: domCallbackNodeLayer?.parentElement === domCallbackViewport,
      rootParentIsContainer: domCallbackSvg?.parentElement === domCallbackContainer,
      rovingTabindex: focusedNodeAfterFailure?.getAttribute('tabindex'),
      svgChildOrder: Array.from(domCallbackSvg?.children ?? []).map(
        (child) => child.getAttribute('class') ?? child.tagName.toLowerCase(),
      ),
      svgCount: domCallbackContainer.querySelectorAll(':scope > svg.kinship-graph').length,
      transform: domCallbackContainer.querySelector('g.kinship-graph__viewport')?.getAttribute('transform'),
      transformMatchesDefault:
        domCallbackContainer.querySelector('g.kinship-graph__viewport')?.getAttribute('transform') ===
        domCallbackControlContainer.querySelector('g.kinship-graph__viewport')?.getAttribute('transform'),
      viewportCount: domCallbackContainer.querySelectorAll('svg.kinship-graph > g.kinship-graph__viewport').length,
      viewportLayerOrder: Array.from(domCallbackViewport?.children ?? []).map((child) => child.getAttribute('class')),
      viewportParentIsSvg: domCallbackViewport?.parentElement === domCallbackSvg,
      zoomStateAriaHidden: domCallbackZoomState?.getAttribute('aria-hidden'),
      zoomStateCount: domCallbackContainer.querySelectorAll('svg.kinship-graph > g.kinship-graph__zoom-state').length,
      zoomStateParentIsSvg: domCallbackZoomState?.parentElement === domCallbackSvg,
      zoomStatePointerEvents: domCallbackZoomState?.getAttribute('pointer-events'),
    };
    domCallbackFailure = false;
    domCallbackRenderer.render(window.kinshipGraphHarness.reducedInput);
    domCallbackFailureState.reusableIndividualCount = domCallbackRenderer.getLayout()?.individuals.length;
    domCallbackControlRenderer.destroy();
    domCallbackControlContainer.remove();
    domCallbackRenderer.destroy();
    domCallbackContainer.remove();

    let reentrantCallbackMode = 'catch';
    let reentrantCallbackAttempted = false;
    let caughtNestedRenderCode = null;
    const reentrantContainer = document.createElement('div');
    reentrantContainer.style.width = '720px';
    document.body.append(reentrantContainer);
    let reentrantRenderer;
    reentrantRenderer = Reflect.construct(GraphConstructor, [
      reentrantContainer,
      {
        height: 500,
        renderNode: () => {
          if (reentrantCallbackMode === 'off' || reentrantCallbackAttempted) return;
          reentrantCallbackAttempted = true;
          if (reentrantCallbackMode === 'catch') {
            try {
              reentrantRenderer.render(window.kinshipGraphHarness.reducedInput);
            } catch (error) {
              caughtNestedRenderCode =
                typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
            }
            return;
          }
          reentrantRenderer.render(window.kinshipGraphHarness.reducedInput);
        },
      },
    ]);
    const successfulOuterLayout = reentrantRenderer.render(window.kinshipGraphHarness.fullInput);
    const successfulOuterCommitted = successfulOuterLayout === reentrantRenderer.getLayout();
    reentrantCallbackMode = 'throw';
    reentrantCallbackAttempted = false;
    let uncaughtNestedRenderCode = null;
    try {
      reentrantRenderer.render(window.kinshipGraphHarness.fullInput);
    } catch (error) {
      uncaughtNestedRenderCode =
        typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
    }
    const reentrantFailureNodeCount = reentrantContainer.querySelectorAll('g.kinship-graph__node').length;
    const reentrantFailureLayoutCount = reentrantRenderer.getLayout()?.individuals.length;
    reentrantCallbackMode = 'off';
    const reusableLayout = reentrantRenderer.render(window.kinshipGraphHarness.reducedInput);
    const reentrantState = {
      caughtNestedRenderCode,
      failureLayoutCount: reentrantFailureLayoutCount,
      failureNodeCount: reentrantFailureNodeCount,
      outerLayoutCommitted: successfulOuterCommitted,
      successfulOuterCount: successfulOuterLayout.individuals.length,
      uncaughtNestedRenderCode,
      reusableLayoutCount: reusableLayout.individuals.length,
      reusableNodeCount: reentrantContainer.querySelectorAll('g.kinship-graph__node').length,
    };
    reentrantRenderer.destroy();
    reentrantContainer.remove();

    const destroyCallbackContainer = document.createElement('div');
    destroyCallbackContainer.style.width = '720px';
    document.body.append(destroyCallbackContainer);
    const destroyCallbackMarker = new Error('destroy callback marker');
    let destroyCallbackRenderer;
    destroyCallbackRenderer = Reflect.construct(GraphConstructor, [
      destroyCallbackContainer,
      {
        height: 500,
        initialFit: false,
        renderNode: () => {
          destroyCallbackRenderer.destroy();
          throw destroyCallbackMarker;
        },
      },
    ]);
    let destroyCallbackError = null;
    try {
      destroyCallbackRenderer.render(window.kinshipGraphHarness.fullInput);
    } catch (error) {
      destroyCallbackError = error;
    }
    const destroyCallbackState = {
      errorIdentityPreserved: destroyCallbackError === destroyCallbackMarker,
      layoutCleared: destroyCallbackRenderer.getLayout() === null,
      svgCount: destroyCallbackContainer.querySelectorAll('svg.kinship-graph').length,
    };
    destroyCallbackContainer.remove();

    return {
      destroyCallbackState,
      domCallbackFailureState,
      edgeCustomization,
      getterFailureState,
      reentrantGetterState,
      reentrantState,
    };
  });
  assert.equal(callbackAndTransactionState.edgeCustomization.wideMainWidth, 12);
  assert.equal(callbackAndTransactionState.edgeCustomization.wideHaloAttributeWidth, 'calc(12px + 4px)');
  assert.equal(callbackAndTransactionState.edgeCustomization.wideHaloWidth, 16);
  assert.equal(callbackAndTransactionState.edgeCustomization.variableMainAttributeWidth, 'var(--audit-width)');
  assert.equal(callbackAndTransactionState.edgeCustomization.variableMainWidth, 12);
  assert.equal(callbackAndTransactionState.edgeCustomization.variableHaloAttributeWidth, 'calc(12px + 4px)');
  assert.equal(callbackAndTransactionState.edgeCustomization.variableHaloWidth, 16);
  assert.equal(callbackAndTransactionState.edgeCustomization.percentageMainAttributeWidth, '2.5%');
  assert.equal(callbackAndTransactionState.edgeCustomization.percentageHaloAttributeWidth, 'calc(2.5% + 4px)');
  assert.equal(callbackAndTransactionState.edgeCustomization.hiddenHaloDisplay, 'none');
  assert.equal(callbackAndTransactionState.edgeCustomization.transparentHaloDisplay, 'none');
  assert.equal(callbackAndTransactionState.edgeCustomization.invalidMainAttributeWidth, 2.25);
  assert.equal(callbackAndTransactionState.edgeCustomization.invalidHaloAttributeWidth, 'calc(2.25px + 4px)');
  assert.equal(Number.isFinite(callbackAndTransactionState.edgeCustomization.invalidMainWidth), true);
  assert.equal(Number.isFinite(callbackAndTransactionState.edgeCustomization.invalidHaloWidth), true);
  assert.equal(
    callbackAndTransactionState.edgeCustomization.invalidHaloWidth,
    callbackAndTransactionState.edgeCustomization.invalidMainWidth + 4,
  );
  assert.match(String(callbackAndTransactionState.getterFailureState.error), /presentation getter failed/);
  assert.equal(callbackAndTransactionState.getterFailureState.layoutPreserved, true);
  assert.equal(callbackAndTransactionState.getterFailureState.markupPreserved, true);
  assert.equal(callbackAndTransactionState.getterFailureState.transformPreserved, true);
  assert.equal(callbackAndTransactionState.getterFailureState.activePreserved, true);
  assert.equal(callbackAndTransactionState.getterFailureState.rovingPreserved, '0');
  assert.equal(callbackAndTransactionState.getterFailureState.nodeCount, 2);
  assert.equal(callbackAndTransactionState.getterFailureState.maximumClipNumber, 6);
  assert.equal(callbackAndTransactionState.reentrantGetterState.labelCode, 'RENDER_IN_PROGRESS');
  assert.equal(callbackAndTransactionState.reentrantGetterState.label.layoutPreserved, true);
  assert.equal(callbackAndTransactionState.reentrantGetterState.label.markupPreserved, true);
  assert.equal(callbackAndTransactionState.reentrantGetterState.label.transformPreserved, true);
  assert.equal(callbackAndTransactionState.reentrantGetterState.label.activePreserved, true);
  assert.equal(callbackAndTransactionState.reentrantGetterState.label.nodeCount, 2);
  assert.equal(callbackAndTransactionState.reentrantGetterState.ariaCode, 'RENDER_IN_PROGRESS');
  assert.equal(callbackAndTransactionState.reentrantGetterState.aria.layoutPreserved, true);
  assert.equal(callbackAndTransactionState.reentrantGetterState.aria.markupPreserved, true);
  assert.equal(callbackAndTransactionState.reentrantGetterState.aria.transformPreserved, true);
  assert.equal(callbackAndTransactionState.reentrantGetterState.aria.activePreserved, true);
  assert.equal(callbackAndTransactionState.reentrantGetterState.aria.nodeCount, 2);
  assert.equal(callbackAndTransactionState.reentrantGetterState.reusableLayoutCount, 5);
  assert.equal(callbackAndTransactionState.reentrantGetterState.reusableNodeCount, 5);
  assert.match(String(callbackAndTransactionState.domCallbackFailureState.error), /DOM callback failed/);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.individualCount, 2);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.componentCount, 1);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.nodeCount, 2);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.familyCount, 1);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.edgeCount, 2);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.haloCount, 2);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.customAttributeCount, 0);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.errorIdentityPreserved, true);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.activeRestored, true);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.focusedNodeRebuilt, true);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.rovingTabindex, '0');
  assert.equal(callbackAndTransactionState.domCallbackFailureState.svgCount, 1);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.viewportCount, 1);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.defsCount, 1);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.edgeLayerCount, 1);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.familyLayerCount, 1);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.nodeLayerCount, 1);
  assert.deepEqual(callbackAndTransactionState.domCallbackFailureState.svgChildOrder, [
    'title',
    'desc',
    'defs',
    'kinship-graph__zoom-state',
    'kinship-graph__viewport',
  ]);
  assert.deepEqual(callbackAndTransactionState.domCallbackFailureState.viewportLayerOrder, [
    'kinship-graph__edges',
    'kinship-graph__families',
    'kinship-graph__nodes',
  ]);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.rootParentIsContainer, true);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.viewportParentIsSvg, true);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.zoomStateCount, 1);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.zoomStateParentIsSvg, true);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.zoomStateAriaHidden, 'true');
  assert.equal(callbackAndTransactionState.domCallbackFailureState.zoomStatePointerEvents, 'none');
  assert.equal(callbackAndTransactionState.domCallbackFailureState.defsParentIsSvg, true);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.edgeLayerParentIsViewport, true);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.familyLayerParentIsViewport, true);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.nodeLayerParentIsViewport, true);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.reusableIndividualCount, 2);
  assert.doesNotMatch(String(callbackAndTransactionState.domCallbackFailureState.transform), /Infinity|NaN/);
  assert.equal(callbackAndTransactionState.domCallbackFailureState.transformMatchesDefault, true);
  assert.equal(callbackAndTransactionState.reentrantState.caughtNestedRenderCode, 'RENDER_IN_PROGRESS');
  assert.equal(callbackAndTransactionState.reentrantState.uncaughtNestedRenderCode, 'RENDER_IN_PROGRESS');
  assert.equal(callbackAndTransactionState.reentrantState.successfulOuterCount, 5);
  assert.equal(callbackAndTransactionState.reentrantState.outerLayoutCommitted, true);
  assert.equal(callbackAndTransactionState.reentrantState.failureLayoutCount, 5);
  assert.equal(callbackAndTransactionState.reentrantState.failureNodeCount, 5);
  assert.equal(callbackAndTransactionState.reentrantState.reusableLayoutCount, 2);
  assert.equal(callbackAndTransactionState.reentrantState.reusableNodeCount, 2);
  assert.equal(callbackAndTransactionState.destroyCallbackState.errorIdentityPreserved, true);
  assert.equal(callbackAndTransactionState.destroyCallbackState.layoutCleared, true);
  assert.equal(callbackAndTransactionState.destroyCallbackState.svgCount, 0);

  const destroyBoundaryState = await page.evaluate(() => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    const rawAccessorCases = ['id', 'name', 'description', 'image'].map((stage) => {
      const container = document.createElement('div');
      document.body.append(container);
      const counts = {
        id: 0,
        name: 0,
        description: 0,
        image: 0,
      };
      let renderer;
      let destroyed = false;
      const individual = {};
      Object.defineProperties(individual, {
        id: {
          enumerable: true,
          get: () => {
            counts.id += 1;
            if (stage === 'id' && !destroyed) {
              destroyed = true;
              renderer.destroy();
            }
            return 'father';
          },
        },
        name: {
          enumerable: true,
          get: () => {
            counts.name += 1;
            if (stage === 'name' && !destroyed) {
              destroyed = true;
              renderer.destroy();
            }
            return 'Father';
          },
        },
        description: {
          enumerable: true,
          get: () => {
            counts.description += 1;
            if (stage === 'description' && !destroyed) {
              destroyed = true;
              renderer.destroy();
            }
            return 'Founder';
          },
        },
        image: {
          enumerable: true,
          get: () => {
            counts.image += 1;
            if (stage === 'image' && !destroyed) {
              destroyed = true;
              renderer.destroy();
            }
            return null;
          },
        },
      });
      renderer = Reflect.construct(GraphConstructor, [container, { initialFit: false }]);
      let errorCode = null;
      try {
        renderer.render({
          ...window.kinshipGraphHarness.fullInput,
          individuals: [individual],
        });
      } catch (error) {
        errorCode = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
      }
      const result = {
        counts,
        errorCode,
        layoutCleared: renderer.getLayout() === null,
        stage,
        svgCount: container.querySelectorAll('svg.kinship-graph').length,
      };
      renderer.destroy();
      container.remove();
      return result;
    });

    const getterCases = ['getLabel', 'getDescription', 'getImage', 'getAriaLabel'].map((stage) => {
      const container = document.createElement('div');
      document.body.append(container);
      const counts = {
        getLabel: 0,
        getDescription: 0,
        getImage: 0,
        getAriaLabel: 0,
      };
      let renderer;
      let destroyed = false;
      renderer = Reflect.construct(GraphConstructor, [
        container,
        {
          initialFit: false,
          getLabel: (individual, node) => {
            counts.getLabel += 1;
            if (stage === 'getLabel' && !destroyed) {
              destroyed = true;
              renderer.destroy();
            }
            return individual?.name ?? node.individualId;
          },
          getDescription: (individual) => {
            counts.getDescription += 1;
            if (stage === 'getDescription' && !destroyed) {
              destroyed = true;
              renderer.destroy();
            }
            return individual?.description ?? null;
          },
          getImage: (individual) => {
            counts.getImage += 1;
            if (stage === 'getImage' && !destroyed) {
              destroyed = true;
              renderer.destroy();
            }
            return individual?.image ?? null;
          },
          getAriaLabel: (individual, layoutNode) => {
            counts.getAriaLabel += 1;
            if (stage === 'getAriaLabel' && !destroyed) {
              destroyed = true;
              renderer.destroy();
            }
            return individual?.name ?? layoutNode.node.individualId;
          },
        },
      ]);
      let errorCode = null;
      try {
        renderer.render(window.kinshipGraphHarness.fullInput);
      } catch (error) {
        errorCode = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
      }
      const result = {
        counts,
        errorCode,
        layoutCleared: renderer.getLayout() === null,
        stage,
        svgCount: container.querySelectorAll('svg.kinship-graph').length,
      };
      renderer.destroy();
      container.remove();
      return result;
    });

    const domDestroyCases = ['edge', 'family', 'node'].map((stage) => {
      const container = document.createElement('div');
      document.body.append(container);
      const counts = {
        edge: 0,
        family: 0,
        node: 0,
      };
      let renderer;
      let destroyed = false;
      renderer = Reflect.construct(GraphConstructor, [
        container,
        {
          initialFit: false,
          renderEdge: () => {
            counts.edge += 1;
            if (stage === 'edge' && !destroyed) {
              destroyed = true;
              renderer.destroy();
            }
          },
          renderFamily: () => {
            counts.family += 1;
            if (stage === 'family' && !destroyed) {
              destroyed = true;
              renderer.destroy();
            }
          },
          renderNode: () => {
            counts.node += 1;
            if (stage === 'node' && !destroyed) {
              destroyed = true;
              renderer.destroy();
            }
          },
        },
      ]);
      let errorCode = null;
      try {
        renderer.render(window.kinshipGraphHarness.fullInput);
      } catch (error) {
        errorCode = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
      }
      const result = {
        counts,
        errorCode,
        layoutCleared: renderer.getLayout() === null,
        stage,
        svgCount: container.querySelectorAll('svg.kinship-graph').length,
      };
      renderer.destroy();
      container.remove();
      return result;
    });

    const domDestroyAndThrowCases = ['edge', 'family', 'node'].map((stage) => {
      const container = document.createElement('div');
      document.body.append(container);
      const marker = new Error(`destroy and throw from ${stage}`);
      let renderer;
      renderer = Reflect.construct(GraphConstructor, [
        container,
        {
          initialFit: false,
          renderEdge: () => {
            if (stage === 'edge') {
              renderer.destroy();
              throw marker;
            }
          },
          renderFamily: () => {
            if (stage === 'family') {
              renderer.destroy();
              throw marker;
            }
          },
          renderNode: () => {
            if (stage === 'node') {
              renderer.destroy();
              throw marker;
            }
          },
        },
      ]);
      let callbackError = null;
      try {
        renderer.render(window.kinshipGraphHarness.fullInput);
      } catch (error) {
        callbackError = error;
      }
      const result = {
        errorIdentityPreserved: callbackError === marker,
        layoutCleared: renderer.getLayout() === null,
        stage,
        svgCount: container.querySelectorAll('svg.kinship-graph').length,
      };
      renderer.destroy();
      container.remove();
      return result;
    });

    return {
      domDestroyAndThrowCases,
      domDestroyCases,
      getterCases,
      rawAccessorCases,
    };
  });
  assert.deepEqual(
    destroyBoundaryState.rawAccessorCases.map(({ counts, stage }) => ({ counts, stage })),
    [
      {
        stage: 'id',
        counts: { id: 1, name: 0, description: 0, image: 0 },
      },
      {
        stage: 'name',
        counts: { id: 1, name: 1, description: 0, image: 0 },
      },
      {
        stage: 'description',
        counts: { id: 1, name: 1, description: 1, image: 0 },
      },
      {
        stage: 'image',
        counts: { id: 1, name: 1, description: 1, image: 1 },
      },
    ],
  );
  assert.equal(
    destroyBoundaryState.rawAccessorCases.every(({ errorCode }) => errorCode === 'DESTROYED'),
    true,
  );
  assert.equal(
    destroyBoundaryState.rawAccessorCases.every(({ layoutCleared }) => layoutCleared),
    true,
  );
  assert.equal(
    destroyBoundaryState.rawAccessorCases.every(({ svgCount }) => svgCount === 0),
    true,
  );
  assert.deepEqual(
    destroyBoundaryState.getterCases.map(({ counts, stage }) => ({ counts, stage })),
    [
      {
        stage: 'getLabel',
        counts: { getLabel: 1, getDescription: 0, getImage: 0, getAriaLabel: 0 },
      },
      {
        stage: 'getDescription',
        counts: { getLabel: 1, getDescription: 1, getImage: 0, getAriaLabel: 0 },
      },
      {
        stage: 'getImage',
        counts: { getLabel: 1, getDescription: 1, getImage: 1, getAriaLabel: 0 },
      },
      {
        stage: 'getAriaLabel',
        counts: { getLabel: 5, getDescription: 5, getImage: 5, getAriaLabel: 1 },
      },
    ],
  );
  assert.equal(
    destroyBoundaryState.getterCases.every(({ errorCode }) => errorCode === 'DESTROYED'),
    true,
  );
  assert.equal(
    destroyBoundaryState.getterCases.every(({ layoutCleared }) => layoutCleared),
    true,
  );
  assert.equal(
    destroyBoundaryState.getterCases.every(({ svgCount }) => svgCount === 0),
    true,
  );
  assert.deepEqual(
    destroyBoundaryState.domDestroyCases.map(({ counts, stage }) => ({ counts, stage })),
    [
      {
        stage: 'edge',
        counts: { edge: 1, family: 0, node: 0 },
      },
      {
        stage: 'family',
        counts: { edge: 5, family: 1, node: 0 },
      },
      {
        stage: 'node',
        counts: { edge: 5, family: 1, node: 1 },
      },
    ],
  );
  assert.equal(
    destroyBoundaryState.domDestroyCases.every(({ errorCode }) => errorCode === 'DESTROYED'),
    true,
  );
  assert.equal(
    destroyBoundaryState.domDestroyCases.every(({ layoutCleared }) => layoutCleared),
    true,
  );
  assert.equal(
    destroyBoundaryState.domDestroyCases.every(({ svgCount }) => svgCount === 0),
    true,
  );
  assert.equal(
    destroyBoundaryState.domDestroyAndThrowCases.every(({ errorIdentityPreserved }) => errorIdentityPreserved),
    true,
  );
  assert.equal(
    destroyBoundaryState.domDestroyAndThrowCases.every(({ layoutCleared }) => layoutCleared),
    true,
  );
  assert.equal(
    destroyBoundaryState.domDestroyAndThrowCases.every(({ svgCount }) => svgCount === 0),
    true,
  );

  const viewportReentryState = await page.evaluate(() => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    const getterCases = ['fit', 'zoomBy'].flatMap((operation) =>
      [true, false].flatMap((initialFit) =>
        ['caught', 'uncaught'].map((mode) => {
          const container = document.createElement('div');
          const controlContainer = document.createElement('div');
          container.style.width = '720px';
          controlContainer.style.width = '720px';
          document.body.append(container, controlContainer);
          let renderer;
          let active = false;
          let attempted = false;
          let nestedCode = null;
          renderer = Reflect.construct(GraphConstructor, [
            container,
            {
              initialFit,
              getLabel: (individual, node) => {
                if (active && !attempted) {
                  attempted = true;
                  try {
                    if (operation === 'fit') renderer.fit();
                    else renderer.zoomBy(2);
                  } catch (error) {
                    nestedCode =
                      typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
                    if (mode === 'uncaught') throw error;
                  }
                }
                return individual?.name ?? node.individualId;
              },
            },
          ]);
          const controlRenderer = Reflect.construct(GraphConstructor, [controlContainer, { initialFit }]);
          renderer.render(window.kinshipGraphHarness.navigationInput);
          controlRenderer.render(window.kinshipGraphHarness.navigationInput);
          renderer.zoomBy(1.25);
          controlRenderer.zoomBy(1.25);
          const previousLayout = renderer.getLayout();
          const previousTransform = container.querySelector('g.kinship-graph__viewport')?.getAttribute('transform');
          active = true;
          let outerCode = null;
          try {
            renderer.render(window.kinshipGraphHarness.fullInput);
          } catch (error) {
            outerCode = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
          }
          controlRenderer.render(window.kinshipGraphHarness.fullInput);
          const transform = container.querySelector('g.kinship-graph__viewport')?.getAttribute('transform');
          const controlTransform = controlContainer
            .querySelector('g.kinship-graph__viewport')
            ?.getAttribute('transform');
          const result = {
            attempted,
            initialFit,
            layoutCount: renderer.getLayout()?.individuals.length,
            mode,
            nestedCode,
            nodeCount: container.querySelectorAll('g.kinship-graph__node').length,
            operation,
            outerCode,
            previousLayoutPreserved: renderer.getLayout() === previousLayout,
            transformMatchesControl: transform === controlTransform,
            transformPreserved: transform === previousTransform,
          };
          renderer.destroy();
          controlRenderer.destroy();
          container.remove();
          controlContainer.remove();
          return result;
        }),
      ),
    );

    const domCases = ['fit', 'zoomBy'].flatMap((operation) =>
      [true, false].flatMap((initialFit) =>
        ['caught', 'uncaught'].map((mode) => {
          const container = document.createElement('div');
          const controlContainer = document.createElement('div');
          container.style.width = '720px';
          controlContainer.style.width = '720px';
          document.body.append(container, controlContainer);
          let renderer;
          let active = false;
          let attempted = false;
          let nestedCode = null;
          renderer = Reflect.construct(GraphConstructor, [
            container,
            {
              initialFit,
              renderNode: () => {
                if (active && !attempted) {
                  attempted = true;
                  try {
                    if (operation === 'fit') renderer.fit();
                    else renderer.zoomBy(2);
                  } catch (error) {
                    nestedCode =
                      typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
                    if (mode === 'uncaught') throw error;
                  }
                }
              },
            },
          ]);
          const controlRenderer = Reflect.construct(GraphConstructor, [controlContainer, { initialFit }]);
          renderer.render(window.kinshipGraphHarness.navigationInput);
          controlRenderer.render(window.kinshipGraphHarness.navigationInput);
          renderer.zoomBy(1.25);
          controlRenderer.zoomBy(1.25);
          active = true;
          let outerCode = null;
          try {
            renderer.render(window.kinshipGraphHarness.fullInput);
          } catch (error) {
            outerCode = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
          }
          controlRenderer.render(window.kinshipGraphHarness.fullInput);
          const result = {
            attempted,
            initialFit,
            layoutCount: renderer.getLayout()?.individuals.length,
            mode,
            nestedCode,
            nodeCount: container.querySelectorAll('g.kinship-graph__node').length,
            operation,
            outerCode,
            transformMatchesControl:
              container.querySelector('g.kinship-graph__viewport')?.getAttribute('transform') ===
              controlContainer.querySelector('g.kinship-graph__viewport')?.getAttribute('transform'),
          };
          renderer.destroy();
          controlRenderer.destroy();
          container.remove();
          controlContainer.remove();
          return result;
        }),
      ),
    );

    const NativeResizeObserver = window.ResizeObserver;
    const resizeContainer = document.createElement('div');
    resizeContainer.style.width = '720px';
    document.body.append(resizeContainer);
    let resizeCallback = null;
    let resizeCallbackInvoked = false;
    let resizeRenderer = null;
    let resizeOuterCode = null;
    window.ResizeObserver = class {
      constructor(callback) {
        resizeCallback = callback;
      }

      observe() {}

      disconnect() {}
    };
    try {
      resizeRenderer = Reflect.construct(GraphConstructor, [
        resizeContainer,
        {
          renderNode: () => {
            if (!resizeCallbackInvoked) {
              resizeCallbackInvoked = true;
              resizeCallback?.([]);
            }
          },
        },
      ]);
      try {
        resizeRenderer.render(window.kinshipGraphHarness.fullInput);
      } catch (error) {
        resizeOuterCode =
          typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
      }
    } finally {
      window.ResizeObserver = NativeResizeObserver;
    }
    const resizeObserverState = {
      callbackInvoked: resizeCallbackInvoked,
      layoutCount: resizeRenderer?.getLayout()?.individuals.length,
      nodeCount: resizeContainer.querySelectorAll('g.kinship-graph__node').length,
      outerCode: resizeOuterCode,
    };
    resizeRenderer?.destroy();
    resizeContainer.remove();

    return {
      domCases,
      getterCases,
      resizeObserverState,
    };
  });
  assert.equal(
    viewportReentryState.getterCases.every(({ attempted }) => attempted),
    true,
  );
  assert.equal(
    viewportReentryState.getterCases.every(({ nestedCode }) => nestedCode === 'RENDER_IN_PROGRESS'),
    true,
  );
  assert.equal(
    viewportReentryState.getterCases
      .filter(({ mode }) => mode === 'caught')
      .every(
        ({ layoutCount, nodeCount, outerCode, previousLayoutPreserved, transformMatchesControl }) =>
          layoutCount === 5 &&
          nodeCount === 5 &&
          outerCode === null &&
          !previousLayoutPreserved &&
          transformMatchesControl,
      ),
    true,
  );
  assert.equal(
    viewportReentryState.getterCases
      .filter(({ mode }) => mode === 'uncaught')
      .every(
        ({ layoutCount, nodeCount, outerCode, previousLayoutPreserved, transformPreserved }) =>
          layoutCount === 2 &&
          nodeCount === 2 &&
          outerCode === 'RENDER_IN_PROGRESS' &&
          previousLayoutPreserved &&
          transformPreserved,
      ),
    true,
  );
  assert.equal(
    viewportReentryState.domCases.every(({ attempted }) => attempted),
    true,
  );
  assert.equal(
    viewportReentryState.domCases.every(({ nestedCode }) => nestedCode === 'RENDER_IN_PROGRESS'),
    true,
  );
  assert.equal(
    viewportReentryState.domCases.every(
      ({ layoutCount, mode, nodeCount, outerCode, transformMatchesControl }) =>
        layoutCount === 5 &&
        nodeCount === 5 &&
        outerCode === (mode === 'caught' ? null : 'RENDER_IN_PROGRESS') &&
        transformMatchesControl,
    ),
    true,
  );
  assert.deepEqual(viewportReentryState.resizeObserverState, {
    callbackInvoked: true,
    layoutCount: 5,
    nodeCount: 5,
    outerCode: null,
  });

  const renderPhaseEventState = await page.evaluate(() => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    const syntheticCases = ['focus', 'click', 'keydown'].map((eventKind) => {
      const reset = document.createElement('button');
      const container = document.createElement('div');
      document.body.append(reset, container);
      reset.focus();
      let dispatched = false;
      const applicationEvents = [];
      const nestedRenderCodes = [];
      let renderer;
      renderer = Reflect.construct(GraphConstructor, [
        container,
        {
          initialFit: false,
          renderNode: ({ element, layoutNode }) => {
            if (dispatched || layoutNode.node.individualId !== 'mother') return;
            dispatched = true;
            if (eventKind === 'focus') {
              element.focus();
            } else if (eventKind === 'click') {
              element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
            } else {
              element.dispatchEvent(
                new KeyboardEvent('keydown', {
                  bubbles: true,
                  cancelable: true,
                  key: 'Enter',
                }),
              );
            }
          },
          onNodeActivate: ({ event }) => {
            applicationEvents.push(event.type);
            try {
              renderer.render(window.kinshipGraphHarness.reducedInput);
            } catch (error) {
              nestedRenderCodes.push(
                typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown',
              );
            }
          },
          onNodeFocus: ({ event }) => {
            applicationEvents.push(event.type);
            try {
              renderer.render(window.kinshipGraphHarness.reducedInput);
            } catch (error) {
              nestedRenderCodes.push(
                typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown',
              );
            }
          },
        },
      ]);
      let outerCode = null;
      try {
        renderer.render(window.kinshipGraphHarness.fullInput);
      } catch (error) {
        outerCode = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
      }
      const focusedNode = container.querySelector('g.kinship-graph__node:focus');
      const result = {
        activeIndividualId: focusedNode?.getAttribute('data-individual-id') ?? null,
        applicationEvents,
        dispatched,
        eventKind,
        focusedStrokeWidth: focusedNode?.querySelector('rect.kinship-graph__node-card')?.getAttribute('stroke-width'),
        layoutCount: renderer.getLayout()?.individuals.length,
        nestedRenderCodes,
        nodeCount: container.querySelectorAll('g.kinship-graph__node').length,
        outerCode,
        rovingIndividualId: container
          .querySelector('g.kinship-graph__node[tabindex="0"]')
          ?.getAttribute('data-individual-id'),
      };
      renderer.destroy();
      container.remove();
      reset.remove();
      return result;
    });

    const syntheticFailureCases = ['click', 'arrow'].map((eventKind) => {
      const reset = document.createElement('button');
      const container = document.createElement('div');
      document.body.append(reset, container);
      reset.focus();
      const marker = new Error(`synthetic ${eventKind} callback failure`);
      let renderer;
      let dispatched = false;
      let applicationEventCount = 0;
      renderer = Reflect.construct(GraphConstructor, [
        container,
        {
          initialFit: false,
          renderNode: ({ element, layoutNode }) => {
            if (dispatched || layoutNode.node.individualId !== 'mother') return;
            dispatched = true;
            if (eventKind === 'click') {
              element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
            } else {
              element.dispatchEvent(
                new KeyboardEvent('keydown', {
                  bubbles: true,
                  cancelable: true,
                  key: 'ArrowDown',
                }),
              );
            }
            throw marker;
          },
          onNodeActivate: () => {
            applicationEventCount += 1;
          },
          onNodeFocus: () => {
            applicationEventCount += 1;
          },
        },
      ]);
      let callbackError = null;
      try {
        renderer.render(window.kinshipGraphHarness.fullInput);
      } catch (error) {
        callbackError = error;
      }
      const result = {
        applicationEventCount,
        errorIdentityPreserved: callbackError === marker,
        eventKind,
        layoutCount: renderer.getLayout()?.individuals.length,
        nodeCount: container.querySelectorAll('g.kinship-graph__node').length,
        resetFocusPreserved: document.activeElement === reset,
        rovingIndividualId: container
          .querySelector('g.kinship-graph__node[tabindex="0"]')
          ?.getAttribute('data-individual-id'),
      };
      renderer.destroy();
      container.remove();
      reset.remove();
      return result;
    });

    const recoveryContainer = document.createElement('div');
    document.body.append(recoveryContainer);
    let recoveryFailure = false;
    let recoveryFocusCount = 0;
    const recoveryMarker = new Error('focus recovery callback failure');
    const recoveryRenderer = Reflect.construct(GraphConstructor, [
      recoveryContainer,
      {
        initialFit: false,
        renderNode: ({ element }) => {
          if (recoveryFailure) {
            element.parentElement?.remove();
            throw recoveryMarker;
          }
        },
        onNodeFocus: () => {
          recoveryFocusCount += 1;
        },
      },
    ]);
    recoveryRenderer.render(window.kinshipGraphHarness.fullInput);
    recoveryContainer.querySelector('[data-individual-id="father"]')?.focus();
    const recoveryFocusCountBeforeFailure = recoveryFocusCount;
    recoveryFailure = true;
    let recoveryError = null;
    try {
      recoveryRenderer.render(window.kinshipGraphHarness.reducedInput);
    } catch (error) {
      recoveryError = error;
    }
    const recoveredNode = recoveryContainer.querySelector('[data-individual-id="father"]');
    const recoveryState = {
      activeRestored: document.activeElement === recoveredNode,
      errorIdentityPreserved: recoveryError === recoveryMarker,
      focusCountPreserved: recoveryFocusCount === recoveryFocusCountBeforeFailure,
      rovingIndividualId: recoveryContainer
        .querySelector('g.kinship-graph__node[tabindex="0"]')
        ?.getAttribute('data-individual-id'),
      strokeWidth: recoveredNode?.querySelector('rect.kinship-graph__node-card')?.getAttribute('stroke-width'),
    };
    recoveryRenderer.destroy();
    recoveryContainer.remove();

    const externalCases = ['focus', 'click', 'keydown'].map((eventKind) => {
      const reset = document.createElement('button');
      const container = document.createElement('div');
      document.body.append(reset, container);
      reset.focus();
      let renderer;
      const applicationEvents = [];
      const nestedRenderCodes = [];
      renderer = Reflect.construct(GraphConstructor, [
        container,
        {
          initialFit: false,
          onNodeActivate: ({ event }) => {
            applicationEvents.push(event instanceof KeyboardEvent ? `${event.type}:${event.key}` : event.type);
            try {
              renderer.render(window.kinshipGraphHarness.reducedInput);
            } catch (error) {
              nestedRenderCodes.push(
                typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown',
              );
            }
          },
          onNodeFocus: ({ event }) => {
            if (eventKind !== 'focus') return;
            applicationEvents.push(event.type);
            try {
              renderer.render(window.kinshipGraphHarness.reducedInput);
            } catch (error) {
              nestedRenderCodes.push(
                typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown',
              );
            }
          },
        },
      ]);
      renderer.render(window.kinshipGraphHarness.fullInput);
      const node = container.querySelector('[data-individual-id="father"]');
      if (eventKind === 'focus') {
        node?.focus();
      } else if (eventKind === 'click') {
        node?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      } else {
        node?.dispatchEvent(
          new KeyboardEvent('keydown', {
            bubbles: true,
            cancelable: true,
            key: 'Enter',
          }),
        );
      }
      const result = {
        applicationEvents,
        eventKind,
        layoutCount: renderer.getLayout()?.individuals.length,
        nestedRenderCodes,
        nodeCount: container.querySelectorAll('g.kinship-graph__node').length,
      };
      renderer.destroy();
      container.remove();
      reset.remove();
      return result;
    });

    return {
      externalCases,
      recoveryState,
      syntheticCases,
      syntheticFailureCases,
    };
  });
  assert.deepEqual(
    renderPhaseEventState.syntheticCases.map(
      ({
        activeIndividualId,
        applicationEvents,
        dispatched,
        eventKind,
        focusedStrokeWidth,
        layoutCount,
        nestedRenderCodes,
        nodeCount,
        outerCode,
        rovingIndividualId,
      }) => ({
        activeIndividualId,
        applicationEvents,
        dispatched,
        eventKind,
        focusedStrokeWidth,
        layoutCount,
        nestedRenderCodes,
        nodeCount,
        outerCode,
        rovingIndividualId,
      }),
    ),
    [
      {
        activeIndividualId: 'mother',
        applicationEvents: [],
        dispatched: true,
        eventKind: 'focus',
        focusedStrokeWidth: '4',
        layoutCount: 5,
        nestedRenderCodes: [],
        nodeCount: 5,
        outerCode: null,
        rovingIndividualId: 'mother',
      },
      {
        activeIndividualId: null,
        applicationEvents: [],
        dispatched: true,
        eventKind: 'click',
        focusedStrokeWidth: undefined,
        layoutCount: 5,
        nestedRenderCodes: [],
        nodeCount: 5,
        outerCode: null,
        rovingIndividualId: 'father',
      },
      {
        activeIndividualId: null,
        applicationEvents: [],
        dispatched: true,
        eventKind: 'keydown',
        focusedStrokeWidth: undefined,
        layoutCount: 5,
        nestedRenderCodes: [],
        nodeCount: 5,
        outerCode: null,
        rovingIndividualId: 'father',
      },
    ],
  );
  assert.equal(
    renderPhaseEventState.syntheticFailureCases.every(
      ({
        applicationEventCount,
        errorIdentityPreserved,
        layoutCount,
        nodeCount,
        resetFocusPreserved,
        rovingIndividualId,
      }) =>
        applicationEventCount === 0 &&
        errorIdentityPreserved &&
        layoutCount === 5 &&
        nodeCount === 5 &&
        resetFocusPreserved &&
        rovingIndividualId === 'father',
    ),
    true,
  );
  assert.deepEqual(renderPhaseEventState.recoveryState, {
    activeRestored: true,
    errorIdentityPreserved: true,
    focusCountPreserved: true,
    rovingIndividualId: 'father',
    strokeWidth: '4',
  });
  assert.deepEqual(renderPhaseEventState.externalCases, [
    {
      applicationEvents: ['focus'],
      eventKind: 'focus',
      layoutCount: 2,
      nestedRenderCodes: [],
      nodeCount: 2,
    },
    {
      applicationEvents: ['click'],
      eventKind: 'click',
      layoutCount: 2,
      nestedRenderCodes: [],
      nodeCount: 2,
    },
    {
      applicationEvents: ['keydown:Enter'],
      eventKind: 'keydown',
      layoutCount: 2,
      nestedRenderCodes: [],
      nodeCount: 2,
    },
  ]);

  const rootedFocusState = await page.evaluate(async () => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    const shadowHost = document.createElement('div');
    document.body.append(shadowHost);
    const shadowRoot = shadowHost.attachShadow({ mode: 'open' });
    const shadowContainer = document.createElement('div');
    shadowContainer.style.width = '720px';
    shadowRoot.append(shadowContainer);
    let shadowFailure = false;
    const shadowFailureMarker = new Error('shadow callback failure');
    const shadowRenderer = Reflect.construct(GraphConstructor, [
      shadowContainer,
      {
        height: 500,
        renderNode: ({ element }) => {
          if (shadowFailure) {
            element.parentElement?.remove();
            throw shadowFailureMarker;
          }
        },
      },
    ]);
    shadowRenderer.render(window.kinshipGraphHarness.fullInput);
    const shadowNode = shadowContainer.querySelector('[data-individual-id="mother"]');
    shadowNode?.focus();
    const shadowNodeBeforeRender = shadowNode;
    shadowRenderer.render(window.kinshipGraphHarness.fullInput);
    const shadowNodeAfterRender = shadowContainer.querySelector('[data-individual-id="mother"]');
    shadowFailure = true;
    let shadowFailureError = null;
    try {
      shadowRenderer.render(window.kinshipGraphHarness.fullInput);
    } catch (error) {
      shadowFailureError = error;
    }
    const shadowNodeAfterRecovery = shadowContainer.querySelector('[data-individual-id="mother"]');
    const shadowState = {
      documentFocusOnHost: document.activeElement === shadowHost,
      identityPreserved: shadowNodeAfterRender === shadowNodeBeforeRender,
      matchesFocus: shadowNodeAfterRecovery?.matches(':focus'),
      recoveryIdentityChanged: shadowNodeAfterRecovery !== shadowNodeAfterRender,
      rootFocusPreserved: shadowRoot.activeElement === shadowNodeAfterRecovery,
      originalErrorPreserved: shadowFailureError === shadowFailureMarker,
      strokeWidth: shadowNodeAfterRecovery
        ?.querySelector('rect.kinship-graph__node-card')
        ?.getAttribute('stroke-width'),
      tabindex: shadowNodeAfterRecovery?.getAttribute('tabindex'),
    };
    shadowRenderer.destroy();
    shadowHost.remove();

    const iframe = document.createElement('iframe');
    iframe.style.width = '760px';
    iframe.style.height = '620px';
    iframe.srcdoc = '<!doctype html><html><body style="margin:0"></body></html>';
    const iframeLoaded = new Promise((resolve) => iframe.addEventListener('load', resolve, { once: true }));
    document.body.append(iframe);
    await iframeLoaded;
    const iframeDocument = iframe.contentDocument;
    const iframeContainer = iframeDocument?.body;
    let iframeState = null;
    if (iframeDocument && iframeContainer) {
      let iframeFailure = false;
      const iframeFailureMarker = new Error('iframe callback failure');
      const iframeRenderer = Reflect.construct(GraphConstructor, [
        iframeContainer,
        {
          height: 500,
          renderNode: ({ element }) => {
            if (iframeFailure) {
              element.parentElement?.remove();
              throw iframeFailureMarker;
            }
          },
        },
      ]);
      iframeRenderer.render(window.kinshipGraphHarness.fullInput);
      const iframeNode = iframeContainer.querySelector('[data-individual-id="mother"]');
      iframeNode?.focus();
      const iframeNodeBeforeRender = iframeNode;
      iframeRenderer.render(window.kinshipGraphHarness.fullInput);
      const iframeNodeAfterRender = iframeContainer.querySelector('[data-individual-id="mother"]');
      iframeFailure = true;
      let iframeFailureError = null;
      try {
        iframeRenderer.render(window.kinshipGraphHarness.fullInput);
      } catch (error) {
        iframeFailureError = error;
      }
      const iframeNodeAfterRecovery = iframeContainer.querySelector('[data-individual-id="mother"]');
      iframeState = {
        documentFocusOnIframe: document.activeElement === iframe,
        identityPreserved: iframeNodeAfterRender === iframeNodeBeforeRender,
        matchesFocus: iframeNodeAfterRecovery?.matches(':focus'),
        originalErrorPreserved: iframeFailureError === iframeFailureMarker,
        recoveryIdentityChanged: iframeNodeAfterRecovery !== iframeNodeAfterRender,
        rootFocusPreserved: iframeDocument.activeElement === iframeNodeAfterRecovery,
        strokeWidth: iframeNodeAfterRecovery
          ?.querySelector('rect.kinship-graph__node-card')
          ?.getAttribute('stroke-width'),
        tabindex: iframeNodeAfterRecovery?.getAttribute('tabindex'),
      };
      iframeRenderer.destroy();
    }
    iframe.remove();

    return {
      iframeState,
      shadowState,
    };
  });
  assert.equal(rootedFocusState.shadowState.documentFocusOnHost, true);
  assert.equal(rootedFocusState.shadowState.identityPreserved, true);
  assert.equal(rootedFocusState.shadowState.recoveryIdentityChanged, true);
  assert.equal(rootedFocusState.shadowState.originalErrorPreserved, true);
  assert.equal(rootedFocusState.shadowState.matchesFocus, true);
  assert.equal(rootedFocusState.shadowState.rootFocusPreserved, true);
  assert.equal(rootedFocusState.shadowState.strokeWidth, '4');
  assert.equal(rootedFocusState.shadowState.tabindex, '0');
  assert.equal(rootedFocusState.iframeState?.documentFocusOnIframe, true);
  assert.equal(rootedFocusState.iframeState?.identityPreserved, true);
  assert.equal(rootedFocusState.iframeState?.recoveryIdentityChanged, true);
  assert.equal(rootedFocusState.iframeState?.originalErrorPreserved, true);
  assert.equal(rootedFocusState.iframeState?.matchesFocus, true);
  assert.equal(rootedFocusState.iframeState?.rootFocusPreserved, true);
  assert.equal(rootedFocusState.iframeState?.strokeWidth, '4');
  assert.equal(rootedFocusState.iframeState?.tabindex, '0');

  const rendererOwnedRemovalState = await page.evaluate(() => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    const defaultImage = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E';

    const normalContainer = document.createElement('div');
    normalContainer.style.width = '720px';
    document.body.append(normalContainer);
    let normalActivationCount = 0;
    let normalFocusCount = 0;
    const normalRenderer = Reflect.construct(GraphConstructor, [
      normalContainer,
      {
        defaultImage,
        initialFit: false,
        getImage: (_individual, node) => (node.individualId === 'mother' ? 'invalid://normal-mother' : null),
        onNodeActivate: () => {
          normalActivationCount += 1;
        },
        onNodeFocus: () => {
          normalFocusCount += 1;
        },
      },
    ]);
    normalRenderer.render(window.kinshipGraphHarness.fullInput);
    const normalNode = normalContainer.querySelector('[data-individual-id="mother"]');
    const normalImage = normalNode?.querySelector('image.kinship-graph__avatar');
    const normalClipId = normalImage?.getAttribute('clip-path')?.match(/^url\(#(.+)\)$/u)?.[1];
    const normalClip = normalClipId
      ? normalContainer.querySelector(`clipPath[id="${CSS.escape(normalClipId)}"]`)
      : null;
    const normalEdge = normalContainer.querySelector('g.kinship-graph__edge-route');
    const normalFamily = normalContainer.querySelector('g.kinship-graph__family');
    const normalNodeElements = [normalNode, ...Array.from(normalNode?.querySelectorAll('*') ?? [])].filter(Boolean);
    const normalClipElements = [normalClip, ...Array.from(normalClip?.querySelectorAll('*') ?? [])].filter(Boolean);
    const normalEdgeElements = [normalEdge, ...Array.from(normalEdge?.querySelectorAll('*') ?? [])].filter(Boolean);
    const normalFamilyElements = [normalFamily, ...Array.from(normalFamily?.querySelectorAll('*') ?? [])].filter(
      Boolean,
    );
    normalRenderer.render(window.kinshipGraphHarness.reducedInput);
    const normalRovingBeforeEvents = normalContainer
      .querySelector('g.kinship-graph__node[tabindex="0"]')
      ?.getAttribute('data-individual-id');
    normalImage?.setAttribute('href', 'invalid://normal-detached');
    normalImage?.setAttribute('display', 'block');
    normalImage?.setAttribute('data-fallback-attempted', 'false');
    const normalImageHrefBeforeEvents = normalImage?.getAttribute('href');
    normalNode?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
    normalNode?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown' }));
    normalNode?.dispatchEvent(new FocusEvent('focus'));
    normalNode?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    normalImage?.dispatchEvent(new Event('error'));
    const normalAfterExit = {
      activationCount: normalActivationCount,
      clipElements: normalClipElements.map((element) => ({
        connected: element.isConnected,
        dataReleased: !Object.hasOwn(element, '__data__'),
        listenersReleased: !Object.hasOwn(element, '__on'),
      })),
      edgeElements: normalEdgeElements.map((element) => ({
        connected: element.isConnected,
        dataReleased: !Object.hasOwn(element, '__data__'),
        listenersReleased: !Object.hasOwn(element, '__on'),
      })),
      familyElements: normalFamilyElements.map((element) => ({
        connected: element.isConnected,
        dataReleased: !Object.hasOwn(element, '__data__'),
        listenersReleased: !Object.hasOwn(element, '__on'),
      })),
      focusCount: normalFocusCount,
      imageHrefPreserved: normalImage?.getAttribute('href') === normalImageHrefBeforeEvents,
      nodeElements: normalNodeElements.map((element) => ({
        connected: element.isConnected,
        dataReleased: !Object.hasOwn(element, '__data__'),
        listenersReleased: !Object.hasOwn(element, '__on'),
      })),
      rovingIndividualId: normalContainer
        .querySelector('g.kinship-graph__node[tabindex="0"]')
        ?.getAttribute('data-individual-id'),
      tabIndexes: Array.from(normalContainer.querySelectorAll('g.kinship-graph__node')).map((element) =>
        element.getAttribute('tabindex'),
      ),
    };
    normalRenderer.destroy();
    normalImage?.setAttribute('href', 'invalid://normal-after-destroy');
    normalImage?.setAttribute('display', 'block');
    normalImage?.setAttribute('data-fallback-attempted', 'false');
    const normalImageHrefBeforeDestroyEvents = normalImage?.getAttribute('href');
    normalNode?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
    normalNode?.dispatchEvent(new FocusEvent('focus'));
    normalNode?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    normalImage?.dispatchEvent(new Event('error'));
    const normalAfterDestroy = {
      activationCount: normalActivationCount,
      dataReleased: [
        ...normalNodeElements,
        ...normalClipElements,
        ...normalEdgeElements,
        ...normalFamilyElements,
      ].every((element) => !Object.hasOwn(element, '__data__')),
      focusCount: normalFocusCount,
      imageHrefPreserved: normalImage?.getAttribute('href') === normalImageHrefBeforeDestroyEvents,
      listenersReleased: [
        ...normalNodeElements,
        ...normalClipElements,
        ...normalEdgeElements,
        ...normalFamilyElements,
      ].every((element) => !Object.hasOwn(element, '__on')),
    };
    normalContainer.remove();

    const stubContainer = document.createElement('div');
    stubContainer.style.width = '720px';
    document.body.append(stubContainer);
    const stubRenderer = Reflect.construct(GraphConstructor, [stubContainer, { initialFit: false }]);
    stubRenderer.render(window.kinshipGraphHarness.reducedInput);
    const retainedStub = stubContainer.querySelector('g.kinship-graph__missing-parent-stubs path');
    const retainedStubFamily = retainedStub?.parentElement?.parentElement;
    const singleParentGraph = window.kinshipGraphHarness.reducedInput.graph;
    const singleParentFamily = singleParentGraph.nodes.find((node) => node.kind === 'family');
    const addedMother = window.kinshipGraphHarness.fullInput.graph.nodes.find(
      (node) => node.kind === 'individual' && node.individualId === 'mother',
    );
    const expandedSingleParentGraph = {
      ...singleParentGraph,
      nodes: [
        ...singleParentGraph.nodes.map((node) =>
          node.kind === 'family'
            ? {
                ...node,
                missingParentRoles: [],
              }
            : node,
        ),
        addedMother,
      ],
      edges: [
        ...singleParentGraph.edges,
        {
          id: 'edge:added-mother',
          kind: 'partner',
          sourceNodeId: addedMother?.id,
          targetNodeId: singleParentFamily?.id,
          role: 'female',
        },
      ],
      components: singleParentGraph.components.map((component) => ({
        ...component,
        nodeIds: [...component.nodeIds, addedMother?.id],
        rootNodeIds: [...component.rootNodeIds, addedMother?.id],
      })),
    };
    stubRenderer.render({
      graph: expandedSingleParentGraph,
      individuals: [
        ...window.kinshipGraphHarness.reducedInput.individuals,
        window.kinshipGraphHarness.fullInput.individuals.find((individual) => individual.id === 'mother'),
      ],
      focusId: 'father',
    });
    const stubAfterExit = {
      connected: retainedStub?.isConnected,
      dataReleased: retainedStub ? !Object.hasOwn(retainedStub, '__data__') : false,
      familyIdentityPreserved: retainedStubFamily === stubContainer.querySelector('g.kinship-graph__family'),
      listenersReleased: retainedStub ? !Object.hasOwn(retainedStub, '__on') : false,
      stubCount: stubContainer.querySelectorAll('g.kinship-graph__missing-parent-stubs path').length,
    };
    stubRenderer.destroy();
    const stubAfterDestroy = {
      dataReleased: retainedStub ? !Object.hasOwn(retainedStub, '__data__') : false,
      listenersReleased: retainedStub ? !Object.hasOwn(retainedStub, '__on') : false,
    };
    stubContainer.remove();

    const recoveryContainer = document.createElement('div');
    recoveryContainer.style.width = '720px';
    document.body.append(recoveryContainer);
    const recoveryMarker = new Error('renderer-owned cleanup recovery');
    let recoveryFailure = false;
    let recoveryActivationCount = 0;
    let recoveryFocusCount = 0;
    const recoveryRenderer = Reflect.construct(GraphConstructor, [
      recoveryContainer,
      {
        defaultImage,
        initialFit: false,
        getImage: (_individual, node) => (node.individualId === 'father' ? 'invalid://recovery-father' : null),
        renderNode: () => {
          if (recoveryFailure) throw recoveryMarker;
        },
        onNodeActivate: () => {
          recoveryActivationCount += 1;
        },
        onNodeFocus: () => {
          recoveryFocusCount += 1;
        },
      },
    ]);
    recoveryRenderer.render(window.kinshipGraphHarness.fullInput);
    const recoveryNode = recoveryContainer.querySelector('[data-individual-id="father"]');
    const recoveryImage = recoveryNode?.querySelector('image.kinship-graph__avatar');
    const recoveryNodeElements = [recoveryNode, ...Array.from(recoveryNode?.querySelectorAll('*') ?? [])].filter(
      Boolean,
    );
    recoveryFailure = true;
    let recoveryErrorIdentityPreserved = false;
    try {
      recoveryRenderer.render(window.kinshipGraphHarness.fullInput);
    } catch (error) {
      recoveryErrorIdentityPreserved = error === recoveryMarker;
    }
    recoveryImage?.setAttribute('href', 'invalid://recovery-detached');
    recoveryImage?.setAttribute('display', 'block');
    recoveryImage?.setAttribute('data-fallback-attempted', 'false');
    const recoveryImageHrefBeforeEvents = recoveryImage?.getAttribute('href');
    recoveryNode?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
    recoveryNode?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown' }));
    recoveryNode?.dispatchEvent(new FocusEvent('focus'));
    recoveryNode?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    recoveryImage?.dispatchEvent(new Event('error'));
    const recoveryAfterFailure = {
      activationCount: recoveryActivationCount,
      dataReleased: recoveryNodeElements.every((element) => !Object.hasOwn(element, '__data__')),
      errorIdentityPreserved: recoveryErrorIdentityPreserved,
      focusCount: recoveryFocusCount,
      imageHrefPreserved: recoveryImage?.getAttribute('href') === recoveryImageHrefBeforeEvents,
      listenersReleased: recoveryNodeElements.every((element) => !Object.hasOwn(element, '__on')),
      nodeConnected: recoveryNode?.isConnected,
      nodeCount: recoveryContainer.querySelectorAll('g.kinship-graph__node').length,
      rovingIndividualId: recoveryContainer
        .querySelector('g.kinship-graph__node[tabindex="0"]')
        ?.getAttribute('data-individual-id'),
    };
    recoveryRenderer.destroy();
    recoveryImage?.setAttribute('href', 'invalid://recovery-after-destroy');
    recoveryImage?.setAttribute('data-fallback-attempted', 'false');
    const recoveryImageHrefBeforeDestroyEvents = recoveryImage?.getAttribute('href');
    recoveryNode?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
    recoveryNode?.dispatchEvent(new FocusEvent('focus'));
    recoveryNode?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    recoveryImage?.dispatchEvent(new Event('error'));
    const recoveryAfterDestroy = {
      activationCount: recoveryActivationCount,
      dataReleased: recoveryNodeElements.every((element) => !Object.hasOwn(element, '__data__')),
      focusCount: recoveryFocusCount,
      imageHrefPreserved: recoveryImage?.getAttribute('href') === recoveryImageHrefBeforeDestroyEvents,
      listenersReleased: recoveryNodeElements.every((element) => !Object.hasOwn(element, '__on')),
    };
    recoveryContainer.remove();

    const currentContainer = document.createElement('div');
    currentContainer.style.width = '720px';
    document.body.append(currentContainer);
    let currentActivationCount = 0;
    let currentFocusCount = 0;
    const currentRenderer = Reflect.construct(GraphConstructor, [
      currentContainer,
      {
        defaultImage,
        initialFit: false,
        getImage: (_individual, node) => (node.individualId === 'mother' ? 'invalid://current-mother' : null),
        onNodeActivate: () => {
          currentActivationCount += 1;
        },
        onNodeFocus: () => {
          currentFocusCount += 1;
        },
      },
    ]);
    currentRenderer.render(window.kinshipGraphHarness.fullInput);
    const currentNode = currentContainer.querySelector('[data-individual-id="mother"]');
    const currentImage = currentNode?.querySelector('image.kinship-graph__avatar');
    const currentNodeElements = [currentNode, ...Array.from(currentNode?.querySelectorAll('*') ?? [])].filter(Boolean);
    currentRenderer.destroy();
    currentImage?.setAttribute('href', 'invalid://current-after-destroy');
    currentImage?.setAttribute('display', 'block');
    currentImage?.setAttribute('data-fallback-attempted', 'false');
    const currentImageHrefBeforeEvents = currentImage?.getAttribute('href');
    currentNode?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
    currentNode?.dispatchEvent(new FocusEvent('focus'));
    currentNode?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    currentImage?.dispatchEvent(new Event('error'));
    const currentDestroyState = {
      activationCount: currentActivationCount,
      dataReleased: currentNodeElements.every((element) => !Object.hasOwn(element, '__data__')),
      focusCount: currentFocusCount,
      imageHrefPreserved: currentImage?.getAttribute('href') === currentImageHrefBeforeEvents,
      listenersReleased: currentNodeElements.every((element) => !Object.hasOwn(element, '__on')),
      nodeCount: currentNodeElements.length,
      svgCount: currentContainer.querySelectorAll('svg.kinship-graph').length,
    };
    currentContainer.remove();

    return {
      currentDestroyState,
      normalAfterDestroy,
      normalAfterExit,
      normalCounts: {
        clip: normalClipElements.length,
        edge: normalEdgeElements.length,
        family: normalFamilyElements.length,
        node: normalNodeElements.length,
      },
      normalRovingBeforeEvents,
      recoveryAfterDestroy,
      recoveryAfterFailure,
      recoveryNodeCount: recoveryNodeElements.length,
      stubAfterDestroy,
      stubAfterExit,
    };
  });
  assert.deepEqual(rendererOwnedRemovalState.normalCounts, {
    clip: 2,
    edge: 3,
    family: 3,
    node: 7,
  });
  assert.equal(
    [
      ...rendererOwnedRemovalState.normalAfterExit.nodeElements,
      ...rendererOwnedRemovalState.normalAfterExit.clipElements,
      ...rendererOwnedRemovalState.normalAfterExit.edgeElements,
      ...rendererOwnedRemovalState.normalAfterExit.familyElements,
    ].every(({ connected, dataReleased, listenersReleased }) => !connected && dataReleased && listenersReleased),
    true,
  );
  assert.equal(rendererOwnedRemovalState.normalRovingBeforeEvents, 'father');
  assert.equal(rendererOwnedRemovalState.normalAfterExit.rovingIndividualId, 'father');
  assert.deepEqual(rendererOwnedRemovalState.normalAfterExit.tabIndexes, ['0', '-1']);
  assert.equal(rendererOwnedRemovalState.normalAfterExit.activationCount, 0);
  assert.equal(rendererOwnedRemovalState.normalAfterExit.focusCount, 0);
  assert.equal(rendererOwnedRemovalState.normalAfterExit.imageHrefPreserved, true);
  assert.deepEqual(rendererOwnedRemovalState.normalAfterDestroy, {
    activationCount: 0,
    dataReleased: true,
    focusCount: 0,
    imageHrefPreserved: true,
    listenersReleased: true,
  });
  assert.deepEqual(rendererOwnedRemovalState.stubAfterExit, {
    connected: false,
    dataReleased: true,
    familyIdentityPreserved: true,
    listenersReleased: true,
    stubCount: 0,
  });
  assert.deepEqual(rendererOwnedRemovalState.stubAfterDestroy, {
    dataReleased: true,
    listenersReleased: true,
  });
  assert.equal(rendererOwnedRemovalState.recoveryNodeCount, 7);
  assert.deepEqual(rendererOwnedRemovalState.recoveryAfterFailure, {
    activationCount: 0,
    dataReleased: true,
    errorIdentityPreserved: true,
    focusCount: 0,
    imageHrefPreserved: true,
    listenersReleased: true,
    nodeConnected: false,
    nodeCount: 5,
    rovingIndividualId: 'father',
  });
  assert.deepEqual(rendererOwnedRemovalState.recoveryAfterDestroy, {
    activationCount: 0,
    dataReleased: true,
    focusCount: 0,
    imageHrefPreserved: true,
    listenersReleased: true,
  });
  assert.deepEqual(rendererOwnedRemovalState.currentDestroyState, {
    activationCount: 0,
    dataReleased: true,
    focusCount: 0,
    imageHrefPreserved: true,
    listenersReleased: true,
    nodeCount: 7,
    svgCount: 0,
  });

  const applicationListenerOwnershipState = await page.evaluate(() => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;

    const normalContainer = document.createElement('div');
    normalContainer.style.width = '720px';
    document.body.append(normalContainer);
    let normalD3Count = 0;
    let normalNativeCount = 0;
    const normalRenderer = Reflect.construct(GraphConstructor, [normalContainer, { initialFit: false }]);
    normalRenderer.render(window.kinshipGraphHarness.fullInput);
    const normalNode = normalContainer.querySelector('[data-individual-id="mother"]');
    window.d3.select(normalNode).on('audit-normal.zoom', () => {
      normalD3Count += 1;
    });
    normalNode?.addEventListener('audit-normal-native', () => {
      normalNativeCount += 1;
    });
    normalRenderer.render(window.kinshipGraphHarness.reducedInput);
    normalNode?.dispatchEvent(new Event('audit-normal'));
    normalNode?.dispatchEvent(new Event('audit-normal-native'));
    const normal = {
      appZoomListenerCount: (normalNode?.__on ?? []).filter(
        ({ name, type }) => name === 'zoom' && type === 'audit-normal',
      ).length,
      connected: normalNode?.isConnected,
      d3Count: normalD3Count,
      dataReleased: normalNode ? !Object.hasOwn(normalNode, '__data__') : false,
      nativeCount: normalNativeCount,
      rendererListenersReleased: (normalNode?.__on ?? []).every(({ name }) => name !== 'kinship-graph'),
    };
    normalRenderer.destroy();
    normalContainer.remove();

    const recoveryContainer = document.createElement('div');
    recoveryContainer.style.width = '720px';
    document.body.append(recoveryContainer);
    const recoveryMarker = new Error('application listener recovery');
    let recoveryFailure = false;
    let recoveryD3Count = 0;
    let recoveryNativeCount = 0;
    const recoveryRenderer = Reflect.construct(GraphConstructor, [
      recoveryContainer,
      {
        initialFit: false,
        renderNode: () => {
          if (recoveryFailure) throw recoveryMarker;
        },
      },
    ]);
    recoveryRenderer.render(window.kinshipGraphHarness.fullInput);
    const recoveryNode = recoveryContainer.querySelector('[data-individual-id="father"]');
    window.d3.select(recoveryNode).on('audit-recovery.zoom', () => {
      recoveryD3Count += 1;
    });
    recoveryNode?.addEventListener('audit-recovery-native', () => {
      recoveryNativeCount += 1;
    });
    recoveryFailure = true;
    let recoveryErrorIdentityPreserved = false;
    try {
      recoveryRenderer.render(window.kinshipGraphHarness.fullInput);
    } catch (error) {
      recoveryErrorIdentityPreserved = error === recoveryMarker;
    }
    recoveryNode?.dispatchEvent(new Event('audit-recovery'));
    recoveryNode?.dispatchEvent(new Event('audit-recovery-native'));
    const recovery = {
      appZoomListenerCount: (recoveryNode?.__on ?? []).filter(
        ({ name, type }) => name === 'zoom' && type === 'audit-recovery',
      ).length,
      connected: recoveryNode?.isConnected,
      d3Count: recoveryD3Count,
      dataReleased: recoveryNode ? !Object.hasOwn(recoveryNode, '__data__') : false,
      errorIdentityPreserved: recoveryErrorIdentityPreserved,
      nativeCount: recoveryNativeCount,
      rendererListenersReleased: (recoveryNode?.__on ?? []).every(({ name }) => name !== 'kinship-graph'),
    };
    recoveryRenderer.destroy();
    recoveryContainer.remove();

    const destroyContainer = document.createElement('div');
    destroyContainer.style.width = '720px';
    document.body.append(destroyContainer);
    let destroyD3Count = 0;
    let destroyNativeCount = 0;
    let destroyRootD3Count = 0;
    let destroyRootReplacementCount = 0;
    const destroyRenderer = Reflect.construct(GraphConstructor, [destroyContainer, { initialFit: false }]);
    destroyRenderer.render(window.kinshipGraphHarness.fullInput);
    const destroyNode = destroyContainer.querySelector('[data-individual-id="father"]');
    const destroySvg = destroyContainer.querySelector('svg.kinship-graph');
    window.d3.select(destroyNode).on('audit-destroy.zoom', () => {
      destroyD3Count += 1;
    });
    window.d3.select(destroySvg).on('audit-root.zoom', () => {
      destroyRootD3Count += 1;
    });
    window.d3.select(destroySvg).on('wheel.zoom', () => {
      destroyRootReplacementCount += 1;
    });
    destroyNode?.addEventListener('audit-destroy-native', () => {
      destroyNativeCount += 1;
    });
    destroyRenderer.destroy();
    destroyNode?.dispatchEvent(new Event('audit-destroy'));
    destroyNode?.dispatchEvent(new Event('audit-destroy-native'));
    destroySvg?.dispatchEvent(new Event('audit-root'));
    destroySvg?.dispatchEvent(new WheelEvent('wheel'));
    const destroy = {
      appZoomListenerCount: (destroyNode?.__on ?? []).filter(
        ({ name, type }) => name === 'zoom' && type === 'audit-destroy',
      ).length,
      connected: destroyNode?.isConnected,
      d3Count: destroyD3Count,
      dataReleased: destroyNode ? !Object.hasOwn(destroyNode, '__data__') : false,
      nativeCount: destroyNativeCount,
      rendererListenersReleased: (destroyNode?.__on ?? []).every(({ name }) => name !== 'kinship-graph'),
      rootAppZoomListenerCount: (destroySvg?.__on ?? []).filter(
        ({ name, type }) => name === 'zoom' && (type === 'audit-root' || type === 'wheel'),
      ).length,
      rootConnected: destroySvg?.isConnected,
      rootD3Count: destroyRootD3Count,
      rootReplacementCount: destroyRootReplacementCount,
      rootRendererZoomListenerCount: (destroySvg?.__on ?? []).filter(
        ({ name, type }) => name === 'zoom' && type !== 'audit-root' && type !== 'wheel',
      ).length,
      svgCount: destroyContainer.querySelectorAll('svg.kinship-graph').length,
    };
    destroyContainer.remove();

    return {
      destroy,
      normal,
      recovery,
    };
  });
  assert.deepEqual(applicationListenerOwnershipState, {
    destroy: {
      appZoomListenerCount: 1,
      connected: false,
      d3Count: 1,
      dataReleased: true,
      nativeCount: 1,
      rendererListenersReleased: true,
      rootAppZoomListenerCount: 2,
      rootConnected: false,
      rootD3Count: 1,
      rootReplacementCount: 1,
      rootRendererZoomListenerCount: 0,
      svgCount: 0,
    },
    normal: {
      appZoomListenerCount: 1,
      connected: false,
      d3Count: 1,
      dataReleased: true,
      nativeCount: 1,
      rendererListenersReleased: true,
    },
    recovery: {
      appZoomListenerCount: 1,
      connected: false,
      d3Count: 1,
      dataReleased: true,
      errorIdentityPreserved: true,
      nativeCount: 1,
      rendererListenersReleased: true,
    },
  });

  await page.evaluate(() => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;

    const normalContainer = document.createElement('div');
    normalContainer.style.width = '720px';
    document.body.append(normalContainer);
    let normalRenderer = Reflect.construct(GraphConstructor, [normalContainer, { initialFit: false }]);
    normalRenderer.render(window.kinshipGraphHarness.fullInput);
    const normalNode = normalContainer.querySelector('[data-individual-id="mother"]');
    const normalRendererReference = new WeakRef(normalRenderer);
    normalRenderer.render(window.kinshipGraphHarness.reducedInput);
    normalRenderer.destroy();
    normalRenderer = null;
    normalContainer.remove();

    const recoveryContainer = document.createElement('div');
    recoveryContainer.style.width = '720px';
    document.body.append(recoveryContainer);
    const recoveryMarker = new Error('renderer-owned cleanup GC recovery');
    let recoveryFailure = false;
    let recoveryRenderer = Reflect.construct(GraphConstructor, [
      recoveryContainer,
      {
        initialFit: false,
        renderNode: () => {
          if (recoveryFailure) throw recoveryMarker;
        },
      },
    ]);
    recoveryRenderer.render(window.kinshipGraphHarness.fullInput);
    const recoveryNode = recoveryContainer.querySelector('[data-individual-id="father"]');
    const recoveryRendererReference = new WeakRef(recoveryRenderer);
    recoveryFailure = true;
    try {
      recoveryRenderer.render(window.kinshipGraphHarness.fullInput);
    } catch (error) {
      if (error !== recoveryMarker) throw error;
    }
    recoveryRenderer.destroy();
    recoveryRenderer = null;
    recoveryContainer.remove();

    const currentContainer = document.createElement('div');
    currentContainer.style.width = '720px';
    document.body.append(currentContainer);
    let currentRenderer = Reflect.construct(GraphConstructor, [currentContainer, { initialFit: false }]);
    currentRenderer.render(window.kinshipGraphHarness.fullInput);
    const currentNode = currentContainer.querySelector('[data-individual-id="father"]');
    const currentRendererReference = new WeakRef(currentRenderer);
    currentRenderer.destroy();
    currentRenderer = null;
    currentContainer.remove();

    window.kinshipGraphRemovalGc = {
      currentNode,
      currentRendererReference,
      normalNode,
      normalRendererReference,
      recoveryNode,
      recoveryRendererReference,
    };
  });
  const removalCdpSession = await page.context().newCDPSession(page);
  await removalCdpSession.send('HeapProfiler.collectGarbage');
  await page.evaluate(
    () =>
      Array.from({ length: 10_000 }, (_value, index) => ({
        index,
        value: String(index),
      })).length,
  );
  await removalCdpSession.send('HeapProfiler.collectGarbage');
  const rendererOwnedRemovalGcState = await page.evaluate(() => ({
    current: {
      dataReleased: !Object.hasOwn(window.kinshipGraphRemovalGc.currentNode, '__data__'),
      listenersReleased: !Object.hasOwn(window.kinshipGraphRemovalGc.currentNode, '__on'),
      rendererCollected: window.kinshipGraphRemovalGc.currentRendererReference.deref() === undefined,
    },
    normal: {
      dataReleased: !Object.hasOwn(window.kinshipGraphRemovalGc.normalNode, '__data__'),
      listenersReleased: !Object.hasOwn(window.kinshipGraphRemovalGc.normalNode, '__on'),
      rendererCollected: window.kinshipGraphRemovalGc.normalRendererReference.deref() === undefined,
    },
    recovery: {
      dataReleased: !Object.hasOwn(window.kinshipGraphRemovalGc.recoveryNode, '__data__'),
      listenersReleased: !Object.hasOwn(window.kinshipGraphRemovalGc.recoveryNode, '__on'),
      rendererCollected: window.kinshipGraphRemovalGc.recoveryRendererReference.deref() === undefined,
    },
  }));
  await removalCdpSession.detach();
  await page.evaluate(() => Reflect.deleteProperty(window, 'kinshipGraphRemovalGc'));
  assert.deepEqual(rendererOwnedRemovalGcState, {
    current: {
      dataReleased: true,
      listenersReleased: true,
      rendererCollected: true,
    },
    normal: {
      dataReleased: true,
      listenersReleased: true,
      rendererCollected: true,
    },
    recovery: {
      dataReleased: true,
      listenersReleased: true,
      rendererCollected: true,
    },
  });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  const reducedMotionImmediateState = await page.evaluate(() => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    const container = document.createElement('div');
    container.style.width = '720px';
    document.body.append(container);
    const renderer = Reflect.construct(GraphConstructor, [
      container,
      {
        initialFit: false,
      },
    ]);
    renderer.render(window.kinshipGraphHarness.navigationInput);
    const svg = container.querySelector('svg.kinship-graph');
    const zoomState = container.querySelector('g.kinship-graph__zoom-state');
    const viewport = container.querySelector('g.kinship-graph__viewport');
    svg?.dispatchEvent(
      new MouseEvent('dblclick', {
        bubbles: true,
        button: 0,
        cancelable: true,
        clientX: 120,
        clientY: 120,
        view: window,
      }),
    );
    window.kinshipGraphReducedMotion = {
      container,
      renderer,
      svg,
      zoomState,
      viewport,
    };
    return {
      scale: zoomState?.__zoom?.k,
      transform: viewport?.getAttribute('transform'),
      unnamedTransitionCount: Object.values(zoomState?.__transition ?? {}).filter(({ name }) => name === null).length,
    };
  });
  assert.deepEqual(reducedMotionImmediateState, {
    scale: 2,
    transform: reducedMotionImmediateState.transform,
    unnamedTransitionCount: 0,
  });
  assert.match(String(reducedMotionImmediateState.transform), /scale\(2\)/);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const motionPreferenceTransitionState = await page.evaluate(() => {
    const { svg, zoomState } = window.kinshipGraphReducedMotion;
    svg?.dispatchEvent(
      new MouseEvent('dblclick', {
        bubbles: true,
        button: 0,
        cancelable: true,
        clientX: 120,
        clientY: 120,
        shiftKey: true,
        view: window,
      }),
    );
    return {
      scaleBeforeTransitionCompletes: zoomState?.__zoom?.k,
      unnamedTransitionCount: Object.values(zoomState?.__transition ?? {}).filter(({ name }) => name === null).length,
    };
  });
  assert.deepEqual(motionPreferenceTransitionState, {
    scaleBeforeTransitionCompletes: 2,
    unnamedTransitionCount: 1,
  });
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.equal(await page.evaluate(() => window.kinshipGraphReducedMotion.zoomState?.__zoom?.k), 1);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  const reducedMotionDynamicState = await page.evaluate(() => {
    const { svg, viewport, zoomState } = window.kinshipGraphReducedMotion;
    svg?.dispatchEvent(
      new MouseEvent('dblclick', {
        bubbles: true,
        button: 0,
        cancelable: true,
        clientX: 120,
        clientY: 120,
        view: window,
      }),
    );
    return {
      scale: zoomState?.__zoom?.k,
      transform: viewport?.getAttribute('transform'),
      unnamedTransitionCount: Object.values(zoomState?.__transition ?? {}).filter(({ name }) => name === null).length,
    };
  });
  assert.deepEqual(reducedMotionDynamicState, {
    scale: 2,
    transform: reducedMotionDynamicState.transform,
    unnamedTransitionCount: 0,
  });
  assert.match(String(reducedMotionDynamicState.transform), /scale\(2\)/);
  await page.evaluate(() => {
    window.kinshipGraphReducedMotion.renderer.destroy();
    window.kinshipGraphReducedMotion.container.remove();
    Reflect.deleteProperty(window, 'kinshipGraphReducedMotion');
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  const zoomCleanupState = await page.evaluate(async () => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;

    Array.from({ length: 4 }, (_value, index) => index).forEach((index) => {
      const element = document.createElement('div');
      document.body.append(element);
      window.d3.select(element).transition(`kinship-warmup-${index}`).duration(0);
      window.d3.select(element).interrupt(`kinship-warmup-${index}`);
      element.remove();
    });
    const throwingTransitionContainer = document.createElement('div');
    throwingTransitionContainer.style.width = '720px';
    document.body.append(throwingTransitionContainer);
    let throwingTransitionRenderer = Reflect.construct(GraphConstructor, [
      throwingTransitionContainer,
      {
        initialFit: false,
      },
    ]);
    throwingTransitionRenderer.render(window.kinshipGraphHarness.fullInput);
    const throwingTransitionSvg = throwingTransitionContainer.querySelector('svg.kinship-graph');
    const throwingTransitionZoomState = throwingTransitionContainer.querySelector('g.kinship-graph__zoom-state');
    let throwingApplicationInterruptCount = 0;
    window.d3
      .select(throwingTransitionSvg)
      .transition()
      .duration(80)
      .attr('data-throwing-application-transition', 'complete')
      .on('interrupt.application', () => {
        throwingApplicationInterruptCount += 1;
        throw new Error('application transition interrupt must not run');
      });
    await new Promise((resolve) => setTimeout(resolve, 30));
    const throwingTransitionRendererReference = new WeakRef(throwingTransitionRenderer);
    let throwingDestroyThrew = false;
    try {
      throwingTransitionRenderer.destroy();
    } catch {
      throwingDestroyThrew = true;
    }
    throwingTransitionRenderer = null;
    const throwingTransitionAfterDestroy = {
      applicationInterruptCount: throwingApplicationInterruptCount,
      applicationTransitionPreserved: Object.values(throwingTransitionSvg?.__transition ?? {}).some(
        ({ name }) => name === null,
      ),
      destroyThrew: throwingDestroyThrew,
      svgRemoved: throwingTransitionSvg?.isConnected === false,
      zoomReleased: throwingTransitionZoomState !== null && !Object.hasOwn(throwingTransitionZoomState, '__zoom'),
    };
    throwingTransitionContainer.remove();
    await new Promise((resolve) => setTimeout(resolve, 80));
    throwingTransitionAfterDestroy.applicationTransitionCompleted =
      throwingTransitionSvg?.getAttribute('data-throwing-application-transition') === 'complete';

    const transitionContainer = document.createElement('div');
    transitionContainer.style.width = '720px';
    document.body.append(transitionContainer);
    let transitionRenderer = Reflect.construct(GraphConstructor, [
      transitionContainer,
      {
        initialFit: false,
      },
    ]);
    transitionRenderer.render(window.kinshipGraphHarness.fullInput);
    const transitionSvg = transitionContainer.querySelector('svg.kinship-graph');
    const transitionZoomState = transitionContainer.querySelector('g.kinship-graph__zoom-state');
    let unnamedApplicationInterruptCount = 0;
    window.d3
      .select(transitionSvg)
      .transition()
      .duration(10_000)
      .attr('data-unnamed-application-transition', 'complete')
      .on('interrupt.application', () => {
        unnamedApplicationInterruptCount += 1;
      });
    window.d3
      .select(transitionSvg)
      .transition('application-owned')
      .duration(10_000)
      .attr('data-application-transition', 'complete');
    transitionSvg?.dispatchEvent(
      new MouseEvent('dblclick', {
        bubbles: true,
        button: 0,
        cancelable: true,
        clientX: 120,
        clientY: 120,
        view: window,
      }),
    );
    const applicationTransitionNamesBeforeDestroy = Object.values(transitionSvg?.__transition ?? {}).map(
      ({ name }) => name,
    );
    const rendererTransitionNamesBeforeDestroy = Object.values(transitionZoomState?.__transition ?? {}).map(
      ({ name }) => name,
    );
    const transitionRendererReference = new WeakRef(transitionRenderer);
    transitionRenderer.destroy();
    transitionRenderer = null;
    const applicationTransitionNamesAfterDestroy = Object.values(transitionSvg?.__transition ?? {}).map(
      ({ name }) => name,
    );
    const transition = {
      applicationTransitionsInitiallyScheduled:
        applicationTransitionNamesBeforeDestroy.includes(null) &&
        applicationTransitionNamesBeforeDestroy.includes('application-owned'),
      namedApplicationTransitionPreserved: applicationTransitionNamesAfterDestroy.includes('application-owned'),
      rendererTransitionRemoved: !Object.hasOwn(transitionZoomState ?? {}, '__transition'),
      rendererTransitionScheduled: rendererTransitionNamesBeforeDestroy.includes(null),
      svgListenersReleased: (transitionSvg?.__on ?? []).every(({ name }) => name !== 'zoom'),
      unnamedApplicationInterruptCount,
      unnamedApplicationTransitionPreserved: applicationTransitionNamesAfterDestroy.includes(null),
      zoomReleased: transitionZoomState ? !Object.hasOwn(transitionZoomState, '__zoom') : false,
      zoomingReleased: transitionZoomState ? !Object.hasOwn(transitionZoomState, '__zooming') : false,
    };
    window.d3.select(transitionSvg).interrupt('application-owned');
    window.d3.select(transitionSvg).interrupt();
    transition.applicationTransitionCleaned = transitionSvg ? !Object.hasOwn(transitionSvg, '__transition') : false;
    transitionContainer.remove();

    const mouseContainer = document.createElement('div');
    mouseContainer.style.width = '720px';
    document.body.append(mouseContainer);
    let mouseRenderer = Reflect.construct(GraphConstructor, [mouseContainer, { initialFit: false }]);
    mouseRenderer.render(window.kinshipGraphHarness.fullInput);
    const mouseSvg = mouseContainer.querySelector('svg.kinship-graph');
    const mouseZoomState = mouseContainer.querySelector('g.kinship-graph__zoom-state');
    const documentElement = document.documentElement;
    const mouseRootBefore = {
      hasNoSelect: Object.hasOwn(documentElement, '__noselect'),
      mozUserSelect: String(documentElement.style.MozUserSelect ?? ''),
    };
    mouseSvg?.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 140,
        clientY: 140,
        view: window,
      }),
    );
    const mouseListenersBeforeDestroy = (window.__on ?? [])
      .filter(
        ({ name, type }) =>
          (name === 'zoom' && (type === 'mousemove' || type === 'mouseup')) ||
          (name === 'drag' && (type === 'dragstart' || type === 'selectstart')),
      )
      .map(({ name, type }) => `${type}.${name}`)
      .sort();
    const mouseRendererReference = new WeakRef(mouseRenderer);
    mouseRenderer.destroy();
    mouseRenderer = null;
    const mouse = {
      globalListenersAfterDestroy: (window.__on ?? [])
        .filter(
          ({ name, type }) =>
            (name === 'zoom' && (type === 'mousemove' || type === 'mouseup')) ||
            (name === 'drag' && (type === 'dragstart' || type === 'selectstart')),
        )
        .map(({ name, type }) => `${type}.${name}`),
      globalListenersBeforeDestroy: mouseListenersBeforeDestroy,
      rootStateRestored:
        Object.hasOwn(documentElement, '__noselect') === mouseRootBefore.hasNoSelect &&
        String(documentElement.style.MozUserSelect ?? '') === mouseRootBefore.mozUserSelect,
      zoomReleased: mouseZoomState ? !Object.hasOwn(mouseZoomState, '__zoom') : false,
      zoomingReleased: mouseZoomState ? !Object.hasOwn(mouseZoomState, '__zooming') : false,
    };
    mouseContainer.remove();

    const firstMouseContainer = document.createElement('div');
    const secondMouseContainer = document.createElement('div');
    firstMouseContainer.style.width = '720px';
    secondMouseContainer.style.width = '720px';
    document.body.append(firstMouseContainer, secondMouseContainer);
    let firstMouseRenderer = Reflect.construct(GraphConstructor, [firstMouseContainer, { initialFit: false }]);
    let secondMouseRenderer = Reflect.construct(GraphConstructor, [secondMouseContainer, { initialFit: false }]);
    firstMouseRenderer.render(window.kinshipGraphHarness.fullInput);
    secondMouseRenderer.render(window.kinshipGraphHarness.fullInput);
    const firstMouseSvg = firstMouseContainer.querySelector('svg.kinship-graph');
    const secondMouseSvg = secondMouseContainer.querySelector('svg.kinship-graph');
    const firstMouseZoomState = firstMouseContainer.querySelector('g.kinship-graph__zoom-state');
    const secondMouseZoomState = secondMouseContainer.querySelector('g.kinship-graph__zoom-state');
    const secondMouseViewport = secondMouseContainer.querySelector('g.kinship-graph__viewport');
    firstMouseSvg?.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 180,
        clientY: 120,
        view: window,
      }),
    );
    secondMouseSvg?.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 220,
        clientY: 120,
        view: window,
      }),
    );
    const secondMouseListenerSnapshot = (window.__on ?? [])
      .filter(
        ({ name, type }) =>
          (name === 'zoom' && (type === 'mousemove' || type === 'mouseup')) ||
          (name === 'drag' && (type === 'dragstart' || type === 'selectstart')),
      )
      .map(({ listener, name, type }) => ({ listener, name, type }));
    const firstMouseRendererReference = new WeakRef(firstMouseRenderer);
    const secondMouseRendererReference = new WeakRef(secondMouseRenderer);
    firstMouseRenderer.destroy();
    firstMouseRenderer = null;
    const secondMouseListenersPreserved = secondMouseListenerSnapshot.every((snapshot) =>
      (window.__on ?? []).some(
        ({ listener, name, type }) =>
          listener === snapshot.listener && name === snapshot.name && type === snapshot.type,
      ),
    );
    const secondMouseTransformBeforeMove = secondMouseViewport?.getAttribute('transform');
    window.dispatchEvent(
      new MouseEvent('mousemove', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 280,
        clientY: 180,
        view: window,
      }),
    );
    const secondMouseTransformAfterMove = secondMouseViewport?.getAttribute('transform');
    const firstMouseZoomingReleased = firstMouseZoomState ? !Object.hasOwn(firstMouseZoomState, '__zooming') : false;
    const secondMouseStillActive = secondMouseZoomState ? Object.hasOwn(secondMouseZoomState, '__zooming') : false;
    secondMouseRenderer.destroy();
    secondMouseRenderer = null;
    const overlappingMouse = {
      firstZoomingReleased: firstMouseZoomingReleased,
      globalListenersReleased: (window.__on ?? []).every(
        ({ name, type }) =>
          !(
            (name === 'zoom' && (type === 'mousemove' || type === 'mouseup')) ||
            (name === 'drag' && (type === 'dragstart' || type === 'selectstart'))
          ),
      ),
      secondGestureMoved: secondMouseTransformAfterMove !== secondMouseTransformBeforeMove,
      secondListenersPreserved: secondMouseListenersPreserved,
      secondWasActive: secondMouseStillActive,
      secondZoomingReleased: secondMouseZoomState ? !Object.hasOwn(secondMouseZoomState, '__zooming') : false,
    };
    firstMouseContainer.remove();
    secondMouseContainer.remove();

    const wheelContainer = document.createElement('div');
    wheelContainer.style.width = '720px';
    document.body.append(wheelContainer);
    let wheelRenderer = Reflect.construct(GraphConstructor, [wheelContainer, { initialFit: false }]);
    wheelRenderer.render(window.kinshipGraphHarness.fullInput);
    const wheelSvg = wheelContainer.querySelector('svg.kinship-graph');
    const wheelZoomState = wheelContainer.querySelector('g.kinship-graph__zoom-state');
    const wheelCancelled = !wheelSvg?.dispatchEvent(
      new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        clientX: 160,
        clientY: 160,
        ctrlKey: true,
        deltaY: -100,
        view: window,
      }),
    );
    const wheelTimerScheduled = Boolean(wheelZoomState?.__zooming?.wheel);
    const wheelRendererReference = new WeakRef(wheelRenderer);
    wheelRenderer.destroy();
    wheelRenderer = null;
    const wheel = {
      eventCancelled: wheelCancelled,
      timerScheduled: wheelTimerScheduled,
      zoomReleased: wheelZoomState ? !Object.hasOwn(wheelZoomState, '__zoom') : false,
      zoomingReleased: wheelZoomState ? !Object.hasOwn(wheelZoomState, '__zooming') : false,
    };
    wheelContainer.remove();

    window.kinshipGraphZoomCleanup = {
      references: {
        firstMouse: firstMouseRendererReference,
        mouse: mouseRendererReference,
        secondMouse: secondMouseRendererReference,
        throwingTransition: throwingTransitionRendererReference,
        transition: transitionRendererReference,
        wheel: wheelRendererReference,
      },
      svgs: {
        firstMouse: firstMouseZoomState,
        mouse: mouseZoomState,
        secondMouse: secondMouseZoomState,
        throwingTransition: throwingTransitionZoomState,
        transition: transitionZoomState,
        wheel: wheelZoomState,
      },
    };

    return {
      mouse,
      overlappingMouse,
      throwingTransition: throwingTransitionAfterDestroy,
      transition,
      wheel,
    };
  });
  assert.deepEqual(zoomCleanupState.throwingTransition, {
    applicationInterruptCount: 0,
    applicationTransitionCompleted: true,
    applicationTransitionPreserved: true,
    destroyThrew: false,
    svgRemoved: true,
    zoomReleased: true,
  });
  assert.deepEqual(zoomCleanupState.transition, {
    applicationTransitionCleaned: true,
    applicationTransitionsInitiallyScheduled: true,
    namedApplicationTransitionPreserved: true,
    rendererTransitionRemoved: true,
    rendererTransitionScheduled: true,
    svgListenersReleased: true,
    unnamedApplicationInterruptCount: 0,
    unnamedApplicationTransitionPreserved: true,
    zoomReleased: true,
    zoomingReleased: true,
  });
  assert.deepEqual(zoomCleanupState.mouse, {
    globalListenersAfterDestroy: [],
    globalListenersBeforeDestroy: [],
    rootStateRestored: true,
    zoomReleased: true,
    zoomingReleased: true,
  });
  assert.deepEqual(zoomCleanupState.overlappingMouse, {
    firstZoomingReleased: true,
    globalListenersReleased: true,
    secondGestureMoved: true,
    secondListenersPreserved: true,
    secondWasActive: true,
    secondZoomingReleased: true,
  });
  assert.deepEqual(zoomCleanupState.wheel, {
    eventCancelled: true,
    timerScheduled: true,
    zoomReleased: true,
    zoomingReleased: true,
  });
  const mouseFallbackState = await page.evaluate(async () => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    const iframe = document.createElement('iframe');
    iframe.srcdoc = '<!doctype html><html><body></body></html>';
    const loaded = new Promise((resolve) => iframe.addEventListener('load', resolve, { once: true }));
    document.body.append(iframe);
    await loaded;
    const frameWindow = iframe.contentWindow;
    const frameDocument = iframe.contentDocument;
    if (!frameWindow || !frameDocument) {
      iframe.remove();
      return null;
    }
    const root = frameDocument.documentElement;
    const descriptorRecords = [];
    let prototype = root;
    while (prototype) {
      if (Object.hasOwn(prototype, 'onselectstart')) {
        const descriptor = Object.getOwnPropertyDescriptor(prototype, 'onselectstart');
        if (descriptor?.configurable) {
          descriptorRecords.push({ descriptor, prototype });
          Reflect.deleteProperty(prototype, 'onselectstart');
        }
      }
      prototype = Object.getPrototypeOf(prototype);
    }
    const coordinatorKey = Symbol.for('@naviary-sanctuary/kinship-graph.mouse-fallback-coordinator');
    root.style.MozUserSelect = 'text';
    Reflect.deleteProperty(root, '__noselect');
    const fallbackForced = !Reflect.has(root, 'onselectstart');

    const firstContainer = frameDocument.createElement('div');
    const secondContainer = frameDocument.createElement('div');
    firstContainer.style.width = '720px';
    secondContainer.style.width = '720px';
    frameDocument.body.append(firstContainer, secondContainer);
    const firstRenderer = Reflect.construct(GraphConstructor, [
      firstContainer,
      {
        initialFit: false,
      },
    ]);
    const secondRenderer = Reflect.construct(GraphConstructor, [
      secondContainer,
      {
        initialFit: false,
      },
    ]);
    firstRenderer.render(window.kinshipGraphHarness.navigationInput);
    secondRenderer.render(window.kinshipGraphHarness.navigationInput);
    const firstSvg = firstContainer.querySelector('svg.kinship-graph');
    const secondSvg = secondContainer.querySelector('svg.kinship-graph');
    firstSvg?.dispatchEvent(
      new frameWindow.MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 120,
        clientY: 120,
        view: frameWindow,
      }),
    );
    secondSvg?.dispatchEvent(
      new frameWindow.MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 180,
        clientY: 120,
        view: frameWindow,
      }),
    );
    const secondListenerSnapshot = (frameWindow.__on ?? [])
      .filter(
        ({ name, type }) =>
          (name === 'zoom' && (type === 'mousemove' || type === 'mouseup')) ||
          (name === 'drag' && type === 'dragstart'),
      )
      .map(({ listener, name, type }) => ({ listener, name, type }));
    firstRenderer.destroy();
    const firstDestroyPreservedSecond = secondListenerSnapshot.every((snapshot) =>
      (frameWindow.__on ?? []).some(
        ({ listener, name, type }) =>
          listener === snapshot.listener && name === snapshot.name && type === snapshot.type,
      ),
    );
    const firstDestroyWorkingState = {
      hasMarker: Object.hasOwn(root, '__noselect'),
      mozUserSelect: root.style.MozUserSelect,
    };
    secondRenderer.destroy();
    const nestedForward = {
      coordinatorReleased: !Reflect.has(frameWindow, coordinatorKey),
      firstDestroyPreservedSecond,
      firstDestroyWorkingState,
      globalRendererListenersReleased: (frameWindow.__on ?? []).every(
        ({ name, type }) =>
          !(
            (name === 'zoom' && (type === 'mousemove' || type === 'mouseup')) ||
            (name === 'drag' && type === 'dragstart')
          ),
      ),
      markerRestored: !Object.hasOwn(root, '__noselect'),
      styleRestored: root.style.MozUserSelect === 'text',
    };
    firstContainer.remove();
    secondContainer.remove();

    const reverseFirstContainer = frameDocument.createElement('div');
    const reverseSecondContainer = frameDocument.createElement('div');
    reverseFirstContainer.style.width = '720px';
    reverseSecondContainer.style.width = '720px';
    frameDocument.body.append(reverseFirstContainer, reverseSecondContainer);
    const reverseFirstRenderer = Reflect.construct(GraphConstructor, [
      reverseFirstContainer,
      {
        initialFit: false,
      },
    ]);
    const reverseSecondRenderer = Reflect.construct(GraphConstructor, [
      reverseSecondContainer,
      {
        initialFit: false,
      },
    ]);
    reverseFirstRenderer.render(window.kinshipGraphHarness.navigationInput);
    reverseSecondRenderer.render(window.kinshipGraphHarness.navigationInput);
    reverseFirstContainer.querySelector('svg.kinship-graph')?.dispatchEvent(
      new frameWindow.MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 120,
        clientY: 120,
        view: frameWindow,
      }),
    );
    reverseSecondContainer.querySelector('svg.kinship-graph')?.dispatchEvent(
      new frameWindow.MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 180,
        clientY: 120,
        view: frameWindow,
      }),
    );
    reverseSecondRenderer.destroy();
    const reverseAfterOwnerDestroy = {
      markerRestored: !Object.hasOwn(root, '__noselect'),
      rendererListenersReleased: (frameWindow.__on ?? []).every(
        ({ name, type }) =>
          !(
            (name === 'zoom' && (type === 'mousemove' || type === 'mouseup')) ||
            (name === 'drag' && type === 'dragstart')
          ),
      ),
      styleRestored: root.style.MozUserSelect === 'text',
    };
    reverseFirstRenderer.destroy();
    const nestedReverse = {
      ...reverseAfterOwnerDestroy,
      coordinatorReleased: !Reflect.has(frameWindow, coordinatorKey),
      staleDestroyPreservedRestoredMarker: !Object.hasOwn(root, '__noselect'),
      staleDestroyPreservedRestoredStyle: root.style.MozUserSelect === 'text',
    };
    reverseFirstContainer.remove();
    reverseSecondContainer.remove();

    const replacementContainer = frameDocument.createElement('div');
    replacementContainer.style.width = '720px';
    frameDocument.body.append(replacementContainer);
    const replacementRenderer = Reflect.construct(GraphConstructor, [
      replacementContainer,
      {
        initialFit: false,
      },
    ]);
    replacementRenderer.render(window.kinshipGraphHarness.navigationInput);
    replacementContainer.querySelector('svg.kinship-graph')?.dispatchEvent(
      new frameWindow.MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 140,
        clientY: 140,
        view: frameWindow,
      }),
    );
    let applicationMouseMoveCount = 0;
    let applicationMouseUpCount = 0;
    const applicationMouseMove = () => {
      applicationMouseMoveCount += 1;
    };
    const applicationMouseUp = () => {
      applicationMouseUpCount += 1;
    };
    window.d3
      .select(frameWindow)
      .on('mousemove.zoom', applicationMouseMove, true)
      .on('mouseup.zoom', applicationMouseUp, true);
    replacementRenderer.destroy();
    frameWindow.dispatchEvent(
      new frameWindow.MouseEvent('mousemove', {
        bubbles: true,
        buttons: 0,
        cancelable: true,
        view: frameWindow,
      }),
    );
    frameWindow.dispatchEvent(
      new frameWindow.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        buttons: 0,
        cancelable: true,
        view: frameWindow,
      }),
    );
    const replacement = {
      applicationListenersDispatched: applicationMouseMoveCount === 1 && applicationMouseUpCount === 1,
      applicationListenersPreserved:
        (frameWindow.__on ?? []).some(
          ({ name, type, value }) => value === applicationMouseMove && name === 'zoom' && type === 'mousemove',
        ) &&
        (frameWindow.__on ?? []).some(
          ({ name, type, value }) => value === applicationMouseUp && name === 'zoom' && type === 'mouseup',
        ),
      coordinatorReleased: !Reflect.has(frameWindow, coordinatorKey),
      markerRestored: !Object.hasOwn(root, '__noselect'),
      rendererDragReleased: (frameWindow.__on ?? []).every(
        ({ name, type }) => !(name === 'drag' && type === 'dragstart'),
      ),
      styleRestored: root.style.MozUserSelect === 'text',
    };
    window.d3.select(frameWindow).on('mousemove.zoom mouseup.zoom', null);
    replacementContainer.remove();

    const dragReplacementContainer = frameDocument.createElement('div');
    dragReplacementContainer.style.width = '720px';
    frameDocument.body.append(dragReplacementContainer);
    const dragReplacementRenderer = Reflect.construct(GraphConstructor, [
      dragReplacementContainer,
      {
        initialFit: false,
      },
    ]);
    dragReplacementRenderer.render(window.kinshipGraphHarness.navigationInput);
    dragReplacementContainer.querySelector('svg.kinship-graph')?.dispatchEvent(
      new frameWindow.MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 140,
        clientY: 140,
        view: frameWindow,
      }),
    );
    let applicationDragCount = 0;
    const applicationDrag = () => {
      applicationDragCount += 1;
    };
    window.d3.select(frameWindow).on('dragstart.drag', applicationDrag, true);
    dragReplacementRenderer.destroy();
    frameWindow.dispatchEvent(
      new frameWindow.DragEvent('dragstart', {
        bubbles: true,
        cancelable: true,
        view: frameWindow,
      }),
    );
    const dragReplacement = {
      applicationListenerDispatched: applicationDragCount === 1,
      applicationListenerPreserved: (frameWindow.__on ?? []).some(
        ({ name, type, value }) => value === applicationDrag && name === 'drag' && type === 'dragstart',
      ),
      coordinatorReleased: !Reflect.has(frameWindow, coordinatorKey),
      markerRestored: !Object.hasOwn(root, '__noselect'),
      styleRestored: root.style.MozUserSelect === 'text',
    };
    window.d3.select(frameWindow).on('dragstart.drag', null);
    dragReplacementContainer.remove();

    const naturalContainer = frameDocument.createElement('div');
    naturalContainer.style.width = '720px';
    frameDocument.body.append(naturalContainer);
    const naturalRenderer = Reflect.construct(GraphConstructor, [
      naturalContainer,
      {
        initialFit: false,
      },
    ]);
    naturalRenderer.render(window.kinshipGraphHarness.navigationInput);
    const fallbackSlotDefinitions = [
      { name: 'zoom', type: 'mousemove' },
      { name: 'zoom', type: 'mouseup' },
      { name: 'drag', type: 'dragstart' },
      { name: 'drag', type: 'selectstart' },
    ];
    const fallbackApplicationCounts = fallbackSlotDefinitions.map(() => 0);
    const fallbackApplicationListeners = fallbackSlotDefinitions.map(({ name, type }, index) => {
      const value = () => {
        fallbackApplicationCounts[index] += 1;
      };
      window.d3.select(frameWindow).on(`${type}.${name}`, value, true);
      return { name, type, value };
    });
    naturalContainer.querySelector('svg.kinship-graph')?.dispatchEvent(
      new frameWindow.MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 140,
        clientY: 140,
        view: frameWindow,
      }),
    );
    frameWindow.dispatchEvent(
      new frameWindow.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        buttons: 0,
        cancelable: true,
        clientX: 140,
        clientY: 140,
        view: frameWindow,
      }),
    );
    const fallbackApplicationIdentityPreserved = fallbackApplicationListeners.every(({ name, type, value }) =>
      (frameWindow.__on ?? []).some(
        (record) => record.name === name && record.type === type && record.value === value && record.options === true,
      ),
    );
    const fallbackCountsBeforeProbe = fallbackApplicationCounts.slice();
    fallbackSlotDefinitions.forEach(({ type }) => {
      frameWindow.dispatchEvent(new frameWindow.Event(type, { bubbles: true, cancelable: true }));
    });
    const fallbackApplicationListenersDispatched = fallbackApplicationCounts.every(
      (count, index) => count === (fallbackCountsBeforeProbe[index] ?? 0) + 1,
    );
    const fallbackGlobalListenersOwnedByApplication = (frameWindow.__on ?? [])
      .filter(
        ({ name, type }) =>
          (name === 'zoom' && (type === 'mousemove' || type === 'mouseup')) ||
          (name === 'drag' && (type === 'dragstart' || type === 'selectstart')),
      )
      .every(({ name, type, value }) =>
        fallbackApplicationListeners.some(
          (listener) => listener.name === name && listener.type === type && listener.value === value,
        ),
      );
    window.d3.select(frameWindow).on('mousemove.zoom mouseup.zoom dragstart.drag selectstart.drag', null);
    const naturalMouseUp = {
      applicationIdentityPreserved: fallbackApplicationIdentityPreserved,
      applicationListenersDispatched: fallbackApplicationListenersDispatched,
      coordinatorReleased: !Reflect.has(frameWindow, coordinatorKey),
      globalListenersOwnedByApplication: fallbackGlobalListenersOwnedByApplication,
      markerRestored: !Object.hasOwn(root, '__noselect'),
      rendererListenersReleased: (frameWindow.__on ?? []).every(
        ({ name, type }) =>
          !(
            (name === 'zoom' && (type === 'mousemove' || type === 'mouseup')) ||
            (name === 'drag' && type === 'dragstart')
          ),
      ),
      styleRestored: root.style.MozUserSelect === 'text',
    };
    naturalRenderer.destroy();
    naturalContainer.remove();

    descriptorRecords
      .slice()
      .reverse()
      .forEach(({ descriptor, prototype: descriptorPrototype }) => {
        Object.defineProperty(descriptorPrototype, 'onselectstart', descriptor);
      });
    iframe.remove();
    return {
      dragReplacement,
      fallbackForced,
      naturalMouseUp,
      nestedForward,
      nestedReverse,
      replacement,
    };
  });
  assert.equal(mouseFallbackState?.fallbackForced, true);
  assert.deepEqual(mouseFallbackState?.nestedForward, {
    coordinatorReleased: true,
    firstDestroyPreservedSecond: true,
    firstDestroyWorkingState: {
      hasMarker: true,
      mozUserSelect: 'none',
    },
    globalRendererListenersReleased: true,
    markerRestored: true,
    styleRestored: true,
  });
  assert.deepEqual(mouseFallbackState?.nestedReverse, {
    coordinatorReleased: true,
    markerRestored: true,
    rendererListenersReleased: true,
    staleDestroyPreservedRestoredMarker: true,
    staleDestroyPreservedRestoredStyle: true,
    styleRestored: true,
  });
  assert.deepEqual(mouseFallbackState?.replacement, {
    applicationListenersDispatched: true,
    applicationListenersPreserved: true,
    coordinatorReleased: true,
    markerRestored: true,
    rendererDragReleased: true,
    styleRestored: true,
  });
  assert.deepEqual(mouseFallbackState?.dragReplacement, {
    applicationListenerDispatched: true,
    applicationListenerPreserved: true,
    coordinatorReleased: true,
    markerRestored: true,
    styleRestored: true,
  });
  assert.deepEqual(mouseFallbackState?.naturalMouseUp, {
    applicationIdentityPreserved: true,
    applicationListenersDispatched: true,
    coordinatorReleased: true,
    globalListenersOwnedByApplication: true,
    markerRestored: true,
    rendererListenersReleased: true,
    styleRestored: true,
  });
  const panClickOwnershipState = await page.evaluate(async () => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    const container = document.createElement('div');
    container.style.width = '720px';
    document.body.append(container);
    let activationCount = 0;
    const renderer = Reflect.construct(GraphConstructor, [
      container,
      {
        initialFit: false,
        onNodeActivate: () => {
          activationCount += 1;
        },
      },
    ]);
    renderer.render(window.kinshipGraphHarness.navigationInput);
    const svg = container.querySelector('svg.kinship-graph');
    const node = container.querySelector('g.kinship-graph__node');
    if (!svg || !node) {
      renderer.destroy();
      container.remove();
      return null;
    }

    let existingApplicationClickCount = 0;
    const existingApplicationClick = () => {
      existingApplicationClickCount += 1;
    };
    window.d3.select(window).on('click.drag', existingApplicationClick, true);
    const existingClickOwnedByApplication = () =>
      (window.__on ?? []).some(
        ({ name, type, value }) => name === 'drag' && type === 'click' && value === existingApplicationClick,
      );
    const existingOwnership = [existingClickOwnedByApplication()];
    svg.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 100,
        clientY: 100,
        view: window,
      }),
    );
    existingOwnership.push(existingClickOwnedByApplication());
    window.dispatchEvent(
      new MouseEvent('mousemove', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 180,
        clientY: 100,
        view: window,
      }),
    );
    existingOwnership.push(existingClickOwnedByApplication());
    window.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        buttons: 0,
        cancelable: true,
        clientX: 180,
        clientY: 100,
        view: window,
      }),
    );
    existingOwnership.push(existingClickOwnedByApplication());
    await new Promise((resolve) => setTimeout(resolve, 10));
    existingOwnership.push(existingClickOwnedByApplication());
    window.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    const existingApplicationListenerDispatched = existingApplicationClickCount === 1;
    window.d3.select(window).on('click.drag', null);

    svg.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 120,
        clientY: 120,
        view: window,
      }),
    );
    window.dispatchEvent(
      new MouseEvent('mousemove', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 200,
        clientY: 120,
        view: window,
      }),
    );
    window.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        buttons: 0,
        cancelable: true,
        clientX: 200,
        clientY: 120,
        view: window,
      }),
    );
    const suppressedPanClick = !node.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        button: 0,
        cancelable: true,
        view: window,
      }),
    );
    const activationSuppressed = activationCount === 0;
    await new Promise((resolve) => setTimeout(resolve, 10));
    const laterClickAllowed = node.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        button: 0,
        cancelable: true,
        view: window,
      }),
    );
    const laterActivationDispatched = activationCount === 1;

    svg.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 140,
        clientY: 140,
        view: window,
      }),
    );
    window.dispatchEvent(
      new MouseEvent('mousemove', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 220,
        clientY: 140,
        view: window,
      }),
    );
    window.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        buttons: 0,
        cancelable: true,
        clientX: 220,
        clientY: 140,
        view: window,
      }),
    );
    let replacementApplicationClickCount = 0;
    const replacementApplicationClick = () => {
      replacementApplicationClickCount += 1;
    };
    window.d3.select(window).on('click.drag', replacementApplicationClick, true);
    const replacementPreservedImmediately = (window.__on ?? []).some(
      ({ name, type, value }) => name === 'drag' && type === 'click' && value === replacementApplicationClick,
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    const replacementPreservedAfterDelay = (window.__on ?? []).some(
      ({ name, type, value }) => name === 'drag' && type === 'click' && value === replacementApplicationClick,
    );
    window.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    const replacementApplicationListenerDispatched = replacementApplicationClickCount === 1;
    window.d3.select(window).on('click.drag', null);

    svg.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 160,
        clientY: 160,
        view: window,
      }),
    );
    window.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        buttons: 0,
        cancelable: true,
        clientX: 160,
        clientY: 160,
        view: window,
      }),
    );
    const stationaryClickAllowed = node.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        button: 0,
        cancelable: true,
        view: window,
      }),
    );
    const stationaryActivationDispatched = activationCount === 2;

    renderer.destroy();
    const rendererClickListenerReleased = !svg.isConnected;
    container.remove();
    return {
      activationSuppressed,
      existingApplicationListenerDispatched,
      existingOwnership,
      laterActivationDispatched,
      laterClickAllowed,
      rendererClickListenerReleased,
      replacementApplicationListenerDispatched,
      replacementPreservedAfterDelay,
      replacementPreservedImmediately,
      stationaryActivationDispatched,
      stationaryClickAllowed,
      suppressedPanClick,
    };
  });
  assert.deepEqual(panClickOwnershipState, {
    activationSuppressed: true,
    existingApplicationListenerDispatched: true,
    existingOwnership: [true, true, true, true, true],
    laterActivationDispatched: true,
    laterClickAllowed: true,
    rendererClickListenerReleased: true,
    replacementApplicationListenerDispatched: true,
    replacementPreservedAfterDelay: true,
    replacementPreservedImmediately: true,
    stationaryActivationDispatched: true,
    stationaryClickAllowed: true,
    suppressedPanClick: true,
  });
  const mouseSlotOwnershipState = await page.evaluate(() => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    const slotDefinitions = [
      { name: 'zoom', type: 'mousemove' },
      { name: 'zoom', type: 'mouseup' },
      { name: 'drag', type: 'dragstart' },
      { name: 'drag', type: 'selectstart' },
    ];

    const naturalContainer = document.createElement('div');
    naturalContainer.style.width = '720px';
    document.body.append(naturalContainer);
    const naturalRenderer = Reflect.construct(GraphConstructor, [naturalContainer, { initialFit: false }]);
    naturalRenderer.render(window.kinshipGraphHarness.navigationInput);
    const naturalCounts = slotDefinitions.map(() => 0);
    const naturalListeners = slotDefinitions.map(({ name, type }, index) => {
      const value = () => {
        naturalCounts[index] += 1;
      };
      window.d3.select(window).on(`${type}.${name}`, value, true);
      return { name, type, value };
    });
    const naturalSvg = naturalContainer.querySelector('svg.kinship-graph');
    naturalSvg?.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 100,
        clientY: 100,
        view: window,
      }),
    );
    window.dispatchEvent(
      new MouseEvent('mousemove', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 180,
        clientY: 100,
        view: window,
      }),
    );
    window.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        buttons: 0,
        cancelable: true,
        clientX: 180,
        clientY: 100,
        view: window,
      }),
    );
    const naturalIdentityPreserved = naturalListeners.every(({ name, type, value }) =>
      (window.__on ?? []).some(
        (record) => record.name === name && record.type === type && record.value === value && record.options === true,
      ),
    );
    const naturalCountsBeforeProbe = naturalCounts.slice();
    slotDefinitions.forEach(({ type }) => {
      window.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
    });
    const naturalListenersDispatched = naturalCounts.every(
      (count, index) => count === (naturalCountsBeforeProbe[index] ?? 0) + 1,
    );
    window.d3.select(window).on('mousemove.zoom mouseup.zoom dragstart.drag selectstart.drag', null);
    naturalRenderer.destroy();
    naturalContainer.remove();

    const naturalReplacementContainer = document.createElement('div');
    naturalReplacementContainer.style.width = '720px';
    document.body.append(naturalReplacementContainer);
    const naturalReplacementRenderer = Reflect.construct(GraphConstructor, [
      naturalReplacementContainer,
      { initialFit: false },
    ]);
    naturalReplacementRenderer.render(window.kinshipGraphHarness.navigationInput);
    const naturalOriginalListeners = slotDefinitions.map(({ name, type }) => {
      const value = () => undefined;
      window.d3.select(window).on(`${type}.${name}`, value, true);
      return { name, options: true, type, value };
    });
    naturalReplacementContainer.querySelector('svg.kinship-graph')?.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 110,
        clientY: 110,
        view: window,
      }),
    );
    const naturalReplacementListeners = slotDefinitions
      .filter(({ type }) => type !== 'mouseup' && type !== 'selectstart')
      .map(({ name, type }) => {
        const value = () => undefined;
        window.d3.select(window).on(`${type}.${name}`, value, false);
        return { name, options: false, type, value };
      });
    window.d3.select(window).on('selectstart.drag', null);
    window.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        buttons: 0,
        cancelable: true,
        clientX: 110,
        clientY: 110,
        view: window,
      }),
    );
    const naturalExpectedListeners = naturalOriginalListeners
      .filter(({ type }) => type !== 'selectstart')
      .map((original) => {
        const replacement = naturalReplacementListeners.find(
          ({ name, type }) => name === original.name && type === original.type,
        );
        return replacement ?? original;
      });
    const naturalActiveReplacementsPreserved = naturalExpectedListeners.every(({ name, options, type, value }) =>
      (window.__on ?? []).some(
        (record) =>
          record.name === name && record.options === options && record.type === type && record.value === value,
      ),
    );
    const naturalActiveRemovalPreserved = (window.__on ?? []).every(
      ({ name, type }) => !(name === 'drag' && type === 'selectstart'),
    );
    window.d3.select(window).on('mousemove.zoom mouseup.zoom dragstart.drag selectstart.drag', null);
    naturalReplacementRenderer.destroy();
    naturalReplacementContainer.remove();

    const destroyContainer = document.createElement('div');
    destroyContainer.style.width = '720px';
    document.body.append(destroyContainer);
    const destroyRenderer = Reflect.construct(GraphConstructor, [destroyContainer, { initialFit: false }]);
    destroyRenderer.render(window.kinshipGraphHarness.navigationInput);
    const destroyCounts = slotDefinitions.map(() => 0);
    const destroyListeners = slotDefinitions.map(({ name, type }, index) => {
      const value = () => {
        destroyCounts[index] += 1;
      };
      window.d3.select(window).on(`${type}.${name}`, value, true);
      return { name, type, value };
    });
    destroyContainer.querySelector('svg.kinship-graph')?.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 120,
        clientY: 120,
        view: window,
      }),
    );
    destroyRenderer.destroy();
    const destroyIdentityPreserved = destroyListeners.every(({ name, type, value }) =>
      (window.__on ?? []).some(
        (record) => record.name === name && record.type === type && record.value === value && record.options === true,
      ),
    );
    const destroyCountsBeforeProbe = destroyCounts.slice();
    slotDefinitions.forEach(({ type }) => {
      window.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
    });
    const destroyListenersDispatched = destroyCounts.every(
      (count, index) => count === (destroyCountsBeforeProbe[index] ?? 0) + 1,
    );
    window.d3.select(window).on('mousemove.zoom mouseup.zoom dragstart.drag selectstart.drag', null);
    destroyContainer.remove();

    const replacementContainer = document.createElement('div');
    replacementContainer.style.width = '720px';
    document.body.append(replacementContainer);
    const replacementRenderer = Reflect.construct(GraphConstructor, [replacementContainer, { initialFit: false }]);
    replacementRenderer.render(window.kinshipGraphHarness.navigationInput);
    slotDefinitions.forEach(({ name, type }) => {
      window.d3.select(window).on(`${type}.${name}`, () => undefined, true);
    });
    replacementContainer.querySelector('svg.kinship-graph')?.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 140,
        clientY: 140,
        view: window,
      }),
    );
    const replacementListeners = slotDefinitions
      .filter(({ type }) => type !== 'selectstart')
      .map(({ name, type }) => {
        const value = () => undefined;
        window.d3.select(window).on(`${type}.${name}`, value, false);
        return { name, type, value };
      });
    window.d3.select(window).on('selectstart.drag', null);
    replacementRenderer.destroy();
    const activeReplacementsPreserved = replacementListeners.every(({ name, type, value }) =>
      (window.__on ?? []).some(
        (record) => record.name === name && record.type === type && record.value === value && record.options === false,
      ),
    );
    const activeRemovalPreserved = (window.__on ?? []).every(
      ({ name, type }) => !(name === 'drag' && type === 'selectstart'),
    );
    window.d3.select(window).on('mousemove.zoom mouseup.zoom dragstart.drag selectstart.drag', null);
    replacementContainer.remove();

    const forwardFirstContainer = document.createElement('div');
    const forwardSecondContainer = document.createElement('div');
    forwardFirstContainer.style.width = '720px';
    forwardSecondContainer.style.width = '720px';
    document.body.append(forwardFirstContainer, forwardSecondContainer);
    const forwardFirstRenderer = Reflect.construct(GraphConstructor, [forwardFirstContainer, { initialFit: false }]);
    const forwardSecondRenderer = Reflect.construct(GraphConstructor, [forwardSecondContainer, { initialFit: false }]);
    forwardFirstRenderer.render(window.kinshipGraphHarness.navigationInput);
    forwardSecondRenderer.render(window.kinshipGraphHarness.navigationInput);
    const forwardApplicationListeners = slotDefinitions.map(({ name, type }) => {
      const value = () => undefined;
      window.d3.select(window).on(`${type}.${name}`, value, true);
      return { name, type, value };
    });
    forwardFirstContainer.querySelector('svg.kinship-graph')?.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 160,
        clientY: 160,
        view: window,
      }),
    );
    forwardSecondContainer.querySelector('svg.kinship-graph')?.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 180,
        clientY: 160,
        view: window,
      }),
    );
    const forwardOwnerListeners = (window.__on ?? [])
      .filter(
        ({ name, type }) =>
          (name === 'zoom' && (type === 'mousemove' || type === 'mouseup')) ||
          (name === 'drag' && (type === 'dragstart' || type === 'selectstart')),
      )
      .map(({ listener, name, type }) => ({ listener, name, type }));
    forwardFirstRenderer.destroy();
    const forwardOwnerPreserved = forwardOwnerListeners.every((snapshot) =>
      (window.__on ?? []).some(
        ({ listener, name, type }) =>
          listener === snapshot.listener && name === snapshot.name && type === snapshot.type,
      ),
    );
    forwardSecondRenderer.destroy();
    const forwardApplicationRestored = forwardApplicationListeners.every(({ name, type, value }) =>
      (window.__on ?? []).some(
        (record) => record.name === name && record.type === type && record.value === value && record.options === true,
      ),
    );
    window.d3.select(window).on('mousemove.zoom mouseup.zoom dragstart.drag selectstart.drag', null);
    forwardFirstContainer.remove();
    forwardSecondContainer.remove();

    const reverseFirstContainer = document.createElement('div');
    const reverseSecondContainer = document.createElement('div');
    reverseFirstContainer.style.width = '720px';
    reverseSecondContainer.style.width = '720px';
    document.body.append(reverseFirstContainer, reverseSecondContainer);
    const reverseFirstRenderer = Reflect.construct(GraphConstructor, [reverseFirstContainer, { initialFit: false }]);
    const reverseSecondRenderer = Reflect.construct(GraphConstructor, [reverseSecondContainer, { initialFit: false }]);
    reverseFirstRenderer.render(window.kinshipGraphHarness.navigationInput);
    reverseSecondRenderer.render(window.kinshipGraphHarness.navigationInput);
    const reverseApplicationListeners = slotDefinitions.map(({ name, type }) => {
      const value = () => undefined;
      window.d3.select(window).on(`${type}.${name}`, value, true);
      return { name, type, value };
    });
    reverseFirstContainer.querySelector('svg.kinship-graph')?.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 200,
        clientY: 180,
        view: window,
      }),
    );
    reverseSecondContainer.querySelector('svg.kinship-graph')?.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 220,
        clientY: 180,
        view: window,
      }),
    );
    reverseSecondRenderer.destroy();
    const reverseApplicationRestoredAfterOwner = reverseApplicationListeners.every(({ name, type, value }) =>
      (window.__on ?? []).some(
        (record) => record.name === name && record.type === type && record.value === value && record.options === true,
      ),
    );
    reverseFirstRenderer.destroy();
    const reverseApplicationPreservedAfterStale = reverseApplicationListeners.every(({ name, type, value }) =>
      (window.__on ?? []).some(
        (record) => record.name === name && record.type === type && record.value === value && record.options === true,
      ),
    );
    window.d3.select(window).on('mousemove.zoom mouseup.zoom dragstart.drag selectstart.drag', null);
    reverseFirstContainer.remove();
    reverseSecondContainer.remove();

    const onceContainer = document.createElement('div');
    onceContainer.style.width = '720px';
    document.body.append(onceContainer);
    const onceRenderer = Reflect.construct(GraphConstructor, [onceContainer, { initialFit: false }]);
    onceRenderer.render(window.kinshipGraphHarness.navigationInput);
    const onceSvg = onceContainer.querySelector('svg.kinship-graph');
    const onceOptions = { capture: true, once: true };
    let consumedOnceCount = 0;
    const consumedOnce = () => {
      consumedOnceCount += 1;
    };
    window.d3.select(window).on('mouseup.zoom', consumedOnce, onceOptions);
    window.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        buttons: 0,
        cancelable: true,
        clientX: 240,
        clientY: 180,
        view: window,
      }),
    );
    const consumedOncePhantomBeforeGesture = (window.__on ?? []).some(
      (record) => record.name === 'zoom' && record.type === 'mouseup' && record.value === consumedOnce,
    );
    onceSvg?.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 240,
        clientY: 180,
        view: window,
      }),
    );
    const realWindowOwnerSlotsDuringGesture = (window.__on ?? []).filter(
      ({ name, type }) =>
        (name === 'zoom' && (type === 'mousemove' || type === 'mouseup')) ||
        (name === 'drag' && (type === 'dragstart' || type === 'selectstart')),
    );
    window.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        buttons: 0,
        cancelable: true,
        clientX: 240,
        clientY: 180,
        view: window,
      }),
    );
    window.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        buttons: 0,
        cancelable: true,
        clientX: 240,
        clientY: 180,
        view: window,
      }),
    );
    const consumedOnceNotResurrected = consumedOnceCount === 1;
    const realWindowNamespaceIsolated =
      realWindowOwnerSlotsDuringGesture.length === 1 && realWindowOwnerSlotsDuringGesture[0]?.value === consumedOnce;
    window.d3.select(window).on('mouseup.zoom', null);

    let pendingOnceCount = 0;
    window.d3.select(window).on(
      'mouseup.zoom',
      () => {
        pendingOnceCount += 1;
      },
      onceOptions,
    );
    onceSvg?.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 250,
        clientY: 190,
        view: window,
      }),
    );
    window.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        buttons: 0,
        cancelable: true,
        clientX: 250,
        clientY: 190,
        view: window,
      }),
    );
    window.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        buttons: 0,
        cancelable: true,
        clientX: 250,
        clientY: 190,
        view: window,
      }),
    );
    const pendingOnceRunsExactlyOnce = pendingOnceCount === 1;
    window.d3.select(window).on('mouseup.zoom', null);

    let oldOnceCount = 0;
    let newOnceCount = 0;
    const newOnce = () => {
      newOnceCount += 1;
    };
    const oldOnce = () => {
      oldOnceCount += 1;
      window.d3.select(window).on('mouseup.zoom', newOnce, onceOptions);
    };
    window.d3.select(window).on('mouseup.zoom', oldOnce, onceOptions);
    onceSvg?.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 260,
        clientY: 200,
        view: window,
      }),
    );
    window.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        buttons: 0,
        cancelable: true,
        clientX: 260,
        clientY: 200,
        view: window,
      }),
    );
    const selfRegisteredOncePreserved = (window.__on ?? []).some(
      (record) =>
        record.name === 'zoom' &&
        record.type === 'mouseup' &&
        record.value === newOnce &&
        record.options === onceOptions,
    );
    window.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        buttons: 0,
        cancelable: true,
        clientX: 260,
        clientY: 200,
        view: window,
      }),
    );
    window.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        buttons: 0,
        cancelable: true,
        clientX: 260,
        clientY: 200,
        view: window,
      }),
    );
    const selfRegisteredOnceRunsExactlyOnce = oldOnceCount === 1 && newOnceCount === 1;
    window.d3.select(window).on('mouseup.zoom', null);
    onceRenderer.destroy();
    onceContainer.remove();

    return {
      activeRemovalPreserved,
      activeReplacementsPreserved,
      consumedOnceNotResurrected,
      consumedOncePhantomBeforeGesture,
      destroyIdentityPreserved,
      destroyListenersDispatched,
      forwardApplicationRestored,
      forwardOwnerPreserved,
      naturalActiveRemovalPreserved,
      naturalActiveReplacementsPreserved,
      naturalIdentityPreserved,
      naturalListenersDispatched,
      pendingOnceRunsExactlyOnce,
      realWindowNamespaceIsolated,
      reverseApplicationPreservedAfterStale,
      reverseApplicationRestoredAfterOwner,
      selfRegisteredOncePreserved,
      selfRegisteredOnceRunsExactlyOnce,
    };
  });
  assert.deepEqual(mouseSlotOwnershipState, {
    activeRemovalPreserved: true,
    activeReplacementsPreserved: true,
    consumedOnceNotResurrected: true,
    consumedOncePhantomBeforeGesture: true,
    destroyIdentityPreserved: true,
    destroyListenersDispatched: true,
    forwardApplicationRestored: true,
    forwardOwnerPreserved: true,
    naturalActiveRemovalPreserved: true,
    naturalActiveReplacementsPreserved: true,
    naturalIdentityPreserved: true,
    naturalListenersDispatched: true,
    pendingOnceRunsExactlyOnce: true,
    realWindowNamespaceIsolated: true,
    reverseApplicationPreservedAfterStale: true,
    reverseApplicationRestoredAfterOwner: true,
    selfRegisteredOncePreserved: true,
    selfRegisteredOnceRunsExactlyOnce: true,
  });
  const focusTransferState = await page.evaluate(() => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    const container = document.createElement('div');
    container.style.width = '720px';
    document.body.append(container);
    const renderer = Reflect.construct(GraphConstructor, [container, { initialFit: false }]);
    renderer.render(window.kinshipGraphHarness.fullInput);
    const removedNode = container.querySelector('[data-individual-id="child-b"]');
    removedNode?.focus();
    const focusedBeforeRender = document.activeElement === removedNode;
    renderer.render(window.kinshipGraphHarness.navigationInput);
    const activeElement = document.activeElement;
    const rovingNode = container.querySelector('g.kinship-graph__node[tabindex="0"]');
    const state = {
      activeElementConnected: activeElement?.isConnected === true,
      activeMatchesRoving: activeElement === rovingNode,
      focusTransferred: focusedBeforeRender && activeElement !== removedNode,
      removedNodeDisconnected: removedNode?.isConnected === false,
      rovingCount: container.querySelectorAll('g.kinship-graph__node[tabindex="0"]').length,
    };
    renderer.destroy();
    container.remove();
    return state;
  });
  assert.deepEqual(focusTransferState, {
    activeElementConnected: true,
    activeMatchesRoving: true,
    focusTransferred: true,
    removedNodeDisconnected: true,
    rovingCount: 1,
  });
  await page.evaluate(() => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    const container = document.createElement('div');
    container.id = 'kinship-graph-actual-pan';
    container.style.width = '720px';
    document.body.append(container);
    const state = {
      activationCount: 0,
      applicationClickCount: 0,
      container,
      renderer: null,
    };
    const renderer = Reflect.construct(GraphConstructor, [
      container,
      {
        initialFit: false,
        onNodeActivate: () => {
          state.activationCount += 1;
        },
      },
    ]);
    state.renderer = renderer;
    renderer.render(window.kinshipGraphHarness.navigationInput);
    const applicationClick = () => {
      state.applicationClickCount += 1;
    };
    window.d3.select(window).on('click.drag', applicationClick, true);
    window.kinshipGraphActualPan = {
      applicationClick,
      state,
    };
  });
  const actualPanNode = page.locator('#kinship-graph-actual-pan g.kinship-graph__node').first();
  await actualPanNode.scrollIntoViewIfNeeded();
  const actualPanBounds = await actualPanNode.boundingBox();
  assert.ok(actualPanBounds);
  const actualPanStartX = actualPanBounds.x + actualPanBounds.width / 2;
  const actualPanStartY = actualPanBounds.y + actualPanBounds.height / 2;
  await page.mouse.move(actualPanStartX, actualPanStartY);
  await page.mouse.down();
  await page.mouse.move(actualPanStartX + 20, actualPanStartY, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(10);
  const actualPanState = await page.evaluate(() => {
    const record = window.kinshipGraphActualPan;
    const applicationListenerPreserved = (window.__on ?? []).some(
      ({ name, type, value }) => name === 'drag' && type === 'click' && value === record.applicationClick,
    );
    const applicationClickCountBeforeProbe = record.state.applicationClickCount;
    window.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    const applicationProbeDispatched = record.state.applicationClickCount === applicationClickCountBeforeProbe + 1;
    const activationSuppressed = record.state.activationCount === 0;
    window.d3.select(window).on('click.drag', null);
    record.state.renderer.destroy();
    record.state.container.remove();
    Reflect.deleteProperty(window, 'kinshipGraphActualPan');
    return {
      activationSuppressed,
      applicationListenerPreserved,
      applicationProbeDispatched,
    };
  });
  assert.deepEqual(actualPanState, {
    activationSuppressed: true,
    applicationListenerPreserved: true,
    applicationProbeDispatched: true,
  });

  await page.evaluate(() => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    const container = document.createElement('div');
    container.style.width = '720px';
    document.body.append(container);
    let renderer = Reflect.construct(GraphConstructor, [container, { initialFit: false }]);
    renderer.render(window.kinshipGraphHarness.navigationInput);
    const svg = container.querySelector('svg.kinship-graph');
    let applicationClickCount = 0;
    const applicationClick = () => {
      applicationClickCount += 1;
    };
    window.d3.select(window).on('click.drag', applicationClick, true);
    svg?.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 100,
        clientY: 100,
        view: window,
      }),
    );
    window.dispatchEvent(
      new MouseEvent('mousemove', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: 180,
        clientY: 100,
        view: window,
      }),
    );
    window.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        buttons: 0,
        cancelable: true,
        clientX: 180,
        clientY: 100,
        view: window,
      }),
    );
    const reference = new WeakRef(renderer);
    renderer.destroy();
    renderer = null;
    container.remove();
    window.kinshipGraphPanDestroyGc = {
      applicationClick,
      applicationClickCount: () => applicationClickCount,
      reference,
    };
  });
  await page.waitForTimeout(10);
  const panDestroyCdpSession = await page.context().newCDPSession(page);
  await panDestroyCdpSession.send('HeapProfiler.collectGarbage');
  await page.evaluate(
    () =>
      Array.from({ length: 10_000 }, (_value, index) => ({
        index,
        value: String(index),
      })).length,
  );
  await panDestroyCdpSession.send('HeapProfiler.collectGarbage');
  const panDestroyState = await page.evaluate(() => {
    const record = window.kinshipGraphPanDestroyGc;
    const applicationListenerPreserved = (window.__on ?? []).some(
      ({ name, type, value }) => name === 'drag' && type === 'click' && value === record.applicationClick,
    );
    const applicationClickCountBeforeProbe = record.applicationClickCount();
    window.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    const applicationProbeDispatched = record.applicationClickCount() === applicationClickCountBeforeProbe + 1;
    const rendererCollected = record.reference.deref() === undefined;
    window.d3.select(window).on('click.drag', null);
    Reflect.deleteProperty(window, 'kinshipGraphPanDestroyGc');
    return {
      applicationListenerPreserved,
      applicationProbeDispatched,
      rendererCollected,
    };
  });
  await panDestroyCdpSession.detach();
  assert.deepEqual(panDestroyState, {
    applicationListenerPreserved: true,
    applicationProbeDispatched: true,
    rendererCollected: true,
  });
  const zoomCleanupCdpSession = await page.context().newCDPSession(page);
  await zoomCleanupCdpSession.send('HeapProfiler.collectGarbage');
  await page.evaluate(
    () =>
      Array.from({ length: 10_000 }, (_value, index) => ({
        index,
        value: String(index),
      })).length,
  );
  await zoomCleanupCdpSession.send('HeapProfiler.collectGarbage');
  const zoomCleanupGcState = await page.evaluate(() => ({
    collected: Object.fromEntries(
      Object.entries(window.kinshipGraphZoomCleanup.references).map(([name, reference]) => [
        name,
        reference.deref() === undefined,
      ]),
    ),
    internalsReleased: Object.fromEntries(
      Object.entries(window.kinshipGraphZoomCleanup.svgs).map(([name, svg]) => [
        name,
        svg !== null &&
          !Object.hasOwn(svg, '__transition') &&
          !Object.hasOwn(svg, '__zooming') &&
          !Object.hasOwn(svg, '__zoom'),
      ]),
    ),
  }));
  await zoomCleanupCdpSession.detach();
  await page.evaluate(() => Reflect.deleteProperty(window, 'kinshipGraphZoomCleanup'));
  assert.deepEqual(zoomCleanupGcState, {
    collected: {
      firstMouse: true,
      mouse: true,
      secondMouse: true,
      throwingTransition: true,
      transition: true,
      wheel: true,
    },
    internalsReleased: {
      firstMouse: true,
      mouse: true,
      secondMouse: true,
      throwingTransition: true,
      transition: true,
      wheel: true,
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 400));

  const touchPage = await browser.newPage({
    hasTouch: true,
    viewport: {
      height: 900,
      width: 1_100,
    },
  });
  const touchPageErrors = [];
  touchPage.on('pageerror', (error) => touchPageErrors.push(error.message));
  await touchPage.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });
  await touchPage.waitForFunction(() => document.documentElement.dataset.browserSmokeReady === 'true');
  const touchCleanupState = await touchPage.evaluate(() => {
    const GraphConstructor = window.kinshipGraphHarness.primary.constructor;
    const firstContainer = document.createElement('div');
    const secondContainer = document.createElement('div');
    firstContainer.style.width = '720px';
    secondContainer.style.width = '720px';
    document.body.append(firstContainer, secondContainer);
    let firstRenderer = Reflect.construct(GraphConstructor, [firstContainer, { initialFit: false }]);
    let secondRenderer = Reflect.construct(GraphConstructor, [secondContainer, { initialFit: false }]);
    firstRenderer.render(window.kinshipGraphHarness.fullInput);
    secondRenderer.render(window.kinshipGraphHarness.fullInput);
    const firstSvg = firstContainer.querySelector('svg.kinship-graph');
    const secondSvg = secondContainer.querySelector('svg.kinship-graph');
    const firstZoomState = firstContainer.querySelector('g.kinship-graph__zoom-state');
    const secondZoomState = secondContainer.querySelector('g.kinship-graph__zoom-state');
    const secondViewport = secondContainer.querySelector('g.kinship-graph__viewport');
    const firstTouch = new Touch({
      clientX: 120,
      clientY: 120,
      force: 1,
      identifier: 1,
      pageX: 120,
      pageY: 120,
      radiusX: 1,
      radiusY: 1,
      rotationAngle: 0,
      screenX: 120,
      screenY: 120,
      target: firstSvg,
    });
    const secondTouch = new Touch({
      clientX: 160,
      clientY: 120,
      force: 1,
      identifier: 2,
      pageX: 160,
      pageY: 120,
      radiusX: 1,
      radiusY: 1,
      rotationAngle: 0,
      screenX: 160,
      screenY: 120,
      target: secondSvg,
    });
    firstSvg?.dispatchEvent(
      new TouchEvent('touchstart', {
        bubbles: true,
        cancelable: true,
        changedTouches: [firstTouch],
        targetTouches: [firstTouch],
        touches: [firstTouch],
        view: window,
      }),
    );
    secondSvg?.dispatchEvent(
      new TouchEvent('touchstart', {
        bubbles: true,
        cancelable: true,
        changedTouches: [secondTouch],
        targetTouches: [secondTouch],
        touches: [secondTouch],
        view: window,
      }),
    );
    const firstRendererReference = new WeakRef(firstRenderer);
    const secondRendererReference = new WeakRef(secondRenderer);
    firstRenderer.destroy();
    firstRenderer = null;
    const secondTransformBeforeMove = secondViewport?.getAttribute('transform');
    const movedSecondTouch = new Touch({
      clientX: 240,
      clientY: 180,
      force: 1,
      identifier: 2,
      pageX: 240,
      pageY: 180,
      radiusX: 1,
      radiusY: 1,
      rotationAngle: 0,
      screenX: 240,
      screenY: 180,
      target: secondSvg,
    });
    secondSvg?.dispatchEvent(
      new TouchEvent('touchmove', {
        bubbles: true,
        cancelable: true,
        changedTouches: [movedSecondTouch],
        targetTouches: [movedSecondTouch],
        touches: [movedSecondTouch],
        view: window,
      }),
    );
    const secondTransformAfterMove = secondViewport?.getAttribute('transform');
    secondSvg?.dispatchEvent(
      new TouchEvent('touchend', {
        bubbles: true,
        cancelable: true,
        changedTouches: [movedSecondTouch],
        targetTouches: [],
        touches: [],
        view: window,
      }),
    );
    const secondEnded = secondZoomState ? !Object.hasOwn(secondZoomState, '__zooming') : false;
    secondRenderer.destroy();
    secondRenderer = null;
    const state = {
      firstInternalsReleased:
        firstZoomState !== null &&
        !Object.hasOwn(firstZoomState, '__transition') &&
        !Object.hasOwn(firstZoomState, '__zooming') &&
        !Object.hasOwn(firstZoomState, '__zoom'),
      secondEnded,
      secondGestureMoved: secondTransformAfterMove !== secondTransformBeforeMove,
      secondInternalsReleased:
        secondZoomState !== null &&
        !Object.hasOwn(secondZoomState, '__transition') &&
        !Object.hasOwn(secondZoomState, '__zooming') &&
        !Object.hasOwn(secondZoomState, '__zoom'),
    };
    firstContainer.remove();
    secondContainer.remove();
    window.kinshipGraphTouchCleanup = {
      references: {
        first: firstRendererReference,
        second: secondRendererReference,
      },
      svgs: {
        first: firstZoomState,
        second: secondZoomState,
      },
    };
    return state;
  });
  assert.deepEqual(touchCleanupState, {
    firstInternalsReleased: true,
    secondEnded: true,
    secondGestureMoved: true,
    secondInternalsReleased: true,
  });
  const touchCleanupCdpSession = await touchPage.context().newCDPSession(touchPage);
  await touchCleanupCdpSession.send('HeapProfiler.collectGarbage');
  await touchPage.evaluate(
    () =>
      Array.from({ length: 10_000 }, (_value, index) => ({
        index,
        value: String(index),
      })).length,
  );
  await touchCleanupCdpSession.send('HeapProfiler.collectGarbage');
  const touchCleanupGcState = await touchPage.evaluate(() => ({
    firstCollected: window.kinshipGraphTouchCleanup.references.first.deref() === undefined,
    firstInternalsReleased:
      !Object.hasOwn(window.kinshipGraphTouchCleanup.svgs.first, '__transition') &&
      !Object.hasOwn(window.kinshipGraphTouchCleanup.svgs.first, '__zooming') &&
      !Object.hasOwn(window.kinshipGraphTouchCleanup.svgs.first, '__zoom'),
    secondCollected: window.kinshipGraphTouchCleanup.references.second.deref() === undefined,
    secondInternalsReleased:
      !Object.hasOwn(window.kinshipGraphTouchCleanup.svgs.second, '__transition') &&
      !Object.hasOwn(window.kinshipGraphTouchCleanup.svgs.second, '__zooming') &&
      !Object.hasOwn(window.kinshipGraphTouchCleanup.svgs.second, '__zoom'),
  }));
  await touchCleanupCdpSession.detach();
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.deepEqual(touchCleanupGcState, {
    firstCollected: true,
    firstInternalsReleased: true,
    secondCollected: true,
    secondInternalsReleased: true,
  });
  assert.deepEqual(touchPageErrors, []);
  await touchPage.close();

  await page.evaluate(() => window.kinshipGraphHarness.secondary.zoomBy(2));
  assert.equal(
    await secondary.locator('g.kinship-graph__viewport').getAttribute('transform'),
    publicState.secondaryTransform,
  );

  const viewport = primary.locator('g.kinship-graph__viewport');
  const transformBeforeZoom = await viewport.getAttribute('transform');
  await page.evaluate(() => window.kinshipGraphHarness.primary.zoomBy(1.25));
  await page.waitForFunction(
    (previousTransform) =>
      document.querySelector('#primary g.kinship-graph__viewport')?.getAttribute('transform') !== previousTransform,
    transformBeforeZoom,
  );
  assert.notEqual(await viewport.getAttribute('transform'), transformBeforeZoom);
  await page.evaluate(() => window.kinshipGraphHarness.primary.fit());
  assert.equal(await viewport.getAttribute('transform'), transformBeforeZoom);

  const navigationViewport = navigation.locator('g.kinship-graph__viewport');
  const navigationTransformBeforeResize = await navigationViewport.getAttribute('transform');
  await page.evaluate(() => {
    const container = document.querySelector('#navigation');
    if (container) container.style.width = '480px';
  });
  await page.waitForFunction(
    (previousTransform) =>
      document.querySelector('#navigation g.kinship-graph__viewport')?.getAttribute('transform') !== previousTransform,
    navigationTransformBeforeResize,
  );
  assert.equal((await navigationSvg.getAttribute('viewBox'))?.split(' ')[2], '480');
  const navigationTransformAfterFirstResize = await navigationViewport.getAttribute('transform');
  await page.evaluate(() => {
    const container = document.querySelector('#navigation');
    if (container) container.style.width = '660px';
  });
  await page.waitForFunction(
    (previousTransform) =>
      document.querySelector('#navigation g.kinship-graph__viewport')?.getAttribute('transform') !== previousTransform,
    navigationTransformAfterFirstResize,
  );
  assert.equal((await navigationSvg.getAttribute('viewBox'))?.split(' ')[2], '660');

  await page.evaluate(() => {
    const container = document.querySelector('#primary');
    if (container) container.style.width = '480px';
  });
  await page.waitForFunction(
    () => document.querySelector('#primary svg.kinship-graph')?.getAttribute('viewBox')?.split(' ')[2] === '480',
  );
  assert.equal((await primarySvg.getAttribute('viewBox'))?.split(' ')[2], '480');

  await page.evaluate(() => window.kinshipGraphHarness.primary.render(window.kinshipGraphHarness.reducedInput));
  assert.equal(await primary.locator('g.kinship-graph__node').count(), 2);
  assert.equal(await primary.locator('g.kinship-graph__family').count(), 1);
  assert.equal(await primary.locator('path.kinship-graph__edge').count(), 2);
  assert.equal(await secondary.locator('g.kinship-graph__node').count(), 1);

  const destroyResult = await page.evaluate(() => {
    const retainedNode = document.querySelector('#primary [data-individual-id="father"]');
    const activationCountBeforeDestroy = window.kinshipGraphHarness.callbackEvents.activations.length;
    window.kinshipGraphHarness.primary.destroy();
    window.kinshipGraphHarness.primary.destroy();
    retainedNode?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    const errorCodes = ['render', 'fit', 'zoomBy'].map((operation) => {
      try {
        if (operation === 'render') {
          window.kinshipGraphHarness.primary.render(window.kinshipGraphHarness.fullInput);
        } else if (operation === 'fit') {
          window.kinshipGraphHarness.primary.fit();
        } else {
          window.kinshipGraphHarness.primary.zoomBy(2);
        }
        return null;
      } catch (error) {
        return typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
      }
    });
    try {
      window.kinshipGraphHarness.primary.render(window.kinshipGraphHarness.fullInput);
      return {
        activationCountAfterDestroy: window.kinshipGraphHarness.callbackEvents.activations.length,
        activationCountBeforeDestroy,
        errorCode: null,
        errorCodes,
        retainedDatumReleased:
          retainedNode === null ||
          !('__data__' in retainedNode) ||
          retainedNode.__data__ === null ||
          retainedNode.__data__ === undefined,
      };
    } catch (error) {
      return {
        activationCountAfterDestroy: window.kinshipGraphHarness.callbackEvents.activations.length,
        activationCountBeforeDestroy,
        errorCode: typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown',
        errorCodes,
        retainedDatumReleased:
          retainedNode === null ||
          !('__data__' in retainedNode) ||
          retainedNode.__data__ === null ||
          retainedNode.__data__ === undefined,
      };
    }
  });

  assert.equal(destroyResult.errorCode, 'DESTROYED');
  assert.deepEqual(destroyResult.errorCodes, ['DESTROYED', 'DESTROYED', 'DESTROYED']);
  assert.equal(destroyResult.activationCountAfterDestroy, destroyResult.activationCountBeforeDestroy);
  assert.equal(destroyResult.retainedDatumReleased, true);
  assert.equal(await primarySvg.count(), 0);
  assert.equal(await primary.locator('[data-owner-content="primary"]').count(), 1);
  assert.equal(await secondarySvg.count(), 1);
  assert.equal(await secondary.locator('[data-owner-content="secondary"]').count(), 1);
  assert.equal(await navigationSvg.count(), 1);
  assert.equal(await navigation.locator('[data-owner-content="navigation"]').count(), 1);
  assert.deepEqual(pageErrors, []);

  console.log('Chromium browser smoke passed.');
} finally {
  await browser?.close();
  preview.kill('SIGTERM');
  if (preview.exitCode === null && preview.signalCode === null) {
    await Promise.race([
      new Promise((resolve) => preview.once('exit', resolve)),
      new Promise((resolve) => setTimeout(resolve, 2_000)),
    ]);
  }
}
