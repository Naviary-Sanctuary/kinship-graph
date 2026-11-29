import {
  KinshipGraph,
  KinshipGraphError,
  type KinshipGraphData,
  type KinshipGraphIndividual,
  type KinshipGraphRenderInput,
} from '../../src/index';

const graph = {
  schemaVersion: 1,
  nodes: [
    {
      id: 'individual:grandfather',
      kind: 'individual',
      individualId: 'grandfather',
      resolution: 'resolved',
      gender: 'male',
      lineageDepth: 0,
    },
    {
      id: 'individual:grandmother',
      kind: 'individual',
      individualId: 'grandmother',
      resolution: 'resolved',
      gender: 'female',
      lineageDepth: 0,
    },
    {
      id: 'individual:parent',
      kind: 'individual',
      individualId: 'parent',
      resolution: 'resolved',
      gender: 'male',
      lineageDepth: 1,
    },
    {
      id: 'individual:partner',
      kind: 'individual',
      individualId: 'partner',
      resolution: 'resolved',
      gender: 'female',
      lineageDepth: 0,
    },
    {
      id: 'individual:child',
      kind: 'individual',
      individualId: 'child',
      resolution: 'resolved',
      gender: 'unknown',
      lineageDepth: 2,
    },
    {
      id: 'family:founders',
      kind: 'family',
      pairIds: ['pair-founders'],
      origin: 'both',
      missingParentRoles: [],
      lineageDepth: 0,
    },
    {
      id: 'family:parents',
      kind: 'family',
      pairIds: ['pair-parents'],
      origin: 'both',
      missingParentRoles: [],
      lineageDepth: 1,
    },
  ],
  edges: [
    {
      id: 'partner:grandfather',
      kind: 'partner',
      sourceNodeId: 'individual:grandfather',
      targetNodeId: 'family:founders',
      role: 'male',
    },
    {
      id: 'partner:grandmother',
      kind: 'partner',
      sourceNodeId: 'individual:grandmother',
      targetNodeId: 'family:founders',
      role: 'female',
    },
    {
      id: 'child:parent',
      kind: 'child',
      sourceNodeId: 'family:founders',
      targetNodeId: 'individual:parent',
    },
    {
      id: 'partner:parent',
      kind: 'partner',
      sourceNodeId: 'individual:parent',
      targetNodeId: 'family:parents',
      role: 'male',
    },
    {
      id: 'partner:partner',
      kind: 'partner',
      sourceNodeId: 'individual:partner',
      targetNodeId: 'family:parents',
      role: 'female',
    },
    {
      id: 'child:child',
      kind: 'child',
      sourceNodeId: 'family:parents',
      targetNodeId: 'individual:child',
    },
  ],
  components: [
    {
      id: 'component:family',
      nodeIds: [
        'individual:grandfather',
        'individual:grandmother',
        'individual:parent',
        'individual:partner',
        'individual:child',
        'family:founders',
        'family:parents',
      ],
      rootNodeIds: ['individual:grandfather', 'individual:grandmother', 'individual:partner'],
      minLineageDepth: 0,
      maxLineageDepth: 2,
    },
  ],
} satisfies KinshipGraphData;

const individuals: readonly KinshipGraphIndividual[] = [
  { id: 'grandfather', name: 'Alden', description: 'First generation' },
  { id: 'grandmother', name: 'Elara', description: 'First generation' },
  { id: 'parent', name: 'Rowan', description: 'Second generation' },
  { id: 'partner', name: 'Mara', description: 'Second generation' },
  { id: 'child', name: 'Kai', description: 'Third generation' },
];

const fullInput = {
  graph,
  individuals,
} satisfies KinshipGraphRenderInput;

const focusedInput = {
  graph,
  individuals,
  focusId: 'parent',
  depth: 1,
  includePartners: true,
  includeSiblings: true,
} satisfies KinshipGraphRenderInput;

const duplicateOccurrenceIndividuals = (
  [
    ['shared', 'male'],
    ['partner-one', 'female'],
    ['partner-two', 'female'],
    ['partner-three', 'female'],
  ] as const
).map(([individualId, gender]) => ({
  id: `individual:${individualId}`,
  kind: 'individual' as const,
  individualId,
  resolution: 'resolved' as const,
  gender,
  lineageDepth: 0,
}));
const duplicateOccurrenceFamilies = ['one', 'two', 'three'].map((suffix) => ({
  id: `family:${suffix}`,
  kind: 'family' as const,
  pairIds: [`pair:${suffix}`],
  origin: 'pair' as const,
  missingParentRoles: [],
  lineageDepth: 0,
}));
const duplicateOccurrenceGraph = {
  schemaVersion: 1,
  nodes: [...duplicateOccurrenceIndividuals, ...duplicateOccurrenceFamilies],
  edges: duplicateOccurrenceFamilies.flatMap((family, index) => [
    {
      id: `partner:shared:${family.id}`,
      kind: 'partner' as const,
      sourceNodeId: duplicateOccurrenceIndividuals[0]!.id,
      targetNodeId: family.id,
      role: 'male' as const,
    },
    {
      id: `partner:${index + 1}:${family.id}`,
      kind: 'partner' as const,
      sourceNodeId: duplicateOccurrenceIndividuals[index + 1]!.id,
      targetNodeId: family.id,
      role: 'female' as const,
    },
  ]),
  components: [
    {
      id: 'component:duplicate-occurrence',
      nodeIds: [...duplicateOccurrenceIndividuals, ...duplicateOccurrenceFamilies].map(({ id }) => id),
      rootNodeIds: duplicateOccurrenceIndividuals.map(({ id }) => id),
      minLineageDepth: 0,
      maxLineageDepth: 0,
    },
  ],
} satisfies KinshipGraphData;

