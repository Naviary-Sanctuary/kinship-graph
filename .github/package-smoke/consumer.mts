import {
  KinshipGraph,
  type KinshipGraphData,
  type KinshipGraphIndividual,
  type KinshipGraphLayout,
  type KinshipGraphOptions,
  type KinshipGraphRenderInput,
  type PairId,
} from '@naviary-sanctuary/kinship-graph';

interface ConsumerIndividual extends KinshipGraphIndividual {
  readonly registrationNumber: string;
}

const graph = {
  schemaVersion: 1,
  nodes: [
    {
      id: 'individual:"bird"',
      kind: 'individual',
      individualId: 'bird',
      resolution: 'resolved',
      gender: 'female',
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

export const input: KinshipGraphRenderInput<ConsumerIndividual> = {
  graph,
  founderGroups: [{ id: 'aa', label: 'aa', individualIds: ['bird'] }],
  individuals: [
    {
      id: 'bird',
      name: 'Bird',
      registrationNumber: 'REG-001',
    },
  ],
  focusId: 'bird',
};

export const options: KinshipGraphOptions<ConsumerIndividual> = {
  layoutMode: 'generations',
  scroll: true,
  minZoom: 0.0001,
  getGenerationLabel: (generation) => `${generation}세대`,
  getLabel: (individual, node) => individual?.name ?? node.individualId,
};

export const pairId: PairId = 'pair:bird';
export const fitOptions = { minScale: 0.8 } satisfies NonNullable<Parameters<KinshipGraph['fit']>[0]>;
export const layout: KinshipGraphLayout = KinshipGraph.layout(input, options);
