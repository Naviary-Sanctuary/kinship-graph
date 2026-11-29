import {
  KinshipGraphLayoutEngine,
  type KinshipGraphData,
  type KinshipGraphLayout,
  type KinshipGraphLayoutOptions,
  type KinshipGraphRenderInput,
} from '@naviary-sanctuary/kinship-graph/layout';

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

const input: KinshipGraphRenderInput = {
  graph,
  founderGroups: [{ id: 'aa', label: 'aa', individualIds: ['bird'] }],
  focusId: 'bird',
  depth: 0,
};
const options: KinshipGraphLayoutOptions = {
  layoutMode: 'generations',
  nodeWidth: 144,
  nodeHeight: 148,
};

export const layout: KinshipGraphLayout = new KinshipGraphLayoutEngine(options).layout(input);