const callbacks = {
  nodes: [] as string[],
  families: [] as string[],
  edges: [] as string[],
  activations: [] as string[],
  focuses: [] as string[],
};

const defaultImage =
  'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 32 32%22%3E%3Ccircle cx=%2216%22 cy=%2212%22 r=%227%22 fill=%22%237b9d92%22/%3E%3Cpath d=%22M5 31c1-9 5-13 11-13s10 4 11 13%22 fill=%22%237b9d92%22/%3E%3C/svg%3E';

const primaryElement = document.querySelector<HTMLElement>('#primary');
const secondaryElement = document.querySelector<HTMLElement>('#secondary');

if (!primaryElement || !secondaryElement) {
  throw new Error('The browser smoke containers are missing.');
}

const invalidOptionErrors = [
  ['zoom', { zoom: 'true' }],
  ['scroll', { scroll: 'true' }],
  ['initialFit', { initialFit: 1 }],
  ['defaultImage', { defaultImage: ' ' }],
  ['getLabel', { getLabel: 'invalid' }],
  ['getDescription', { getDescription: 'invalid' }],
  ['getImage', { getImage: 'invalid' }],
  ['getAriaLabel', { getAriaLabel: 'invalid' }],
  ['getGenerationLabel', { getGenerationLabel: 'invalid' }],
  ['renderNode', { renderNode: true }],
  ['renderFamily', { renderFamily: true }],
  ['renderEdge', { renderEdge: true }],
  ['onNodeActivate', { onNodeActivate: true }],
  ['onNodeFocus', { onNodeFocus: true }],
].map(([option, invalidOptions]) => {
  try {
    new KinshipGraph(primaryElement, invalidOptions as never);
    return { option, code: 'NO_ERROR' };
  } catch (error) {
    return {
      option,
      code: error instanceof KinshipGraphError ? error.code : 'NATIVE_ERROR',
    };
  }
});

const primary = new KinshipGraph(primaryElement, {
  height: 560,
  initialFit: false,
  defaultImage,
  ariaLabel: 'Browser smoke pedigree',
  getDescription: (individual, node) => (node.individualId === 'parent' ? '   ' : individual?.description),
  renderNode: ({ element, layoutNode }) => {
    element.dataset.customNode = layoutNode.node.individualId;
    callbacks.nodes.push(layoutNode.node.individualId);
  },
  renderFamily: ({ element, layoutFamily }) => {
    element.dataset.customFamily = layoutFamily.node.id;
    callbacks.families.push(layoutFamily.node.id);
  },
  renderEdge: ({ element, layoutEdge }) => {
    element.dataset.customEdge = layoutEdge.edge.id;
    callbacks.edges.push(layoutEdge.edge.id);
  },
  onNodeActivate: ({ layoutNode }) => {
    callbacks.activations.push(layoutNode.node.individualId);
  },
  onNodeFocus: ({ layoutNode }) => {
    callbacks.focuses.push(layoutNode.node.individualId);
  },
});

const secondary = new KinshipGraph(secondaryElement, {
  height: 320,
  zoom: false,
  ariaLabel: 'Secondary pedigree',
});

primary.render(fullInput);
secondary.render({
  graph: duplicateOccurrenceGraph,
  individuals: duplicateOccurrenceIndividuals.map(({ individualId }) => ({
    id: individualId,
    name: individualId,
  })),
});

const generations = new KinshipGraph('#generations', {
  height: 560,
  layoutMode: 'generations',
  getGenerationLabel: (generation) => `${generation}세대`,
});
generations.render({
  ...fullInput,
  founderGroups: [
    { id: 'aa', label: 'aa', individualIds: ['grandfather', 'grandmother'] },
    { id: 'bb', label: 'bb', individualIds: ['partner'] },
  ],
});

const scroll = new KinshipGraph('#scroll', {
  height: 300,
  scroll: true,
  initialFit: false,
  minZoom: 0.01,
  layoutMode: 'generations',
  nodeWidth: 320,
  nodeHeight: 200,
  horizontalGap: 120,
  generationGap: 200,
});
scroll.render(fullInput);
scroll.fit({ minScale: 0.8 });

declare global {
  interface Window {
    kinshipGraphHarness: {
      readonly primary: KinshipGraph;
      readonly secondary: KinshipGraph;
      readonly generations: KinshipGraph;
      readonly scroll: KinshipGraph;
      readonly fullInput: KinshipGraphRenderInput;
      readonly focusedInput: KinshipGraphRenderInput;
      readonly callbacks: typeof callbacks;
      readonly defaultImage: string;
      readonly invalidOptionErrors: typeof invalidOptionErrors;
    };
  }
}

window.kinshipGraphHarness = {
  primary,
  secondary,
  generations,
  scroll,
  fullInput,
  focusedInput,
  callbacks,
  defaultImage,
  invalidOptionErrors,
};

document.documentElement.dataset.browserSmokeReady = 'true';
