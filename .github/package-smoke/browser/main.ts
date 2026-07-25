import { KinshipGraph, type KinshipGraphData } from '@naviary-sanctuary/kinship-graph';
import { KinshipGraph as PhysicalCopyKinshipGraph } from '../package-copy/dist/index.js';

const graph = {
  schemaVersion: 1,
  nodes: [
    {
      id: 'individual:"bird"',
      kind: 'individual',
      individualId: 'bird',
      resolution: 'resolved',
      gender: 'unknown',
      lineageDepth: 0,
    },
  ],
  edges: [],
  components: [
    {
      id: 'component:bird',
      nodeIds: ['individual:"bird"'],
      rootNodeIds: ['individual:"bird"'],
      minLineageDepth: 0,
      maxLineageDepth: 0,
    },
  ],
} satisfies KinshipGraphData;
const container = document.querySelector<HTMLElement>('#graph');

if (!container) {
  throw new Error('Packed browser consumer container is missing.');
}
const physicalCopyHost = document.createElement('div');
const physicalCopyContainer = document.createElement('div');
document.body.append(physicalCopyHost);
physicalCopyHost.attachShadow({ mode: 'open' }).append(physicalCopyContainer);

const renderer = new KinshipGraph(container, {
  zoom: false,
});
const physicalCopyRenderer = new PhysicalCopyKinshipGraph(physicalCopyContainer, {
  zoom: false,
});
const layout = renderer.render({
  graph,
  individuals: [{ id: 'bird', name: 'Packed bird' }],
});
const physicalCopyLayout = physicalCopyRenderer.render({
  graph,
  individuals: [{ id: 'bird', name: 'Packed bird from a physical package copy' }],
});
const instanceIds = [container, physicalCopyContainer].map((graphContainer) =>
  graphContainer.querySelector('svg.kinship-graph')?.getAttribute('data-kinship-graph-instance'),
);
const clipReferences = [container, physicalCopyContainer].map(
  (graphContainer) =>
    graphContainer
      .querySelector('image.kinship-graph__avatar')
      ?.getAttribute('clip-path')
      ?.match(/^url\(#(.+)\)$/u)?.[1],
);
const everyClipReferenceIsUniqueAndOwned =
  clipReferences.every(
    (clipId, index) =>
      Boolean(clipId) &&
      [container, physicalCopyContainer][index]
        ?.querySelector('svg.kinship-graph')
        ?.querySelector(`clipPath[id="${CSS.escape(String(clipId))}"]`) !== null,
  ) && new Set(clipReferences).size === clipReferences.length;

document.documentElement.dataset.packedGraphReady =
  layout.individuals.length === 1 &&
  physicalCopyLayout.individuals.length === 1 &&
  instanceIds.every(Boolean) &&
  new Set(instanceIds).size === instanceIds.length &&
  everyClipReferenceIsUniqueAndOwned
    ? 'true'
    : 'false';
