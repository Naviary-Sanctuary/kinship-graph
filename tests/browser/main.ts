import {
  KinshipGraph,
  type KinshipGraphData,
  type KinshipGraphIndividual,
  type KinshipGraphRenderInput,
} from '../../src/index';

const fullGraph = {
  schemaVersion: 1,
  nodes: [
    {
      id: 'individual:"father"',
      kind: 'individual',
      individualId: 'father',
      resolution: 'resolved',
      gender: 'male',
      lineageDepth: 0,
    },
    {
      id: 'individual:"mother"',
      kind: 'individual',
      individualId: 'mother',
      resolution: 'resolved',
      gender: 'female',
      lineageDepth: 0,
    },
    {
      id: 'individual:"child"',
      kind: 'individual',
      individualId: 'child',
      resolution: 'resolved',
      gender: 'unknown',
      lineageDepth: 1,
    },
    {
      id: 'individual:"child-b"',
      kind: 'individual',
      individualId: 'child-b',
      resolution: 'resolved',
      gender: 'female',
      lineageDepth: 1,
    },
    {
      id: 'individual:"child-c"',
      kind: 'individual',
      individualId: 'child-c',
      resolution: 'resolved',
      gender: 'male',
      lineageDepth: 1,
    },
    {
      id: 'family:["father","mother"]',
      kind: 'family',
      pairIds: ['pair-1'],
      origin: 'both',
      missingParentRoles: [],
      lineageDepth: 0,
    },
  ],
  edges: [
    {
      id: 'edge:father',
      kind: 'partner',
      sourceNodeId: 'individual:"father"',
      targetNodeId: 'family:["father","mother"]',
      role: 'male',
    },
    {
      id: 'edge:mother',
      kind: 'partner',
      sourceNodeId: 'individual:"mother"',
      targetNodeId: 'family:["father","mother"]',
      role: 'female',
    },
    {
      id: 'edge:child',
      kind: 'child',
      sourceNodeId: 'family:["father","mother"]',
      targetNodeId: 'individual:"child"',
    },
    {
      id: 'edge:child-b',
      kind: 'child',
      sourceNodeId: 'family:["father","mother"]',
      targetNodeId: 'individual:"child-b"',
    },
    {
      id: 'edge:child-c',
      kind: 'child',
      sourceNodeId: 'family:["father","mother"]',
      targetNodeId: 'individual:"child-c"',
    },
  ],
  components: [
    {
      id: 'component:family',
      nodeIds: [
        'individual:"father"',
        'individual:"mother"',
        'individual:"child"',
        'individual:"child-b"',
        'individual:"child-c"',
        'family:["father","mother"]',
      ],
      rootNodeIds: ['individual:"father"', 'individual:"mother"'],
      minLineageDepth: 0,
      maxLineageDepth: 1,
    },
  ],
} satisfies KinshipGraphData;

const reducedGraph = {
  schemaVersion: 1,
  nodes: [
    {
      id: 'individual:"father"',
      kind: 'individual',
      individualId: 'father',
      resolution: 'resolved',
      gender: 'male',
      lineageDepth: 0,
    },
    {
      id: 'individual:"child"',
      kind: 'individual',
      individualId: 'child',
      resolution: 'resolved',
      gender: 'unknown',
      lineageDepth: 1,
    },
    {
      id: 'family:["father","child"]',
      kind: 'family',
      pairIds: [],
      origin: 'parentage',
      missingParentRoles: ['mother'],
      lineageDepth: 0,
    },
  ],
  edges: [
    {
      id: 'edge:father-only',
      kind: 'partner',
      sourceNodeId: 'individual:"father"',
      targetNodeId: 'family:["father","child"]',
      role: 'male',
    },
    {
      id: 'edge:only-child',
      kind: 'child',
      sourceNodeId: 'family:["father","child"]',
      targetNodeId: 'individual:"child"',
    },
  ],
  components: [
    {
      id: 'component:single-parent',
      nodeIds: ['individual:"father"', 'individual:"child"', 'family:["father","child"]'],
      rootNodeIds: ['individual:"father"'],
      minLineageDepth: 0,
      maxLineageDepth: 1,
    },
  ],
} satisfies KinshipGraphData;

const placeholderGraph = {
  schemaVersion: 1,
  nodes: [
    {
      id: 'individual:"unknown"',
      kind: 'individual',
      individualId: 'unknown',
      resolution: 'unresolved',
      gender: 'unknown',
      lineageDepth: 0,
    },
  ],
  edges: [],
  components: [
    {
      id: 'component:unknown',
      nodeIds: ['individual:"unknown"'],
      rootNodeIds: ['individual:"unknown"'],
      minLineageDepth: 0,
      maxLineageDepth: 0,
    },
  ],
} satisfies KinshipGraphData;

const fullInput = {
  graph: fullGraph,
  individuals: [
    {
      id: 'father',
      name: '<script>x</script>',
      description: 'Founder',
    },
    {
      id: 'mother',
      name: 'Mina',
      description: 'Founder',
    },
    {
      id: 'child',
      name: 'Coco',
      description: 'Offspring',
      image: 'data:image/png;base64,invalid',
    },
    {
      id: 'child-b',
      name: 'Bibi',
      description: 'Offspring',
    },
    {
      id: 'child-c',
      name: 'Charlie',
      description: 'Offspring',
    },
  ],
  focusId: 'father',
} satisfies KinshipGraphRenderInput<KinshipGraphIndividual>;

const reducedInput = {
  graph: reducedGraph,
  individuals: [
    {
      id: 'father',
      name: '<script>x</script>',
      description: 'Founder',
    },
    {
      id: 'child',
      name: 'Coco',
      description: 'Offspring',
    },
  ],
  focusId: 'father',
} satisfies KinshipGraphRenderInput<KinshipGraphIndividual>;

const navigationInput = {
  graph: reducedGraph,
  individuals: [
    {
      id: 'father',
      name: 'Root',
      description: 'This description must be suppressed',
      image:
        'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 16%22%3E%3Crect width=%2216%22 height=%2216%22 fill=%22%23d65b35%22/%3E%3C/svg%3E',
    },
    {
      id: 'child',
      name: 'Child',
    },
  ],
} satisfies KinshipGraphRenderInput<KinshipGraphIndividual>;

const callbackEvents = {
  renderedNodeIds: [] as string[],
  renderedFamilyIds: [] as string[],
  renderedEdgeIds: [] as string[],
  activations: [] as Array<{
    readonly type: string;
    readonly key: string;
    readonly individualId: string;
  }>,
  focuses: [] as Array<{
    readonly type: string;
    readonly individualId: string;
  }>,
};

const defaultImage =
  'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 16%22%3E%3Crect width=%2216%22 height=%2216%22 fill=%22%2317849a%22/%3E%3C/svg%3E';
const primaryElement = document.querySelector<HTMLElement>('#primary');
const secondaryElement = document.querySelector<HTMLElement>('#secondary');
const navigationElement = document.querySelector<HTMLElement>('#navigation');

if (!primaryElement || !secondaryElement || !navigationElement) {
  throw new Error('The browser smoke containers are missing.');
}

window.__kinshipInjected = false;

const primary = new KinshipGraph(primaryElement, {
  ariaLabel: 'Browser smoke pedigree',
  defaultImage,
  renderNode: ({ element, layoutNode }) => {
    element.setAttribute('data-custom-node', layoutNode.node.individualId);
    callbackEvents.renderedNodeIds.push(layoutNode.node.individualId);
  },
  renderFamily: ({ element, layoutFamily }) => {
    element.setAttribute('data-custom-family', layoutFamily.node.id);
    callbackEvents.renderedFamilyIds.push(layoutFamily.node.id);
  },
  renderEdge: ({ element, layoutEdge }) => {
    element.setAttribute('data-custom-edge', layoutEdge.edge.id);
    callbackEvents.renderedEdgeIds.push(layoutEdge.edge.id);
  },
  onNodeActivate: ({ event, layoutNode }) => {
    callbackEvents.activations.push({
      type: event.type,
      key: event instanceof KeyboardEvent ? event.key : '',
      individualId: layoutNode.node.individualId,
    });
  },
  onNodeFocus: ({ event, layoutNode }) => {
    callbackEvents.focuses.push({
      type: event.type,
      individualId: layoutNode.node.individualId,
    });
  },
});
const secondary = new KinshipGraph(secondaryElement, {
  ariaLabel: 'Placeholder pedigree',
  zoom: false,
});
const navigation = new KinshipGraph(navigationElement, {
  ariaLabel: 'Navigation pedigree',
  defaultImage,
  getAriaLabel: () => '',
  getDescription: () => null,
  getImage: () => null,
});

primary.render(fullInput);
secondary.render({
  graph: placeholderGraph,
  individuals: [{ id: 'unknown', name: 'Unknown' }],
});
navigation.render(navigationInput);

declare global {
  interface Window {
    __kinshipInjected: boolean;
    kinshipGraphHarness: {
      readonly primary: KinshipGraph;
      readonly secondary: KinshipGraph;
      readonly navigation: KinshipGraph;
      readonly fullInput: KinshipGraphRenderInput;
      readonly reducedInput: KinshipGraphRenderInput;
      readonly navigationInput: KinshipGraphRenderInput;
      readonly callbackEvents: typeof callbackEvents;
      readonly defaultImage: string;
    };
  }
}

window.kinshipGraphHarness = {
  primary,
  secondary,
  navigation,
  fullInput,
  reducedInput,
  navigationInput,
  callbackEvents,
  defaultImage,
};
document.documentElement.dataset.browserSmokeReady = 'true';
