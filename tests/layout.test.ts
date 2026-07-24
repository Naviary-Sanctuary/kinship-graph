import { describe, expect, test } from 'bun:test';

import { KinshipGraphError } from '../src/error.js';
import { KinshipGraphLayoutEngine } from '../src/layout.js';
import type {
  KinshipGraphChildEdge,
  KinshipGraphComponent,
  KinshipGraphData,
  KinshipGraphEdge,
  KinshipGraphErrorCode,
  KinshipGraphFamilyNode,
  KinshipGraphIndividualNode,
  KinshipGraphNode,
  KinshipGraphPartnerEdge,
} from '../src/model.js';

class GraphFixture {
  static individual(
    individualId: string,
    lineageDepth = 0,
    options: {
      readonly nodeId?: string;
      readonly resolution?: 'resolved' | 'unresolved';
      readonly gender?: 'male' | 'female' | 'unknown';
    } = {},
  ): KinshipGraphIndividualNode {
    return {
      id: options.nodeId ?? `i:${individualId}`,
      kind: 'individual',
      individualId,
      resolution: options.resolution ?? 'resolved',
      gender: options.gender ?? 'unknown',
      lineageDepth,
    };
  }

  static family(
    id: string,
    lineageDepth = 0,
    options: {
      readonly pairIds?: readonly string[];
      readonly origin?: 'parentage' | 'pair' | 'both';
      readonly missingParentRoles?: readonly ('father' | 'mother')[];
    } = {},
  ): KinshipGraphFamilyNode {
    return {
      id,
      kind: 'family',
      pairIds: options.pairIds ?? [],
      origin: options.origin ?? 'parentage',
      missingParentRoles: options.missingParentRoles ?? [],
      lineageDepth,
    };
  }

  static partner(
    sourceNodeId: string,
    targetNodeId: string,
    role: 'male' | 'female',
    id = `e:${JSON.stringify(['partner', sourceNodeId, targetNodeId, role])}`,
  ): KinshipGraphPartnerEdge {
    return {
      id,
      kind: 'partner',
      sourceNodeId,
      targetNodeId,
      role,
    };
  }

  static child(
    sourceNodeId: string,
    targetNodeId: string,
    id = `e:${JSON.stringify(['child', sourceNodeId, targetNodeId])}`,
  ): KinshipGraphChildEdge {
    return {
      id,
      kind: 'child',
      sourceNodeId,
      targetNodeId,
    };
  }

  static component(
    id: string,
    nodeIds: readonly string[],
    rootNodeIds: readonly string[],
    minLineageDepth = 0,
    maxLineageDepth = minLineageDepth,
  ): KinshipGraphComponent {
    return {
      id,
      nodeIds,
      rootNodeIds,
      minLineageDepth,
      maxLineageDepth,
    };
  }

  static graph(
    nodes: readonly KinshipGraphNode[],
    edges: readonly KinshipGraphEdge[],
    components: readonly KinshipGraphComponent[],
  ): KinshipGraphData {
    return {
      schemaVersion: 1,
      nodes,
      edges,
      components,
    };
  }
}

const EMPTY_GRAPH = GraphFixture.graph([], [], []);

const SINGLE_NODE = GraphFixture.individual('solo');
const SINGLE_GRAPH = GraphFixture.graph(
  [SINGLE_NODE],
  [],
  [GraphFixture.component('component:solo', [SINGLE_NODE.id], [SINGLE_NODE.id])],
);

const CHAIN_RELATIONS = [
  { parent: 'great', family: 'f:great-grand', child: 'grand', depth: 0 },
  { parent: 'grand', family: 'f:grand-parent', child: 'parent', depth: 1 },
  { parent: 'parent', family: 'f:parent-focus', child: 'focus', depth: 2 },
  { parent: 'focus', family: 'f:focus-child', child: 'child', depth: 3 },
  { parent: 'child', family: 'f:child-grandchild', child: 'grandchild', depth: 4 },
] as const;
const CHAIN_INDIVIDUALS = ['great', 'grand', 'parent', 'focus', 'child', 'grandchild'].map((id, depth) =>
  GraphFixture.individual(id, depth, { gender: 'male' }),
);
const CHAIN_FAMILIES = CHAIN_RELATIONS.map(({ family, depth }) =>
  GraphFixture.family(family, depth, { missingParentRoles: ['mother'] }),
);
const CHAIN_EDGES = CHAIN_RELATIONS.reduce<KinshipGraphEdge[]>((edges, relation) => {
  edges.push(GraphFixture.partner(`i:${relation.parent}`, relation.family, 'male'));
  edges.push(GraphFixture.child(relation.family, `i:${relation.child}`));
  return edges;
}, []);
const CHAIN_GRAPH = GraphFixture.graph([...CHAIN_INDIVIDUALS, ...CHAIN_FAMILIES], CHAIN_EDGES, [
  GraphFixture.component(
    'component:chain',
    [...CHAIN_INDIVIDUALS, ...CHAIN_FAMILIES].map(({ id }) => id),
    ['i:great'],
    0,
    5,
  ),
]);

const SIBLING_PARENTS = [
  GraphFixture.individual('father', 0, { gender: 'male' }),
  GraphFixture.individual('mother', 0, { gender: 'female' }),
];
const SIBLING_CHILDREN = ['focus', 'sibling-a', 'sibling-b'].map((id) => GraphFixture.individual(id, 1));
const SIBLING_FAMILY = GraphFixture.family('f:siblings');
const SIBLING_EDGES: readonly KinshipGraphEdge[] = [
  GraphFixture.partner('i:father', SIBLING_FAMILY.id, 'male'),
  GraphFixture.partner('i:mother', SIBLING_FAMILY.id, 'female'),
  ...SIBLING_CHILDREN.map(({ id }) => GraphFixture.child(SIBLING_FAMILY.id, id)),
];
const SIBLING_GRAPH = GraphFixture.graph([...SIBLING_PARENTS, ...SIBLING_CHILDREN, SIBLING_FAMILY], SIBLING_EDGES, [
  GraphFixture.component(
    'component:siblings',
    [...SIBLING_PARENTS, ...SIBLING_CHILDREN, SIBLING_FAMILY].map(({ id }) => id),
    SIBLING_PARENTS.map(({ id }) => id),
    0,
    1,
  ),
]);

const ONE_PARENT = GraphFixture.individual('one-parent', 0, { gender: 'male' });
const ONE_PARENT_CHILD = GraphFixture.individual('one-parent-child', 1);
const ONE_PARENT_FAMILY = GraphFixture.family('f:one-parent', 0, {
  missingParentRoles: ['mother'],
});
const ONE_PARENT_GRAPH = GraphFixture.graph(
  [ONE_PARENT, ONE_PARENT_CHILD, ONE_PARENT_FAMILY],
  [
    GraphFixture.partner(ONE_PARENT.id, ONE_PARENT_FAMILY.id, 'male'),
    GraphFixture.child(ONE_PARENT_FAMILY.id, ONE_PARENT_CHILD.id),
  ],
  [
    GraphFixture.component(
      'component:one-parent',
      [ONE_PARENT.id, ONE_PARENT_CHILD.id, ONE_PARENT_FAMILY.id],
      [ONE_PARENT.id],
      0,
      1,
    ),
  ],
);

const PAIR_INDIVIDUALS = [
  GraphFixture.individual('pair-a', 0, { gender: 'male' }),
  GraphFixture.individual('pair-b', 0, { gender: 'female' }),
];
const PAIR_FAMILY = GraphFixture.family('f:pair-only', 0, {
  origin: 'pair',
  pairIds: ['pair:record'],
});
const PAIR_GRAPH = GraphFixture.graph(
  [...PAIR_INDIVIDUALS, PAIR_FAMILY],
  [
    GraphFixture.partner(PAIR_INDIVIDUALS[0]!.id, PAIR_FAMILY.id, 'male'),
    GraphFixture.partner(PAIR_INDIVIDUALS[1]!.id, PAIR_FAMILY.id, 'female'),
  ],
  [
    GraphFixture.component(
      'component:pair',
      [...PAIR_INDIVIDUALS, PAIR_FAMILY].map(({ id }) => id),
      PAIR_INDIVIDUALS.map(({ id }) => id),
    ),
  ],
);

const MULTI_PARTNER_INDIVIDUALS = [
  GraphFixture.individual('shared', 0, { gender: 'male' }),
  GraphFixture.individual('partner-a', 0, { gender: 'female' }),
  GraphFixture.individual('partner-b', 0, { gender: 'female' }),
  GraphFixture.individual('child-a', 1),
  GraphFixture.individual('child-b', 1),
];
const MULTI_PARTNER_FAMILIES = [GraphFixture.family('f:shared-a'), GraphFixture.family('f:shared-b')];
const MULTI_PARTNER_EDGES: readonly KinshipGraphEdge[] = [
  GraphFixture.partner('i:shared', 'f:shared-a', 'male'),
  GraphFixture.partner('i:partner-a', 'f:shared-a', 'female'),
  GraphFixture.child('f:shared-a', 'i:child-a'),
  GraphFixture.partner('i:shared', 'f:shared-b', 'male'),
  GraphFixture.partner('i:partner-b', 'f:shared-b', 'female'),
  GraphFixture.child('f:shared-b', 'i:child-b'),
];
const MULTI_PARTNER_GRAPH = GraphFixture.graph(
  [...MULTI_PARTNER_INDIVIDUALS, ...MULTI_PARTNER_FAMILIES],
  MULTI_PARTNER_EDGES,
  [
    GraphFixture.component(
      'component:multi-partner',
      [...MULTI_PARTNER_INDIVIDUALS, ...MULTI_PARTNER_FAMILIES].map(({ id }) => id),
      ['i:shared', 'i:partner-a', 'i:partner-b'],
      0,
      1,
    ),
  ],
);

const COLLAPSE_INDIVIDUALS = [
  GraphFixture.individual('shared-ancestor', 0, { gender: 'male' }),
  GraphFixture.individual('ancestor-partner-a', 0, { gender: 'female' }),
  GraphFixture.individual('ancestor-partner-b', 0, { gender: 'female' }),
  GraphFixture.individual('parent-a', 1, { gender: 'male' }),
  GraphFixture.individual('parent-b', 1, { gender: 'female' }),
  GraphFixture.individual('collapse-focus', 2),
];
const COLLAPSE_FAMILIES = [
  GraphFixture.family('f:ancestor-a'),
  GraphFixture.family('f:ancestor-b'),
  GraphFixture.family('f:collapse-parents', 1),
];
const COLLAPSE_EDGES: readonly KinshipGraphEdge[] = [
  GraphFixture.partner('i:shared-ancestor', 'f:ancestor-a', 'male'),
  GraphFixture.partner('i:ancestor-partner-a', 'f:ancestor-a', 'female'),
  GraphFixture.child('f:ancestor-a', 'i:parent-a'),
  GraphFixture.partner('i:shared-ancestor', 'f:ancestor-b', 'male'),
  GraphFixture.partner('i:ancestor-partner-b', 'f:ancestor-b', 'female'),
  GraphFixture.child('f:ancestor-b', 'i:parent-b'),
  GraphFixture.partner('i:parent-a', 'f:collapse-parents', 'male'),
  GraphFixture.partner('i:parent-b', 'f:collapse-parents', 'female'),
  GraphFixture.child('f:collapse-parents', 'i:collapse-focus'),
];
const COLLAPSE_GRAPH = GraphFixture.graph([...COLLAPSE_INDIVIDUALS, ...COLLAPSE_FAMILIES], COLLAPSE_EDGES, [
  GraphFixture.component(
    'component:collapse',
    [...COLLAPSE_INDIVIDUALS, ...COLLAPSE_FAMILIES].map(({ id }) => id),
    ['i:shared-ancestor', 'i:ancestor-partner-a', 'i:ancestor-partner-b'],
    0,
    2,
  ),
]);

describe('KinshipGraphLayoutEngine layout', () => {
  test('lays out an empty graph without manufacturing a root or component', () => {
    const layout = new KinshipGraphLayoutEngine().layout({ graph: EMPTY_GRAPH });

    expect(layout).toEqual({
      width: 112,
      height: 112,
      individuals: [],
      families: [],
      edges: [],
      components: [],
    });
  });

  test('lays out one individual with fixed, finite geometry', () => {
    const layout = new KinshipGraphLayoutEngine().layout({ graph: SINGLE_GRAPH });

    expect(layout.width).toBe(260);
    expect(layout.height).toBe(264);
    expect(layout.components).toHaveLength(1);
    expect(layout.families).toHaveLength(0);
    expect(layout.edges).toHaveLength(0);
    expect(layout.individuals).toEqual([
      expect.objectContaining({
        node: SINGLE_NODE,
        relation: 'relative',
        generationOffset: null,
        focused: false,
        x: 130,
        y: 132,
        width: 144,
        height: 148,
      }),
    ]);
  });

  test('lays out a multigeneration lineage from top to bottom without using lineageDepth as a coordinate', () => {
    const layout = new KinshipGraphLayoutEngine().layout({ graph: CHAIN_GRAPH });
    const yByIndividualId = new Map(layout.individuals.map((node) => [node.node.individualId, node.y] as const));

    expect(layout.individuals).toHaveLength(6);
    expect(layout.families).toHaveLength(5);
    expect(layout.edges).toHaveLength(10);
    expect(['great', 'grand', 'parent', 'focus', 'child', 'grandchild'].map((id) => yByIndividualId.get(id))).toEqual(
      [...yByIndividualId.values()].sort((left, right) => left - right),
    );
    layout.edges
      .filter(({ edge }) => edge.kind === 'child')
      .forEach(({ sourceOccurrenceId, targetOccurrenceId }) => {
        const family = layout.families.find(({ occurrenceId }) => occurrenceId === sourceOccurrenceId);
        const child = layout.individuals.find(({ occurrenceId }) => occurrenceId === targetOccurrenceId);
        expect(family).toBeDefined();
        expect(child).toBeDefined();
        expect(family!.y).toBeLessThan(child!.y);
      });
  });

  [
    {
      depth: 0,
      expectedIndividuals: ['focus'],
      expectedFamilies: [] as string[],
      expectedOffsets: [['focus', 0]] as const,
    },
    {
      depth: 1,
      expectedIndividuals: ['child', 'focus', 'parent'],
      expectedFamilies: ['f:focus-child', 'f:parent-focus'],
      expectedOffsets: [
        ['child', 1],
        ['focus', 0],
        ['parent', -1],
      ] as const,
    },
    {
      depth: 2,
      expectedIndividuals: ['child', 'focus', 'grand', 'grandchild', 'parent'],
      expectedFamilies: ['f:child-grandchild', 'f:focus-child', 'f:grand-parent', 'f:parent-focus'],
      expectedOffsets: [
        ['child', 1],
        ['focus', 0],
        ['grand', -2],
        ['grandchild', 2],
        ['parent', -1],
      ] as const,
    },
  ].forEach(({ depth, expectedIndividuals, expectedFamilies, expectedOffsets }) => {
    test(`projects exact biological hops at focus depth ${depth}`, () => {
      const layout = new KinshipGraphLayoutEngine().layout({
        graph: CHAIN_GRAPH,
        focusId: 'focus',
        depth,
        includePartners: false,
        includeSiblings: false,
      });

      expect(layout.individuals.map(({ node }) => node.individualId).sort()).toEqual(expectedIndividuals);
      expect(layout.families.map(({ node }) => node.id).sort()).toEqual(expectedFamilies);
      expect(
        layout.individuals
          .map(({ node, generationOffset }) => [node.individualId, generationOffset] as const)
          .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
      ).toEqual([...expectedOffsets]);
      expect(layout.individuals.find(({ focused }) => focused)?.node.individualId).toBe('focus');
    });
  });

  test('uses focus without depth to select the complete source component', () => {
    const other = GraphFixture.individual('other');
    const graph = GraphFixture.graph([...CHAIN_GRAPH.nodes, other], CHAIN_GRAPH.edges, [
      ...CHAIN_GRAPH.components,
      GraphFixture.component('component:other', [other.id], [other.id]),
    ]);
    const layout = new KinshipGraphLayoutEngine().layout({ graph, focusId: 'focus' });

    expect(layout.components.map(({ sourceComponentId }) => sourceComponentId)).toEqual(['component:chain']);
    expect(layout.individuals).toHaveLength(CHAIN_INDIVIDUALS.length);
    expect(layout.individuals.find(({ focused }) => focused)?.generationOffset).toBe(0);
    expect(
      layout.individuals.filter(({ focused }) => !focused).every(({ generationOffset }) => generationOffset === null),
    ).toBe(true);
  });

  test('projects siblings at depth zero without recursively pulling in their parents or descendants', () => {
    const layout = new KinshipGraphLayoutEngine().layout({
      graph: SIBLING_GRAPH,
      focusId: 'focus',
      depth: 0,
    });

    expect(layout.individuals.map(({ node }) => node.individualId).sort()).toEqual(['focus', 'sibling-a', 'sibling-b']);
    expect(layout.individuals.map(({ relation }) => relation).sort()).toEqual(['focus', 'sibling', 'sibling']);
    expect(layout.families).toHaveLength(1);
    expect(layout.families[0]?.partnerNodeIds).toEqual([]);
    expect(layout.families[0]?.childNodeIds).toEqual(['i:focus', 'i:sibling-a', 'i:sibling-b']);
    layout.edges.forEach((edge) => {
      const child = layout.individuals.find(({ occurrenceId }) => occurrenceId === edge.targetOccurrenceId);
      expect(edge.points[1]?.y).toBeLessThan((child?.y ?? 0) - (child?.height ?? 0) / 2);
    });

    const focusOnly = new KinshipGraphLayoutEngine().layout({
      graph: SIBLING_GRAPH,
      focusId: 'focus',
      depth: 0,
      includeSiblings: false,
      includePartners: false,
    });
    expect(focusOnly.individuals.map(({ node }) => node.individualId)).toEqual(['focus']);
    expect(focusOnly.families).toEqual([]);
    expect(focusOnly.edges).toEqual([]);
  });

  test('omits sibling family context for only children while preserving depth-one ancestors', () => {
    const twoParentFocus = SIBLING_CHILDREN[0]!;
    const twoParentNodes = [...SIBLING_PARENTS, twoParentFocus, SIBLING_FAMILY];
    const twoParentOnlyChildGraph = GraphFixture.graph(
      twoParentNodes,
      SIBLING_EDGES.filter((edge) => edge.kind === 'partner' || edge.targetNodeId === twoParentFocus.id),
      [
        GraphFixture.component(
          'component:two-parent-only-child',
          twoParentNodes.map(({ id }) => id),
          SIBLING_PARENTS.map(({ id }) => id),
          0,
          1,
        ),
      ],
    );

    [
      {
        graph: ONE_PARENT_GRAPH,
        focusId: ONE_PARENT_CHILD.individualId,
        expectedDepthOneIndividuals: [ONE_PARENT.individualId, ONE_PARENT_CHILD.individualId],
        expectedFamilyId: ONE_PARENT_FAMILY.id,
        expectedEdgeCount: 2,
      },
      {
        graph: twoParentOnlyChildGraph,
        focusId: twoParentFocus.individualId,
        expectedDepthOneIndividuals: [
          SIBLING_PARENTS[0]!.individualId,
          SIBLING_PARENTS[1]!.individualId,
          twoParentFocus.individualId,
        ],
        expectedFamilyId: SIBLING_FAMILY.id,
        expectedEdgeCount: 3,
      },
    ].forEach(({ graph, focusId, expectedDepthOneIndividuals, expectedFamilyId, expectedEdgeCount }) => {
      const depthZero = new KinshipGraphLayoutEngine().layout({ graph, focusId, depth: 0 });
      expect(depthZero.individuals.map(({ node }) => node.individualId)).toEqual([focusId]);
      expect(depthZero.families).toEqual([]);
      expect(depthZero.edges).toEqual([]);

      const depthOne = new KinshipGraphLayoutEngine().layout({ graph, focusId, depth: 1 });
      expect(depthOne.individuals.map(({ node }) => node.individualId).sort()).toEqual(
        expectedDepthOneIndividuals.sort(),
      );
      expect(depthOne.families.map(({ node }) => node.id)).toEqual([expectedFamilyId]);
      expect(depthOne.edges).toHaveLength(expectedEdgeCount);
    });
  });

  test('connects half-siblings from separate one-parent families through their shared parent only', () => {
    const parent = GraphFixture.individual('half-parent', 0, { gender: 'male' });
    const coParent = GraphFixture.individual('half-other-parent', 0, { gender: 'female' });
    const focus = GraphFixture.individual('half-focus', 1);
    const sibling = GraphFixture.individual('half-sibling', 1);
    const focusFamily = GraphFixture.family('f:half-focus', 0, { missingParentRoles: ['mother'] });
    const siblingFamily = GraphFixture.family('f:half-sibling', 0, { missingParentRoles: ['mother'] });
    const unrelatedFamily = GraphFixture.family('f:half-unrelated', 0, {
      origin: 'pair',
      pairIds: ['pair:half-unrelated'],
    });
    const nodes = [parent, coParent, focus, sibling, focusFamily, siblingFamily, unrelatedFamily];
    const graph = GraphFixture.graph(
      nodes,
      [
        GraphFixture.partner(parent.id, focusFamily.id, 'male'),
        GraphFixture.child(focusFamily.id, focus.id),
        GraphFixture.partner(parent.id, siblingFamily.id, 'male'),
        GraphFixture.child(siblingFamily.id, sibling.id),
        GraphFixture.partner(parent.id, unrelatedFamily.id, 'male'),
        GraphFixture.partner(coParent.id, unrelatedFamily.id, 'female'),
      ],
      [
        GraphFixture.component(
          'component:half-siblings',
          nodes.map(({ id }) => id),
          [parent.id, coParent.id],
          0,
          1,
        ),
      ],
    );

    const layout = new KinshipGraphLayoutEngine().layout({
      graph,
      focusId: focus.individualId,
      depth: 0,
    });
    const occurrenceIds = [
      ...layout.individuals.map(({ occurrenceId }) => occurrenceId),
      ...layout.families.map(({ occurrenceId }) => occurrenceId),
    ];
    const adjacentOccurrenceIds = new Map(occurrenceIds.map((occurrenceId) => [occurrenceId, [] as string[]]));
    layout.edges.forEach(({ sourceOccurrenceId, targetOccurrenceId }) => {
      adjacentOccurrenceIds.get(sourceOccurrenceId)?.push(targetOccurrenceId);
      adjacentOccurrenceIds.get(targetOccurrenceId)?.push(sourceOccurrenceId);
    });
    const visited = new Set<string>([layout.individuals.find(({ node }) => node.id === focus.id)!.occurrenceId]);
    const queue = Array.from(visited);
    let queueIndex = 0;
    while (queueIndex < queue.length) {
      const occurrenceId = queue[queueIndex];
      queueIndex += 1;
      if (occurrenceId === undefined) continue;
      (adjacentOccurrenceIds.get(occurrenceId) ?? []).forEach((neighborId) => {
        if (!visited.has(neighborId)) {
          visited.add(neighborId);
          queue.push(neighborId);
        }
      });
    }

    expect(
      layout.individuals
        .map(({ node, relation, generationOffset }) => [node.individualId, relation, generationOffset] as const)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
    ).toEqual([
      ['half-focus', 'focus', 0],
      ['half-parent', 'ancestor', -1],
      ['half-sibling', 'sibling', 0],
    ]);
    expect(layout.families.map(({ node }) => node.id).sort()).toEqual([focusFamily.id, siblingFamily.id]);
    expect(layout.individuals.some(({ node }) => node.id === coParent.id)).toBe(false);
    expect(layout.families.some(({ node }) => node.id === unrelatedFamily.id)).toBe(false);
    expect(visited).toEqual(new Set(occurrenceIds));
  });

  test('connects siblings from separate two-parent families through both shared parents', () => {
    const father = GraphFixture.individual('separate-father', 0, { gender: 'male' });
    const mother = GraphFixture.individual('separate-mother', 0, { gender: 'female' });
    const focus = GraphFixture.individual('separate-focus', 1);
    const sibling = GraphFixture.individual('separate-sibling', 1);
    const focusFamily = GraphFixture.family('f:separate-focus');
    const siblingFamily = GraphFixture.family('f:separate-sibling');
    const nodes = [father, mother, focus, sibling, focusFamily, siblingFamily];
    const graph = GraphFixture.graph(
      nodes,
      [
        GraphFixture.partner(father.id, focusFamily.id, 'male'),
        GraphFixture.partner(mother.id, focusFamily.id, 'female'),
        GraphFixture.child(focusFamily.id, focus.id),
        GraphFixture.partner(father.id, siblingFamily.id, 'male'),
        GraphFixture.partner(mother.id, siblingFamily.id, 'female'),
        GraphFixture.child(siblingFamily.id, sibling.id),
      ],
      [
        GraphFixture.component(
          'component:separate-siblings',
          nodes.map(({ id }) => id),
          [father.id, mother.id],
          0,
          1,
        ),
      ],
    );

    const layout = new KinshipGraphLayoutEngine().layout({
      graph,
      focusId: focus.individualId,
      depth: 0,
    });
    const occurrenceIds = [
      ...layout.individuals.map(({ occurrenceId }) => occurrenceId),
      ...layout.families.map(({ occurrenceId }) => occurrenceId),
    ];
    const adjacentOccurrenceIds = new Map(occurrenceIds.map((occurrenceId) => [occurrenceId, [] as string[]]));
    layout.edges.forEach(({ sourceOccurrenceId, targetOccurrenceId }) => {
      adjacentOccurrenceIds.get(sourceOccurrenceId)?.push(targetOccurrenceId);
      adjacentOccurrenceIds.get(targetOccurrenceId)?.push(sourceOccurrenceId);
    });
    const visited = new Set<string>([layout.individuals.find(({ node }) => node.id === focus.id)!.occurrenceId]);
    const queue = Array.from(visited);
    let queueIndex = 0;
    while (queueIndex < queue.length) {
      const occurrenceId = queue[queueIndex];
      queueIndex += 1;
      if (occurrenceId === undefined) continue;
      (adjacentOccurrenceIds.get(occurrenceId) ?? []).forEach((neighborId) => {
        if (!visited.has(neighborId)) {
          visited.add(neighborId);
          queue.push(neighborId);
        }
      });
    }

    expect(
      layout.individuals
        .filter(({ node }) => node.id === father.id || node.id === mother.id)
        .map(({ relation, generationOffset }) => [relation, generationOffset]),
    ).toEqual([
      ['ancestor', -1],
      ['ancestor', -1],
    ]);
    expect(layout.individuals.find(({ node }) => node.id === sibling.id)).toEqual(
      expect.objectContaining({ relation: 'sibling', generationOffset: 0 }),
    );
    expect(layout.families.map(({ node }) => node.id).sort()).toEqual([focusFamily.id, siblingFamily.id]);
    expect(visited).toEqual(new Set(occurrenceIds));
  });

  test('includes direct partners as zero-hop context and keeps childless pair topology', () => {
    const layout = new KinshipGraphLayoutEngine().layout({
      graph: PAIR_GRAPH,
      focusId: 'pair-a',
      depth: 0,
    });

    expect(layout.individuals.map(({ node }) => node.individualId).sort()).toEqual(['pair-a', 'pair-b']);
    expect(layout.individuals.find(({ node }) => node.individualId === 'pair-b')).toEqual(
      expect.objectContaining({ relation: 'partner', generationOffset: 0 }),
    );
    expect(layout.families).toEqual([
      expect.objectContaining({
        node: PAIR_FAMILY,
        partnerNodeIds: ['i:pair-a', 'i:pair-b'],
        childNodeIds: [],
      }),
    ]);
    expect(layout.edges).toHaveLength(2);
    expect(new Set(layout.individuals.map(({ y }) => y)).size).toBe(1);
  });

  test('expands partners once from the biological snapshot and honors includePartners false', () => {
    const focus = GraphFixture.individual('lateral-focus', 0, { gender: 'male' });
    const firstPartner = GraphFixture.individual('lateral-first', 0, { gender: 'female' });
    const secondPartner = GraphFixture.individual('lateral-second', 0, { gender: 'male' });
    const firstFamily = GraphFixture.family('f:lateral-first', 0, { origin: 'pair', pairIds: ['pair:first'] });
    const secondFamily = GraphFixture.family('f:lateral-second', 0, { origin: 'pair', pairIds: ['pair:second'] });
    const nodes = [focus, firstPartner, secondPartner, firstFamily, secondFamily];
    const graph = GraphFixture.graph(
      nodes,
      [
        GraphFixture.partner(focus.id, firstFamily.id, 'male'),
        GraphFixture.partner(firstPartner.id, firstFamily.id, 'female'),
        GraphFixture.partner(secondPartner.id, secondFamily.id, 'male'),
        GraphFixture.partner(firstPartner.id, secondFamily.id, 'female'),
      ],
      [
        GraphFixture.component(
          'component:lateral',
          nodes.map(({ id }) => id),
          [focus.id, firstPartner.id, secondPartner.id],
        ),
      ],
    );

    const expanded = new KinshipGraphLayoutEngine().layout({ graph, focusId: focus.individualId, depth: 0 });
    expect(expanded.individuals.map(({ node }) => node.individualId).sort()).toEqual([
      'lateral-first',
      'lateral-focus',
    ]);
    expect(expanded.families.map(({ node }) => node.id)).toEqual([firstFamily.id]);

    const disabled = new KinshipGraphLayoutEngine().layout({
      graph,
      focusId: focus.individualId,
      depth: 0,
      includePartners: false,
    });
    expect(disabled.individuals.map(({ node }) => node.individualId)).toEqual(['lateral-focus']);
    expect(disabled.families).toEqual([]);
  });

  test('does not bypass includePartners through a descendant co-parent', () => {
    const focus = GraphFixture.individual('co-parent-focus', 0, { gender: 'male' });
    const coParent = GraphFixture.individual('co-parent-direct', 0, { gender: 'female' });
    const otherPartner = GraphFixture.individual('co-parent-other', 0, { gender: 'male' });
    const child = GraphFixture.individual('co-parent-child', 1);
    const childFamily = GraphFixture.family('f:co-parent-child');
    const otherFamily = GraphFixture.family('f:co-parent-other', 0, {
      origin: 'pair',
      pairIds: ['pair:co-parent-other'],
    });
    const nodes = [focus, coParent, otherPartner, child, childFamily, otherFamily];
    const graph = GraphFixture.graph(
      nodes,
      [
        GraphFixture.partner(focus.id, childFamily.id, 'male'),
        GraphFixture.partner(coParent.id, childFamily.id, 'female'),
        GraphFixture.child(childFamily.id, child.id),
        GraphFixture.partner(otherPartner.id, otherFamily.id, 'male'),
        GraphFixture.partner(coParent.id, otherFamily.id, 'female'),
      ],
      [
        GraphFixture.component(
          'component:co-parent',
          nodes.map(({ id }) => id),
          [focus.id, coParent.id, otherPartner.id],
          0,
          1,
        ),
      ],
    );

    const withoutPartners = new KinshipGraphLayoutEngine().layout({
      graph,
      focusId: focus.individualId,
      depth: 1,
      includePartners: false,
      includeSiblings: false,
    });
    expect(withoutPartners.individuals.map(({ node }) => node.individualId).sort()).toEqual([
      child.individualId,
      focus.individualId,
    ]);

    const withPartners = new KinshipGraphLayoutEngine().layout({
      graph,
      focusId: focus.individualId,
      depth: 1,
      includeSiblings: false,
    });
    expect(withPartners.individuals.map(({ node }) => node.individualId).sort()).toEqual([
      child.individualId,
      coParent.individualId,
      focus.individualId,
    ]);
    expect(withPartners.individuals.some(({ node }) => node.id === otherPartner.id)).toBe(false);
    expect(withPartners.families.some(({ node }) => node.id === otherFamily.id)).toBe(false);
  });

  test('does not select a one-known-parent family as partner context when no other partner exists', () => {
    const layout = new KinshipGraphLayoutEngine().layout({
      graph: ONE_PARENT_GRAPH,
      focusId: ONE_PARENT.individualId,
      depth: 0,
      includeSiblings: false,
    });

    expect(layout.individuals.map(({ node }) => node.individualId)).toEqual([ONE_PARENT.individualId]);
    expect(layout.families).toEqual([]);
    expect(layout.edges).toEqual([]);
  });

  test('keeps one-parent family junctions without inventing an individual', () => {
    const layout = new KinshipGraphLayoutEngine().layout({ graph: ONE_PARENT_GRAPH });

    expect(layout.individuals.map(({ node }) => node.individualId).sort()).toEqual(['one-parent', 'one-parent-child']);
    expect(layout.families).toEqual([
      expect.objectContaining({
        node: expect.objectContaining({ missingParentRoles: ['mother'] }),
        partnerNodeIds: [ONE_PARENT.id],
        childNodeIds: [ONE_PARENT_CHILD.id],
      }),
    ]);
    expect(layout.edges.map(({ edge }) => edge.id).sort()).toEqual(ONE_PARENT_GRAPH.edges.map(({ id }) => id).sort());
  });

  test('keeps one canonical individual and a separate junction for every partner family', () => {
    const layout = new KinshipGraphLayoutEngine().layout({ graph: MULTI_PARTNER_GRAPH });
    const shared = layout.individuals.filter(({ node }) => node.individualId === 'shared');
    const partnerRows = ['shared', 'partner-a', 'partner-b'].map(
      (id) => layout.individuals.find(({ node }) => node.individualId === id)?.y,
    );
    const sharedX = shared[0]?.x;
    const partnerXs = ['partner-a', 'partner-b'].map(
      (id) => layout.individuals.find(({ node }) => node.individualId === id)?.x ?? Number.NaN,
    );

    expect(shared).toHaveLength(1);
    expect(layout.families.map(({ node }) => node.id).sort()).toEqual(['f:shared-a', 'f:shared-b']);
    expect(new Set(partnerRows).size).toBe(1);
    expect(sharedX).toBeGreaterThan(Math.min(...partnerXs));
    expect(sharedX).toBeLessThan(Math.max(...partnerXs));
    layout.families.forEach((family) => {
      const partnerXs = family.partnerNodeIds.map(
        (nodeId) => layout.individuals.find(({ node }) => node.id === nodeId)!.x,
      );
      expect(family.x).toBe(partnerXs.reduce((sum, x) => sum + x, 0) / partnerXs.length);
    });
  });

  test('represents pedigree collapse by converging routes on one canonical ancestor', () => {
    const layout = new KinshipGraphLayoutEngine().layout({ graph: COLLAPSE_GRAPH });
    const sharedAncestors = layout.individuals.filter(({ node }) => node.individualId === 'shared-ancestor');
    const sharedPartnerEdges = layout.edges.filter(
      ({ edge }) => edge.kind === 'partner' && edge.sourceNodeId === 'i:shared-ancestor',
    );

    expect(sharedAncestors).toHaveLength(1);
    expect(sharedPartnerEdges.map(({ edge }) => edge.targetNodeId).sort()).toEqual(['f:ancestor-a', 'f:ancestor-b']);
    expect(layout.individuals).toHaveLength(COLLAPSE_INDIVIDUALS.length);
    expect(layout.edges).toHaveLength(COLLAPSE_EDGES.length);
  });

  test('stacks disconnected components deterministically without overlapping their bounds', () => {
    const first = GraphFixture.individual('component-first');
    const second = GraphFixture.individual('component-second');
    const graph = GraphFixture.graph(
      [second, first],
      [],
      [
        GraphFixture.component('component:z', [second.id], [second.id]),
        GraphFixture.component('component:a', [first.id], [first.id]),
      ],
    );
    const layout = new KinshipGraphLayoutEngine().layout({ graph });
    const [top, bottom] = layout.components;

    expect(layout.components.map(({ sourceComponentId }) => sourceComponentId)).toEqual(['component:a', 'component:z']);
    expect(top).toBeDefined();
    expect(bottom).toBeDefined();
    expect(top!.y + top!.height).toBeLessThan(bottom!.y);
    expect(layout.height).toBe(bottom!.y + bottom!.height);
  });

  test('contains the final component exactly with fractional packing geometry', () => {
    const individuals = ['fractional-a', 'fractional-b', 'fractional-c'].map((id) => GraphFixture.individual(id));
    const graph = GraphFixture.graph(
      individuals,
      [],
      individuals.map((individual) =>
        GraphFixture.component(`component:${individual.individualId}`, [individual.id], [individual.id]),
      ),
    );
    const layout = new KinshipGraphLayoutEngine({
      nodeWidth: 1,
      nodeHeight: 1,
      horizontalGap: 0.1,
      generationGap: 0.1,
      componentGap: 0.1,
      padding: 0.1,
    }).layout({ graph });
    const lastComponent = layout.components[layout.components.length - 1]!;

    expect(lastComponent.y + lastComponent.height).toBe(layout.height);
    layout.components.forEach((component) => {
      expect(component.y + component.height).toBeLessThanOrEqual(layout.height);
    });
  });

  test('preserves unresolved individuals as renderable canonical nodes', () => {
    const unresolved = GraphFixture.individual('unresolved', 0, { resolution: 'unresolved' });
    const graph = GraphFixture.graph(
      [unresolved],
      [],
      [GraphFixture.component('component:unresolved', [unresolved.id], [unresolved.id])],
    );
    const layout = new KinshipGraphLayoutEngine().layout({ graph });

    expect(layout.individuals).toEqual([
      expect.objectContaining({
        node: expect.objectContaining({
          individualId: 'unresolved',
          resolution: 'unresolved',
        }),
      }),
    ]);
  });

  test('is byte-for-byte deterministic when graph collections are shuffled', () => {
    const shuffled = GraphFixture.graph(
      COLLAPSE_GRAPH.nodes.slice().reverse(),
      COLLAPSE_GRAPH.edges.slice().reverse(),
      COLLAPSE_GRAPH.components
        .slice()
        .reverse()
        .map((component) => ({
          ...component,
          nodeIds: component.nodeIds.slice().reverse(),
          rootNodeIds: component.rootNodeIds.slice().reverse(),
        })),
    );
    const engine = new KinshipGraphLayoutEngine();

    expect(engine.layout({ graph: shuffled })).toEqual(engine.layout({ graph: COLLAPSE_GRAPH }));
  });

  test('produces finite geometry, non-overlapping cards, contained bounds, and one route per semantic edge', () => {
    const layout = new KinshipGraphLayoutEngine().layout({ graph: COLLAPSE_GRAPH });
    const occurrenceIds = new Set([
      ...layout.individuals.map(({ occurrenceId }) => occurrenceId),
      ...layout.families.map(({ occurrenceId }) => occurrenceId),
    ]);
    const numericValues = [
      layout.width,
      layout.height,
      ...layout.individuals.flatMap(({ x, y, width, height }) => [x, y, width, height]),
      ...layout.families.flatMap(({ x, y }) => [x, y]),
      ...layout.edges.flatMap(({ points }) => points.flatMap(({ x, y }) => [x, y])),
      ...layout.components.flatMap(({ x, y, width, height }) => [x, y, width, height]),
    ];

    expect(numericValues.every(Number.isFinite)).toBe(true);
    expect(layout.width).toBeGreaterThan(0);
    expect(layout.height).toBeGreaterThan(0);
    layout.individuals.forEach((left, index) => {
      expect(left.x - left.width / 2).toBeGreaterThanOrEqual(0);
      expect(left.y - left.height / 2).toBeGreaterThanOrEqual(0);
      expect(left.x + left.width / 2).toBeLessThanOrEqual(layout.width);
      expect(left.y + left.height / 2).toBeLessThanOrEqual(layout.height);
      layout.individuals.slice(index + 1).forEach((right) => {
        const separated =
          Math.abs(left.x - right.x) >= (left.width + right.width) / 2 ||
          Math.abs(left.y - right.y) >= (left.height + right.height) / 2;
        expect(separated).toBe(true);
      });
    });
    layout.families.forEach((family) => {
      const minimumX = family.x - (family.node.missingParentRoles.includes('father') ? 40 : 4);
      const maximumX = family.x + (family.node.missingParentRoles.includes('mother') ? 40 : 4);
      expect(minimumX).toBeGreaterThanOrEqual(0);
      expect(maximumX).toBeLessThanOrEqual(layout.width);
      expect(family.y - 4).toBeGreaterThanOrEqual(0);
      expect(family.y + 4).toBeLessThanOrEqual(layout.height);
    });
    layout.components.forEach((component) => {
      expect(component.x).toBeGreaterThanOrEqual(0);
      expect(component.y).toBeGreaterThanOrEqual(0);
      expect(component.x + component.width).toBeLessThanOrEqual(layout.width);
      expect(component.y + component.height).toBeLessThanOrEqual(layout.height);
    });
    expect(layout.edges.map(({ edge }) => edge.id).sort()).toEqual(COLLAPSE_GRAPH.edges.map(({ id }) => id).sort());
    expect(new Set(layout.edges.map(({ occurrenceId }) => occurrenceId)).size).toBe(layout.edges.length);
    layout.edges.forEach((edge) => {
      expect(occurrenceIds.has(edge.sourceOccurrenceId)).toBe(true);
      expect(occurrenceIds.has(edge.targetOccurrenceId)).toBe(true);
      expect(edge.points.length).toBeGreaterThan(0);
      expect(edge.path.startsWith('M ')).toBe(true);
      expect(edge.path).not.toMatch(/NaN|Infinity/);
      edge.points.forEach(({ x, y }) => {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(layout.width);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(layout.height);
      });
    });
  });

  test('keeps hidden-parent sibling families in contiguous blocks with disjoint buses', () => {
    const parents = [
      GraphFixture.individual('block-father', 0, { gender: 'male' }),
      GraphFixture.individual('block-mother', 0, { gender: 'female' }),
      GraphFixture.individual('block-other-father', 0, { gender: 'male' }),
      GraphFixture.individual('block-other-mother', 0, { gender: 'female' }),
    ];
    const children = ['a', 'b', 'c', 'd', 'e'].map((id) => GraphFixture.individual(id, 1));
    const families = [
      GraphFixture.family('f:block-a'),
      GraphFixture.family('f:block-focus'),
      GraphFixture.family('f:block-b'),
    ];
    const edges = [
      GraphFixture.partner(parents[0]!.id, families[0]!.id, 'male'),
      GraphFixture.partner(parents[3]!.id, families[0]!.id, 'female'),
      GraphFixture.child(families[0]!.id, children[0]!.id),
      GraphFixture.child(families[0]!.id, children[3]!.id),
      GraphFixture.partner(parents[0]!.id, families[1]!.id, 'male'),
      GraphFixture.partner(parents[1]!.id, families[1]!.id, 'female'),
      GraphFixture.child(families[1]!.id, children[2]!.id),
      GraphFixture.partner(parents[2]!.id, families[2]!.id, 'male'),
      GraphFixture.partner(parents[1]!.id, families[2]!.id, 'female'),
      GraphFixture.child(families[2]!.id, children[1]!.id),
      GraphFixture.child(families[2]!.id, children[4]!.id),
    ];
    const nodes = [...parents, ...children, ...families];
    const graph = GraphFixture.graph(nodes, edges, [
      GraphFixture.component(
        'component:hidden-blocks',
        nodes.map(({ id }) => id),
        parents.map(({ id }) => id),
        0,
        1,
      ),
    ]);
    const layout = new KinshipGraphLayoutEngine().layout({
      graph,
      focusId: 'c',
      depth: 0,
      includePartners: false,
    });
    const spatialOrder = layout.individuals
      .slice()
      .sort((left, right) => left.x - right.x)
      .map(({ node }) => node.id);
    const spatialIndex = new Map(spatialOrder.map((nodeId, index) => [nodeId, index] as const));

    layout.families.forEach((family) => {
      const indices = family.childNodeIds
        .map((nodeId) => spatialIndex.get(nodeId) ?? -1)
        .sort((left, right) => left - right);
      expect((indices[indices.length - 1] ?? 0) - (indices[0] ?? 0)).toBe(indices.length - 1);
    });
    const busIntervals = layout.families.map((family) => {
      const childEdges = layout.edges.filter(
        ({ edge }) => edge.kind === 'child' && edge.sourceNodeId === family.node.id,
      );
      const busY = childEdges[0]?.points[1]?.y;
      const xs = childEdges.flatMap(({ points }) => [points[1]?.x ?? family.x, points[2]?.x ?? family.x]);
      return {
        id: family.node.id,
        y: busY,
        minimumX: Math.min(...xs),
        maximumX: Math.max(...xs),
      };
    });
    busIntervals.forEach((left, index) => {
      busIntervals.slice(index + 1).forEach((right) => {
        if (left.y !== right.y) return;
        expect(left.maximumX < right.minimumX || right.maximumX < left.minimumX).toBe(true);
      });
    });
  });

  test('places a single-parent junction and missing-role stub outside the card and inside component bounds', () => {
    const layout = new KinshipGraphLayoutEngine().layout({
      graph: ONE_PARENT_GRAPH,
      focusId: ONE_PARENT.individualId,
    });
    const parent = layout.individuals.find(({ node }) => node.id === ONE_PARENT.id);
    const family = layout.families[0];
    const partnerEdge = layout.edges.find(({ edge }) => edge.kind === 'partner');

    expect(parent).toBeDefined();
    expect(family).toBeDefined();
    expect(partnerEdge).toBeDefined();
    expect(family!.x - 4).toBeGreaterThanOrEqual(parent!.x + parent!.width / 2 + 2);
    expect(family!.x + 42).toBeLessThanOrEqual(layout.width);
    expect(partnerEdge!.points.length).toBeGreaterThan(1);
    partnerEdge!.points.forEach(({ x, y }) => {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(layout.width);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(layout.height);
    });
  });

  test('routes multiple unknown co-parents from one known parent on distinct lanes', () => {
    const parent = GraphFixture.individual('single-lanes-parent', 0, { gender: 'male' });
    const children = ['a', 'b', 'c'].map((id) => GraphFixture.individual(`single-lanes-${id}`, 1));
    const families = children.map((child) =>
      GraphFixture.family(`f:${child.individualId}`, 0, { missingParentRoles: ['mother'] }),
    );
    const edges = families.flatMap((family, index) => [
      GraphFixture.partner(parent.id, family.id, 'male'),
      GraphFixture.child(family.id, children[index]!.id),
    ]);
    const nodes = [parent, ...children, ...families];
    const graph = GraphFixture.graph(nodes, edges, [
      GraphFixture.component(
        'component:single-lanes',
        nodes.map(({ id }) => id),
        [parent.id],
        0,
        1,
      ),
    ]);
    const layout = new KinshipGraphLayoutEngine({ generationGap: 16 }).layout({ graph });
    const partnerEdges = layout.edges.filter(({ edge }) => edge.kind === 'partner');
    const childEdges = layout.edges.filter(({ edge }) => edge.kind === 'child');

    expect(partnerEdges).toHaveLength(families.length);
    expect(new Set(partnerEdges.map(({ points }) => points[2]?.y)).size).toBe(families.length);
    expect(new Set(childEdges.map(({ points }) => points[1]?.y)).size).toBe(families.length);
    expect(new Set(layout.families.map(({ x }) => x)).size).toBe(families.length);
    partnerEdges.forEach((edge) => {
      expect(edge.points).toHaveLength(4);
      edge.points.forEach(({ x, y }) => {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(layout.width);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(layout.height);
      });
    });
    childEdges.forEach((left, leftIndex) => {
      left.points.slice(1).forEach((point, pointIndex) => {
        const previous = left.points[pointIndex]!;
        childEdges.slice(leftIndex + 1).forEach((right) => {
          right.points.slice(1).forEach((otherPoint, otherPointIndex) => {
            const otherPrevious = right.points[otherPointIndex]!;
            const crosses =
              (previous.y === point.y &&
                otherPrevious.x === otherPoint.x &&
                otherPrevious.x > Math.min(previous.x, point.x) &&
                otherPrevious.x < Math.max(previous.x, point.x) &&
                previous.y > Math.min(otherPrevious.y, otherPoint.y) &&
                previous.y < Math.max(otherPrevious.y, otherPoint.y)) ||
              (previous.x === point.x &&
                otherPrevious.y === otherPoint.y &&
                otherPrevious.y > Math.min(previous.y, point.y) &&
                otherPrevious.y < Math.max(previous.y, point.y) &&
                previous.x > Math.min(otherPrevious.x, otherPoint.x) &&
                previous.x < Math.max(otherPrevious.x, otherPoint.x));
            expect(crosses).toBe(false);
          });
        });
      });
    });
  });

  test('keeps unrelated child-family routes from sharing visible collinear segments', () => {
    const roots = [
      GraphFixture.individual('route-root-0', 0, { gender: 'male' }),
      GraphFixture.individual('route-root-1', 0, { gender: 'female' }),
      GraphFixture.individual('route-root-2', 0, { gender: 'male' }),
      GraphFixture.individual('route-root-3', 0, { gender: 'female' }),
    ];
    const children = ['route-child-0', 'route-child-1', 'route-child-2'].map((id) => GraphFixture.individual(id, 1));
    const relations = [
      { father: roots[0]!, mother: roots[1]!, child: children[0]! },
      { father: roots[0]!, mother: roots[3]!, child: children[1]! },
      { father: roots[2]!, mother: roots[1]!, child: children[2]! },
    ].map((relation, index) => ({
      ...relation,
      family: GraphFixture.family(`f:route-overlap-${index}`),
    }));
    const families = relations.map(({ family }) => family);
    const edges = relations.flatMap(({ father, mother, child, family }) => [
      GraphFixture.partner(father.id, family.id, 'male'),
      GraphFixture.partner(mother.id, family.id, 'female'),
      GraphFixture.child(family.id, child.id),
    ]);
    const nodes = [...roots, ...children, ...families];
    const component = GraphFixture.component(
      'component:route-overlap',
      nodes.map(({ id }) => id),
      roots.map(({ id }) => id),
      0,
      1,
    );
    const graph = GraphFixture.graph(nodes, edges, [component]);
    const layout = new KinshipGraphLayoutEngine().layout({ graph });
    const childEdges = layout.edges.filter(({ edge }) => edge.kind === 'child');
    const memberIdsByFamilyId = new Map(
      layout.families.map((family) => [family.node.id, new Set([...family.partnerNodeIds, ...family.childNodeIds])]),
    );

    childEdges.forEach((left, leftIndex) => {
      left.points.slice(1).forEach((point, pointIndex) => {
        const previous = left.points[pointIndex]!;
        childEdges
          .slice(leftIndex + 1)
          .filter((right) => {
            if (right.edge.sourceNodeId === left.edge.sourceNodeId) return false;
            const leftMemberIds = memberIdsByFamilyId.get(left.edge.sourceNodeId) ?? new Set();
            const rightMemberIds = memberIdsByFamilyId.get(right.edge.sourceNodeId) ?? new Set();
            return !Array.from(leftMemberIds).some((nodeId) => rightMemberIds.has(nodeId));
          })
          .forEach((right) => {
            right.points.slice(1).forEach((otherPoint, otherPointIndex) => {
              const otherPrevious = right.points[otherPointIndex]!;
              const verticalOverlap =
                previous.x === point.x &&
                otherPrevious.x === otherPoint.x &&
                previous.x === otherPrevious.x &&
                Math.max(Math.min(previous.y, point.y), Math.min(otherPrevious.y, otherPoint.y)) <
                  Math.min(Math.max(previous.y, point.y), Math.max(otherPrevious.y, otherPoint.y));
              const horizontalOverlap =
                previous.y === point.y &&
                otherPrevious.y === otherPoint.y &&
                previous.y === otherPrevious.y &&
                Math.max(Math.min(previous.x, point.x), Math.min(otherPrevious.x, otherPoint.x)) <
                  Math.min(Math.max(previous.x, point.x), Math.max(otherPrevious.x, otherPoint.x));
              expect(verticalOverlap || horizontalOverlap).toBe(false);
            });
          });
      });
    });
    expect(childEdges.every(({ points }) => points.length === 4)).toBe(true);

    const shuffled = GraphFixture.graph(nodes.slice().reverse(), edges.slice().reverse(), [
      {
        ...component,
        nodeIds: component.nodeIds.slice().reverse(),
        rootNodeIds: component.rootNodeIds.slice().reverse(),
      },
    ]);
    expect(new KinshipGraphLayoutEngine().layout({ graph: shuffled })).toEqual(layout);
  });

  test('detours one target leg when unrelated child-route precedence forms a cycle', () => {
    const males = ['cycle-m0', 'cycle-m1', 'cycle-m2'].map((id) => GraphFixture.individual(id, 0, { gender: 'male' }));
    const females = ['cycle-w0', 'cycle-w1'].map((id) => GraphFixture.individual(id, 0, { gender: 'female' }));
    const children = ['cycle-c0', 'cycle-c1', 'cycle-c2', 'cycle-c3'].map((id) => GraphFixture.individual(id, 1));
    const relations = [
      { father: males[0]!, mother: females[0]!, child: children[0]! },
      { father: males[0]!, mother: females[1]!, child: children[1]! },
      { father: males[1]!, mother: females[1]!, child: children[2]! },
      { father: males[2]!, mother: females[0]!, child: children[3]! },
    ].map((relation, index) => ({
      ...relation,
      family: GraphFixture.family(`f:route-cycle-${index}`),
    }));
    const families = relations.map(({ family }) => family);
    const edges = relations.flatMap(({ father, mother, child, family }) => [
      GraphFixture.partner(father.id, family.id, 'male'),
      GraphFixture.partner(mother.id, family.id, 'female'),
      GraphFixture.child(family.id, child.id),
    ]);
    const nodes = [...males, ...females, ...children, ...families];
    const component = GraphFixture.component(
      'component:route-cycle',
      nodes.map(({ id }) => id),
      [...males, ...females].map(({ id }) => id),
      0,
      1,
    );
    const graph = GraphFixture.graph(nodes, edges, [component]);
    const layout = new KinshipGraphLayoutEngine().layout({ graph });
    const childEdges = layout.edges.filter(({ edge }) => edge.kind === 'child');
    const memberIdsByFamilyId = new Map(
      layout.families.map((family) => [family.node.id, new Set([...family.partnerNodeIds, ...family.childNodeIds])]),
    );

    expect(childEdges.filter(({ points }) => points.length === 5)).toHaveLength(1);
    childEdges.forEach((left, leftIndex) => {
      left.points.slice(1).forEach((point, pointIndex) => {
        const previous = left.points[pointIndex]!;
        childEdges
          .slice(leftIndex + 1)
          .filter((right) => {
            const leftMemberIds = memberIdsByFamilyId.get(left.edge.sourceNodeId) ?? new Set();
            const rightMemberIds = memberIdsByFamilyId.get(right.edge.sourceNodeId) ?? new Set();
            return !Array.from(leftMemberIds).some((nodeId) => rightMemberIds.has(nodeId));
          })
          .forEach((right) => {
            right.points.slice(1).forEach((otherPoint, otherPointIndex) => {
              const otherPrevious = right.points[otherPointIndex]!;
              const verticalOverlap =
                previous.x === point.x &&
                otherPrevious.x === otherPoint.x &&
                previous.x === otherPrevious.x &&
                Math.max(Math.min(previous.y, point.y), Math.min(otherPrevious.y, otherPoint.y)) <
                  Math.min(Math.max(previous.y, point.y), Math.max(otherPrevious.y, otherPoint.y));
              const horizontalOverlap =
                previous.y === point.y &&
                otherPrevious.y === otherPoint.y &&
                previous.y === otherPrevious.y &&
                Math.max(Math.min(previous.x, point.x), Math.min(otherPrevious.x, otherPoint.x)) <
                  Math.min(Math.max(previous.x, point.x), Math.max(otherPrevious.x, otherPoint.x));
              expect(verticalOverlap || horizontalOverlap).toBe(false);
            });
          });
      });
    });

    const shuffled = GraphFixture.graph(nodes.slice().reverse(), edges.slice().reverse(), [
      {
        ...component,
        nodeIds: component.nodeIds.slice().reverse(),
        rootNodeIds: component.rootNodeIds.slice().reverse(),
      },
    ]);
    expect(new KinshipGraphLayoutEngine().layout({ graph: shuffled })).toEqual(layout);
  });

  test('keeps an unrelated ancestry route from crossing a single-parent partner corridor', () => {
    const sharedRoot = GraphFixture.individual('shared-root', 0, {
      nodeId: 'individual:"shared-root"',
      gender: 'male',
    });
    const rootA = GraphFixture.individual('root-a', 0, {
      nodeId: 'individual:"root-a"',
      gender: 'female',
    });
    const rootB = GraphFixture.individual('root-b', 0, {
      nodeId: 'individual:"root-b"',
      gender: 'female',
    });
    const parentA = GraphFixture.individual('parent-a', 1, {
      nodeId: 'individual:"parent-a"',
      gender: 'male',
    });
    const parentB = GraphFixture.individual('parent-b', 1, {
      nodeId: 'individual:"parent-b"',
      gender: 'female',
    });
    const oneParentChild = GraphFixture.individual('one-parent-sibling', 2, {
      nodeId: 'individual:"one-parent-sibling"',
    });
    const rootFamilyA = GraphFixture.family('family:["partners","root-a","shared-root"]');
    const rootFamilyB = GraphFixture.family('family:["partners","root-b","shared-root"]');
    const oneParentFamily = GraphFixture.family(
      'family:["single-parent","father","parent-a","one-parent-sibling"]',
      1,
      {
        missingParentRoles: ['mother'],
      },
    );
    const nodes = [
      sharedRoot,
      rootA,
      rootB,
      parentA,
      parentB,
      oneParentChild,
      rootFamilyA,
      rootFamilyB,
      oneParentFamily,
    ];
    const edges = [
      GraphFixture.partner(sharedRoot.id, rootFamilyA.id, 'male'),
      GraphFixture.partner(rootA.id, rootFamilyA.id, 'female'),
      GraphFixture.child(rootFamilyA.id, parentA.id),
      GraphFixture.partner(sharedRoot.id, rootFamilyB.id, 'male'),
      GraphFixture.partner(rootB.id, rootFamilyB.id, 'female'),
      GraphFixture.child(rootFamilyB.id, parentB.id),
      GraphFixture.partner(parentA.id, oneParentFamily.id, 'male'),
      GraphFixture.child(oneParentFamily.id, oneParentChild.id),
    ];
    const component = GraphFixture.component(
      'component:"family:[\\"partners\\",\\"root-a\\",\\"shared-root\\"]"',
      nodes.map(({ id }) => id),
      [sharedRoot.id, rootA.id, rootB.id],
      0,
      2,
    );
    const graph = GraphFixture.graph(nodes, edges, [component]);
    const layout = new KinshipGraphLayoutEngine().layout({ graph });
    const ancestry = layout.edges.find(({ edge }) => edge.kind === 'child' && edge.sourceNodeId === rootFamilyB.id)!;
    const partner = layout.edges.find(
      ({ edge }) => edge.kind === 'partner' && edge.targetNodeId === oneParentFamily.id,
    )!;
    const renderedFamily = layout.families.find(({ node }) => node.id === oneParentFamily.id)!;
    const renderedParentB = layout.individuals.find(({ node }) => node.id === parentB.id)!;

    expect(renderedFamily.x + 40 + 2).toBeLessThanOrEqual(renderedParentB.x - renderedParentB.width / 2);

    ancestry.points.slice(1).forEach((point, pointIndex) => {
      const previous = ancestry.points[pointIndex]!;
      partner.points.slice(1).forEach((otherPoint, otherPointIndex) => {
        const otherPrevious = partner.points[otherPointIndex]!;
        const crosses =
          (previous.y === point.y &&
            otherPrevious.x === otherPoint.x &&
            otherPrevious.x > Math.min(previous.x, point.x) &&
            otherPrevious.x < Math.max(previous.x, point.x) &&
            previous.y > Math.min(otherPrevious.y, otherPoint.y) &&
            previous.y < Math.max(otherPrevious.y, otherPoint.y)) ||
          (previous.x === point.x &&
            otherPrevious.y === otherPoint.y &&
            otherPrevious.y > Math.min(previous.y, point.y) &&
            otherPrevious.y < Math.max(previous.y, point.y) &&
            previous.x > Math.min(otherPrevious.x, otherPoint.x) &&
            previous.x < Math.max(otherPrevious.x, otherPoint.x));
        const verticalOverlap =
          previous.x === point.x &&
          otherPrevious.x === otherPoint.x &&
          previous.x === otherPrevious.x &&
          Math.max(Math.min(previous.y, point.y), Math.min(otherPrevious.y, otherPoint.y)) <
            Math.min(Math.max(previous.y, point.y), Math.max(otherPrevious.y, otherPoint.y));
        const horizontalOverlap =
          previous.y === point.y &&
          otherPrevious.y === otherPoint.y &&
          previous.y === otherPrevious.y &&
          Math.max(Math.min(previous.x, point.x), Math.min(otherPrevious.x, otherPoint.x)) <
            Math.min(Math.max(previous.x, point.x), Math.max(otherPrevious.x, otherPoint.x));
        expect(crosses || verticalOverlap || horizontalOverlap).toBe(false);
      });
    });

    const shuffled = GraphFixture.graph(nodes.slice().reverse(), edges.slice().reverse(), [
      {
        ...component,
        nodeIds: component.nodeIds.slice().reverse(),
        rootNodeIds: component.rootNodeIds.slice().reverse(),
      },
    ]);
    expect(new KinshipGraphLayoutEngine().layout({ graph: shuffled })).toEqual(layout);
  });

  test('routes a safe single-parent partner directly without merging into incoming ancestry', () => {
    const grandfather = GraphFixture.individual('direct-grandfather', 0, { gender: 'male' });
    const grandmother = GraphFixture.individual('direct-grandmother', 0, { gender: 'female' });
    const parent = GraphFixture.individual('direct-parent', 1, { gender: 'male' });
    const child = GraphFixture.individual('direct-child', 2);
    const grandparentFamily = GraphFixture.family('f:direct-grandparents');
    const singleParentFamily = GraphFixture.family('f:direct-single-parent', 1, {
      missingParentRoles: ['mother'],
    });
    const nodes = [grandfather, grandmother, parent, child, grandparentFamily, singleParentFamily];
    const edges = [
      GraphFixture.partner(grandfather.id, grandparentFamily.id, 'male'),
      GraphFixture.partner(grandmother.id, grandparentFamily.id, 'female'),
      GraphFixture.child(grandparentFamily.id, parent.id),
      GraphFixture.partner(parent.id, singleParentFamily.id, 'male'),
      GraphFixture.child(singleParentFamily.id, child.id),
    ];
    const graph = GraphFixture.graph(nodes, edges, [
      GraphFixture.component(
        'component:direct-single-parent',
        nodes.map(({ id }) => id),
        [grandfather.id, grandmother.id],
        0,
        2,
      ),
    ]);
    const layout = new KinshipGraphLayoutEngine().layout({ graph });
    const renderedParent = layout.individuals.find(({ node }) => node.id === parent.id)!;
    const renderedFamily = layout.families.find(({ node }) => node.id === singleParentFamily.id)!;
    const incoming = layout.edges.find(({ edge }) => edge.kind === 'child' && edge.targetNodeId === parent.id)!;
    const outgoing = layout.edges.find(
      ({ edge }) => edge.kind === 'partner' && edge.targetNodeId === singleParentFamily.id,
    )!;

    expect(outgoing.points).toEqual([
      { x: renderedParent.x, y: renderedParent.y },
      { x: renderedFamily.x, y: renderedFamily.y },
    ]);
    incoming.points.slice(1).forEach((point, pointIndex) => {
      const previous = incoming.points[pointIndex]!;
      outgoing.points.slice(1).forEach((otherPoint, otherPointIndex) => {
        const otherPrevious = outgoing.points[otherPointIndex]!;
        const verticalOverlap =
          previous.x === point.x &&
          otherPrevious.x === otherPoint.x &&
          previous.x === otherPrevious.x &&
          Math.max(Math.min(previous.y, point.y), Math.min(otherPrevious.y, otherPoint.y)) <
            Math.min(Math.max(previous.y, point.y), Math.max(otherPrevious.y, otherPoint.y));
        const horizontalOverlap =
          previous.y === point.y &&
          otherPrevious.y === otherPoint.y &&
          previous.y === otherPrevious.y &&
          Math.max(Math.min(previous.x, point.x), Math.min(otherPrevious.x, otherPoint.x)) <
            Math.min(Math.max(previous.x, point.x), Math.max(otherPrevious.x, otherPoint.x));
        expect(verticalOverlap || horizontalOverlap).toBe(false);
      });
    });
  });

  test('keeps a single-parent partner on a corridor when another card blocks its direction', () => {
    const parent = GraphFixture.individual('blocked-parent', 0, { gender: 'male' });
    const interveningPartner = GraphFixture.individual('blocked-z-partner', 0, { gender: 'female' });
    const child = GraphFixture.individual('blocked-child', 1);
    const pairFamily = GraphFixture.family('f:blocked-pair', 0, {
      origin: 'pair',
      pairIds: ['pair:blocked'],
    });
    const singleParentFamily = GraphFixture.family('f:blocked-single', 0, {
      missingParentRoles: ['mother'],
    });
    const nodes = [parent, interveningPartner, child, pairFamily, singleParentFamily];
    const edges = [
      GraphFixture.partner(parent.id, pairFamily.id, 'male'),
      GraphFixture.partner(interveningPartner.id, pairFamily.id, 'female'),
      GraphFixture.partner(parent.id, singleParentFamily.id, 'male'),
      GraphFixture.child(singleParentFamily.id, child.id),
    ];
    const graph = GraphFixture.graph(nodes, edges, [
      GraphFixture.component(
        'component:blocked-single',
        nodes.map(({ id }) => id),
        [parent.id, interveningPartner.id],
        0,
        1,
      ),
    ]);
    const layout = new KinshipGraphLayoutEngine().layout({ graph });
    const partnerEdge = layout.edges.find(
      ({ edge }) => edge.kind === 'partner' && edge.targetNodeId === singleParentFamily.id,
    );

    expect(partnerEdge?.points).toHaveLength(4);
  });

  test('keeps opposing single-parent junctions external when their baseline child routes share a card gap', () => {
    const ancestorFather = GraphFixture.individual('shared-gap-father', 0, { gender: 'male' });
    const ancestorMother = GraphFixture.individual('shared-gap-mother', 0, { gender: 'female' });
    const leftParent = GraphFixture.individual('shared-gap-left', 1, { gender: 'male' });
    const rightParent = GraphFixture.individual('shared-gap-right', 1, { gender: 'female' });
    const leftChild = GraphFixture.individual('shared-gap-left-child', 2);
    const rightChild = GraphFixture.individual('shared-gap-right-child', 2);
    const ancestorFamily = GraphFixture.family('f:shared-gap-ancestors');
    const leftFamily = GraphFixture.family('f:shared-gap-a-left', 1, {
      missingParentRoles: ['mother'],
    });
    const rightFamily = GraphFixture.family('f:shared-gap-b-right', 1, {
      missingParentRoles: ['father'],
    });
    const nodes = [
      ancestorFather,
      ancestorMother,
      leftParent,
      rightParent,
      leftChild,
      rightChild,
      ancestorFamily,
      leftFamily,
      rightFamily,
    ];
    const edges = [
      GraphFixture.partner(ancestorFather.id, ancestorFamily.id, 'male'),
      GraphFixture.partner(ancestorMother.id, ancestorFamily.id, 'female'),
      GraphFixture.child(ancestorFamily.id, leftParent.id),
      GraphFixture.child(ancestorFamily.id, rightParent.id),
      GraphFixture.partner(leftParent.id, leftFamily.id, 'male'),
      GraphFixture.child(leftFamily.id, leftChild.id),
      GraphFixture.partner(rightParent.id, rightFamily.id, 'female'),
      GraphFixture.child(rightFamily.id, rightChild.id),
    ];
    const component = GraphFixture.component(
      'component:shared-single-gap',
      nodes.map(({ id }) => id),
      [ancestorFather.id, ancestorMother.id],
      0,
      2,
    );
    const graph = GraphFixture.graph(nodes, edges, [component]);
    const layout = new KinshipGraphLayoutEngine().layout({ graph });
    const singlePartnerEdges = layout.edges
      .filter(
        ({ edge }) =>
          edge.kind === 'partner' && (edge.targetNodeId === leftFamily.id || edge.targetNodeId === rightFamily.id),
      )
      .sort((left, right) => (left.edge.id < right.edge.id ? -1 : left.edge.id > right.edge.id ? 1 : 0));

    expect(singlePartnerEdges.map(({ points }) => points.length)).toEqual([4, 4]);

    const shuffled = GraphFixture.graph(nodes.slice().reverse(), edges.slice().reverse(), [
      {
        ...component,
        nodeIds: component.nodeIds.slice().reverse(),
        rootNodeIds: component.rootNodeIds.slice().reverse(),
      },
    ]);
    expect(new KinshipGraphLayoutEngine().layout({ graph: shuffled })).toEqual(layout);
  });

  test('does not introduce child-route crossings when a local junction would invert external route order', () => {
    const rootMother = GraphFixture.individual('route-order-root', 0, { gender: 'female' });
    const leftParent = GraphFixture.individual('route-order-left-parent', 1, { gender: 'male' });
    const rightParent = GraphFixture.individual('route-order-right-parent', 1, { gender: 'male' });
    const leftChildA = GraphFixture.individual('route-order-left-child-a', 2);
    const leftChildB = GraphFixture.individual('route-order-left-child-b', 2);
    const rightChild = GraphFixture.individual('route-order-right-child', 2);
    const rootLeftFamily = GraphFixture.family('f:route-order-root-left', 0, {
      missingParentRoles: ['father'],
    });
    const rootRightFamily = GraphFixture.family('f:route-order-root-right', 0, {
      missingParentRoles: ['father'],
    });
    const leftFamilyA = GraphFixture.family('f:route-order-left-a', 1, {
      missingParentRoles: ['mother'],
    });
    const leftFamilyB = GraphFixture.family('f:route-order-left-b', 1, {
      missingParentRoles: ['mother'],
    });
    const rightFamily = GraphFixture.family('f:route-order-right', 1, {
      missingParentRoles: ['mother'],
    });
    const nodes = [
      rootMother,
      leftParent,
      rightParent,
      leftChildA,
      leftChildB,
      rightChild,
      rootLeftFamily,
      rootRightFamily,
      leftFamilyA,
      leftFamilyB,
      rightFamily,
    ];
    const edges = [
      GraphFixture.partner(rootMother.id, rootLeftFamily.id, 'female'),
      GraphFixture.child(rootLeftFamily.id, leftParent.id),
      GraphFixture.partner(rootMother.id, rootRightFamily.id, 'female'),
      GraphFixture.child(rootRightFamily.id, rightParent.id),
      GraphFixture.partner(leftParent.id, leftFamilyA.id, 'male'),
      GraphFixture.child(leftFamilyA.id, leftChildA.id),
      GraphFixture.partner(leftParent.id, leftFamilyB.id, 'male'),
      GraphFixture.child(leftFamilyB.id, leftChildB.id),
      GraphFixture.partner(rightParent.id, rightFamily.id, 'male'),
      GraphFixture.child(rightFamily.id, rightChild.id),
    ];
    const component = GraphFixture.component(
      'component:route-order',
      nodes.map(({ id }) => id),
      [rootMother.id],
      0,
      2,
    );
    const graph = GraphFixture.graph(nodes, edges, [component]);
    const layout = new KinshipGraphLayoutEngine().layout({ graph });
    const rightPartnerEdge = layout.edges.find(
      ({ edge }) => edge.kind === 'partner' && edge.targetNodeId === rightFamily.id,
    )!;
    const rightChildEdge = layout.edges.find(
      ({ edge }) => edge.kind === 'child' && edge.sourceNodeId === rightFamily.id,
    )!;
    const leftChildEdges = layout.edges.filter(
      ({ edge }) =>
        edge.kind === 'child' && (edge.sourceNodeId === leftFamilyA.id || edge.sourceNodeId === leftFamilyB.id),
    );

    expect(rightPartnerEdge.points).toHaveLength(4);
    leftChildEdges.forEach((leftEdge) => {
      leftEdge.points.slice(1).forEach((leftPoint, leftPointIndex) => {
        const leftPrevious = leftEdge.points[leftPointIndex]!;
        rightChildEdge.points.slice(1).forEach((rightPoint, rightPointIndex) => {
          const rightPrevious = rightChildEdge.points[rightPointIndex]!;
          const crosses =
            (leftPrevious.x === leftPoint.x &&
              rightPrevious.y === rightPoint.y &&
              leftPrevious.x > Math.min(rightPrevious.x, rightPoint.x) &&
              leftPrevious.x < Math.max(rightPrevious.x, rightPoint.x) &&
              rightPrevious.y > Math.min(leftPrevious.y, leftPoint.y) &&
              rightPrevious.y < Math.max(leftPrevious.y, leftPoint.y)) ||
            (leftPrevious.y === leftPoint.y &&
              rightPrevious.x === rightPoint.x &&
              rightPrevious.x > Math.min(leftPrevious.x, leftPoint.x) &&
              rightPrevious.x < Math.max(leftPrevious.x, leftPoint.x) &&
              leftPrevious.y > Math.min(rightPrevious.y, rightPoint.y) &&
              leftPrevious.y < Math.max(rightPrevious.y, rightPoint.y));
          expect(crosses).toBe(false);
        });
      });
    });

    const shuffled = GraphFixture.graph(nodes.slice().reverse(), edges.slice().reverse(), [
      {
        ...component,
        nodeIds: component.nodeIds.slice().reverse(),
        rootNodeIds: component.rootNodeIds.slice().reverse(),
      },
    ]);
    expect(new KinshipGraphLayoutEngine().layout({ graph: shuffled })).toEqual(layout);
  });

  test('keeps child buses between cards when generationGap is smaller than route clearance', () => {
    const layout = new KinshipGraphLayoutEngine({ generationGap: 1 }).layout({ graph: SIBLING_GRAPH });
    const parentBottom = Math.max(
      ...layout.individuals
        .filter(({ node }) => SIBLING_PARENTS.some((parent) => parent.id === node.id))
        .map(({ y, height }) => y + height / 2),
    );
    const childTop = Math.min(
      ...layout.individuals
        .filter(({ node }) => SIBLING_CHILDREN.some((child) => child.id === node.id))
        .map(({ y, height }) => y - height / 2),
    );

    layout.edges
      .filter(({ edge }) => edge.kind === 'child')
      .forEach(({ points }) => {
        expect(points[1]!.y).toBeGreaterThan(parentBottom);
        expect(points[1]!.y).toBeLessThan(childTop);
      });
  });

  test('keeps a single-parent junction outside its card when horizontalGap is smaller than the junction', () => {
    const layout = new KinshipGraphLayoutEngine({ horizontalGap: 1 }).layout({ graph: ONE_PARENT_GRAPH });
    const parent = layout.individuals.find(({ node }) => node.id === ONE_PARENT.id)!;
    const family = layout.families[0]!;

    expect(family.x - 4).toBeGreaterThanOrEqual(parent.x + parent.width / 2 + 2);
  });

  test('keeps pair cards, focus stroke, and junction separated with a tiny configured horizontal gap', () => {
    const layout = new KinshipGraphLayoutEngine({ horizontalGap: 1 }).layout({
      graph: PAIR_GRAPH,
      focusId: PAIR_INDIVIDUALS[0]!.individualId,
    });
    const [left, right] = layout.individuals.slice().sort((first, second) => first.x - second.x);
    const family = layout.families[0]!;

    expect(right!.x - right!.width / 2 - (left!.x + left!.width / 2)).toBeGreaterThanOrEqual(12);
    layout.individuals.forEach((individual) => {
      expect(Math.abs(family.x - individual.x) - individual.width / 2).toBeGreaterThanOrEqual(
        4 + (individual.focused ? 2 : 0),
      );
    });
  });

  test('orders a connected opaque-ID partner path from a deterministic endpoint', () => {
    const parents = ['x1-c20', 'x1-c4', 'x1-f1', 'x1-f5'].map((individualId) =>
      GraphFixture.individual(individualId, 0, {
        nodeId: `individual:${JSON.stringify(individualId)}`,
        resolution: 'unresolved',
      }),
    );
    const children = [
      GraphFixture.individual('x1-c27', 1, {
        nodeId: `individual:${JSON.stringify('x1-c27')}`,
        gender: 'female',
      }),
      GraphFixture.individual('x1-c28', 1, {
        nodeId: `individual:${JSON.stringify('x1-c28')}`,
        gender: 'male',
      }),
      GraphFixture.individual('x1-c29', 1, {
        nodeId: `individual:${JSON.stringify('x1-c29')}`,
        gender: 'female',
      }),
    ];
    const individualById = new Map(
      [...parents, ...children].map((individual) => [individual.individualId, individual]),
    );
    const familyRecords = [
      { fatherId: 'x1-c20', motherId: 'x1-f1', childId: 'x1-c27' },
      { fatherId: 'x1-c4', motherId: 'x1-f1', childId: 'x1-c28' },
      { fatherId: 'x1-c4', motherId: 'x1-f5', childId: 'x1-c29' },
    ].map((record) => ({
      ...record,
      family: GraphFixture.family(`family:${JSON.stringify(['partners', record.fatherId, record.motherId])}`),
    }));
    const families = familyRecords.map(({ family }) => family);
    const nodes = [...parents, ...children, ...families];
    const edges = familyRecords.flatMap(({ fatherId, motherId, childId, family }) => [
      GraphFixture.partner(
        individualById.get(fatherId)!.id,
        family.id,
        'male',
        `edge:${JSON.stringify(['partner', fatherId, family.id])}`,
      ),
      GraphFixture.partner(
        individualById.get(motherId)!.id,
        family.id,
        'female',
        `edge:${JSON.stringify(['partner', motherId, family.id])}`,
      ),
      GraphFixture.child(
        family.id,
        individualById.get(childId)!.id,
        `edge:${JSON.stringify(['child', family.id, childId])}`,
      ),
    ]);
    const component = GraphFixture.component(
      'component:opaque-partner-path',
      nodes.map(({ id }) => id),
      parents.map(({ id }) => id),
      0,
      1,
    );
    const graph = GraphFixture.graph(nodes, edges, [component]);
    const layout = new KinshipGraphLayoutEngine().layout({ graph });
    const orderedParents = layout.individuals
      .filter(({ node }) => node.lineageDepth === 0)
      .sort((left, right) => left.x - right.x);
    const parentIndexByNodeId = new Map(orderedParents.map(({ node }, index) => [node.id, index]));

    expect(orderedParents.map(({ node }) => node.individualId)).toEqual(['x1-c20', 'x1-f1', 'x1-c4', 'x1-f5']);
    layout.families.forEach((family) => {
      const partnerIndices = family.partnerNodeIds
        .map((nodeId) => parentIndexByNodeId.get(nodeId))
        .filter((index): index is number => index !== undefined);
      expect(partnerIndices).toHaveLength(2);
      expect(Math.abs(partnerIndices[0]! - partnerIndices[1]!)).toBe(1);
    });
    expect(layout.edges.filter(({ edge }) => edge.kind === 'partner').every(({ points }) => points.length === 2)).toBe(
      true,
    );

    const shuffled = GraphFixture.graph(nodes.slice().reverse(), edges.slice().reverse(), [
      {
        ...component,
        nodeIds: component.nodeIds.slice().reverse(),
        rootNodeIds: component.rootNodeIds.slice().reverse(),
      },
    ]);
    expect(new KinshipGraphLayoutEngine().layout({ graph: shuffled })).toEqual(layout);
  });

  test('orders independent opaque-ID partner paths without reversing the swept endpoint direction', () => {
    const pathRelations = [
      { fatherId: 'x1-c20', motherId: 'x1-f1', childId: 'x1-child-a', depth: 0 },
      { fatherId: 'x1-c4', motherId: 'x1-f1', childId: 'x1-child-b', depth: 0 },
      { fatherId: 'x1-c4', motherId: 'x1-f5', childId: 'x1-child-c', depth: 0 },
      { fatherId: 'x2-z9', motherId: 'x2-a2', childId: 'x2-child-a', depth: 0 },
      { fatherId: 'x2-y7', motherId: 'x2-a2', childId: 'x2-child-b', depth: 0 },
      { fatherId: 'x2-y7', motherId: 'x2-b3', childId: 'x2-child-c', depth: 0 },
      { fatherId: 'x1-child-a', motherId: 'x2-child-a', childId: 'joined-child', depth: 1 },
    ];
    const parentRoles = new Map(
      pathRelations
        .slice(0, 6)
        .flatMap(({ fatherId, motherId }) => [[fatherId, 'male'] as const, [motherId, 'female'] as const]),
    );
    const parents = Array.from(parentRoles, ([individualId, gender]) =>
      GraphFixture.individual(individualId, 0, {
        nodeId: `individual:${JSON.stringify(individualId)}`,
        resolution: 'unresolved',
        gender,
      }),
    );
    const children = pathRelations.slice(0, 6).map(({ childId }) =>
      GraphFixture.individual(childId, 1, {
        gender: childId === 'x1-child-a' ? 'male' : childId === 'x2-child-a' ? 'female' : 'unknown',
      }),
    );
    const joinedChild = GraphFixture.individual('joined-child', 2);
    const individuals = [...parents, ...children, joinedChild];
    const individualById = new Map(individuals.map((individual) => [individual.individualId, individual]));
    const familyRecords = pathRelations.map((relation) => ({
      ...relation,
      family: GraphFixture.family(
        `family:${JSON.stringify(['partners', relation.fatherId, relation.motherId])}`,
        relation.depth,
      ),
    }));
    const families = familyRecords.map(({ family }) => family);
    const nodes = [...individuals, ...families];
    const edges = familyRecords.flatMap(({ fatherId, motherId, childId, family }) => [
      GraphFixture.partner(individualById.get(fatherId)!.id, family.id, 'male'),
      GraphFixture.partner(individualById.get(motherId)!.id, family.id, 'female'),
      GraphFixture.child(family.id, individualById.get(childId)!.id),
    ]);
    const graph = GraphFixture.graph(nodes, edges, [
      GraphFixture.component(
        'component:independent-opaque-partner-paths',
        nodes.map(({ id }) => id),
        parents.map(({ id }) => id),
        0,
        2,
      ),
    ]);
    const orderedParentIds = new KinshipGraphLayoutEngine()
      .layout({ graph })
      .individuals.filter(({ node }) => node.lineageDepth === 0)
      .sort((left, right) => left.x - right.x)
      .map(({ node }) => node.individualId);

    [
      ['x1-c20', 'x1-f1', 'x1-c4', 'x1-f5'],
      ['x2-z9', 'x2-a2', 'x2-y7', 'x2-b3'],
    ].forEach((expectedPath) => {
      const indices = expectedPath.map((individualId) => orderedParentIds.indexOf(individualId));
      expect(indices.slice(1).every((index, position) => index === indices[position]! + 1)).toBe(true);
    });
  });

  test('routes a third partner family around unrelated cards', () => {
    const shared = GraphFixture.individual('route-shared', 0, { gender: 'male' });
    const partners = ['route-a', 'route-b', 'route-c'].map((id) =>
      GraphFixture.individual(id, 0, { gender: 'female' }),
    );
    const families = partners.map((partner) =>
      GraphFixture.family(`f:${partner.individualId}`, 0, {
        origin: 'pair',
        pairIds: [`pair:${partner.individualId}`],
      }),
    );
    const edges = families.flatMap((family, index) => [
      GraphFixture.partner(shared.id, family.id, 'male'),
      GraphFixture.partner(partners[index]!.id, family.id, 'female'),
    ]);
    const nodes = [shared, ...partners, ...families];
    const graph = GraphFixture.graph(nodes, edges, [
      GraphFixture.component(
        'component:third-partner',
        nodes.map(({ id }) => id),
        [shared.id, ...partners.map(({ id }) => id)],
      ),
    ]);
    const layout = new KinshipGraphLayoutEngine().layout({ graph });
    const familyById = new Map(layout.families.map((family) => [family.node.id, family] as const));

    layout.edges
      .filter(({ edge }) => edge.kind === 'partner')
      .forEach((layoutEdge) => {
        const relatedNodeIds = new Set([
          layoutEdge.edge.sourceNodeId,
          ...(familyById.get(layoutEdge.edge.targetNodeId)?.partnerNodeIds ?? []),
        ]);
        layoutEdge.points.slice(1).forEach((point, index) => {
          const previous = layoutEdge.points[index]!;
          layout.individuals
            .filter(({ node }) => !relatedNodeIds.has(node.id))
            .forEach((node) => {
              const horizontalIntersection =
                previous.y === point.y &&
                previous.y > node.y - node.height / 2 &&
                previous.y < node.y + node.height / 2 &&
                Math.max(Math.min(previous.x, point.x), node.x - node.width / 2) <
                  Math.min(Math.max(previous.x, point.x), node.x + node.width / 2);
              const verticalIntersection =
                previous.x === point.x &&
                previous.x > node.x - node.width / 2 &&
                previous.x < node.x + node.width / 2 &&
                Math.max(Math.min(previous.y, point.y), node.y - node.height / 2) <
                  Math.min(Math.max(previous.y, point.y), node.y + node.height / 2);
              expect(horizontalIntersection || verticalIntersection).toBe(false);
            });
        });
      });
  });

  test('routes a legal cross-rank pair through an external corridor deterministically', () => {
    const parent = GraphFixture.individual('corridor-parent', 0, { gender: 'male' });
    const coParent = GraphFixture.individual('corridor-co-parent', 0, { gender: 'female' });
    const childPartner = GraphFixture.individual('corridor-child-partner', 1, { gender: 'female' });
    const descendant = GraphFixture.individual('corridor-descendant', 2);
    const parentFamily = GraphFixture.family('f:corridor-parent');
    const crossRankFamily = GraphFixture.family('f:corridor-cross', 1);
    const nodes = [parent, coParent, childPartner, descendant, parentFamily, crossRankFamily];
    const edges = [
      GraphFixture.partner(parent.id, parentFamily.id, 'male'),
      GraphFixture.partner(coParent.id, parentFamily.id, 'female'),
      GraphFixture.child(parentFamily.id, childPartner.id),
      GraphFixture.partner(parent.id, crossRankFamily.id, 'male'),
      GraphFixture.partner(childPartner.id, crossRankFamily.id, 'female'),
      GraphFixture.child(crossRankFamily.id, descendant.id),
    ];
    const component = GraphFixture.component(
      'component:corridor',
      nodes.map(({ id }) => id),
      [parent.id, coParent.id],
      0,
      2,
    );
    const graph = GraphFixture.graph(nodes, edges, [component]);
    const layout = new KinshipGraphLayoutEngine().layout({ graph });
    const crossFamily = layout.families.find(({ node }) => node.id === crossRankFamily.id);

    expect(layout.individuals.filter(({ node }) => node.id === parent.id)).toHaveLength(1);
    expect(layout.individuals.filter(({ node }) => node.id === childPartner.id)).toHaveLength(1);
    expect(crossFamily).toBeDefined();
    layout.individuals.forEach((node) => {
      const markerInside =
        crossFamily!.x > node.x - node.width / 2 &&
        crossFamily!.x < node.x + node.width / 2 &&
        crossFamily!.y > node.y - node.height / 2 &&
        crossFamily!.y < node.y + node.height / 2;
      expect(markerInside).toBe(false);
    });
    const shuffled = GraphFixture.graph(nodes.slice().reverse(), edges.slice().reverse(), [
      {
        ...component,
        nodeIds: component.nodeIds.slice().reverse(),
        rootNodeIds: component.rootNodeIds.slice().reverse(),
      },
    ]);
    expect(new KinshipGraphLayoutEngine().layout({ graph: shuffled })).toEqual(layout);
  });

  test('does not pull biological siblings into an unrelated partner rank', () => {
    const father = GraphFixture.individual('mixed-father', 0, { gender: 'male' });
    const mother = GraphFixture.individual('mixed-mother', 0, { gender: 'female' });
    const firstChild = GraphFixture.individual('mixed-child-a', 1);
    const secondChild = GraphFixture.individual('mixed-child-b', 1, { gender: 'male' });
    const unrelatedRoot = GraphFixture.individual('mixed-unrelated-root', 0, { gender: 'male' });
    const unrelatedFirst = GraphFixture.individual('mixed-unrelated-first', 1, { gender: 'male' });
    const unrelatedSecond = GraphFixture.individual('mixed-unrelated-second', 2, { gender: 'male' });
    const unrelatedPartner = GraphFixture.individual('mixed-unrelated-partner', 3, { gender: 'female' });
    const parentFamily = GraphFixture.family('f:mixed-parents');
    const unrelatedFirstFamily = GraphFixture.family('f:mixed-unrelated-first', 0, {
      missingParentRoles: ['mother'],
    });
    const unrelatedSecondFamily = GraphFixture.family('f:mixed-unrelated-second', 1, {
      missingParentRoles: ['mother'],
    });
    const unrelatedThirdFamily = GraphFixture.family('f:mixed-unrelated-third', 2, {
      missingParentRoles: ['mother'],
    });
    const crossRankPair = GraphFixture.family('f:mixed-cross-rank', 3, {
      origin: 'pair',
      pairIds: ['pair:mixed-cross-rank'],
    });
    const nodes = [
      father,
      mother,
      firstChild,
      secondChild,
      unrelatedRoot,
      unrelatedFirst,
      unrelatedSecond,
      unrelatedPartner,
      parentFamily,
      unrelatedFirstFamily,
      unrelatedSecondFamily,
      unrelatedThirdFamily,
      crossRankPair,
    ];
    const graph = GraphFixture.graph(
      nodes,
      [
        GraphFixture.partner(father.id, parentFamily.id, 'male'),
        GraphFixture.partner(mother.id, parentFamily.id, 'female'),
        GraphFixture.child(parentFamily.id, firstChild.id),
        GraphFixture.child(parentFamily.id, secondChild.id),
        GraphFixture.partner(unrelatedRoot.id, unrelatedFirstFamily.id, 'male'),
        GraphFixture.child(unrelatedFirstFamily.id, unrelatedFirst.id),
        GraphFixture.partner(unrelatedFirst.id, unrelatedSecondFamily.id, 'male'),
        GraphFixture.child(unrelatedSecondFamily.id, unrelatedSecond.id),
        GraphFixture.partner(unrelatedSecond.id, unrelatedThirdFamily.id, 'male'),
        GraphFixture.child(unrelatedThirdFamily.id, unrelatedPartner.id),
        GraphFixture.partner(secondChild.id, crossRankPair.id, 'male'),
        GraphFixture.partner(unrelatedPartner.id, crossRankPair.id, 'female'),
      ],
      [
        GraphFixture.component(
          'component:mixed-rank',
          nodes.map(({ id }) => id),
          [father.id, mother.id, unrelatedRoot.id],
          0,
          3,
        ),
      ],
    );
    const layout = new KinshipGraphLayoutEngine().layout({ graph });
    const firstChildLayout = layout.individuals.find(({ node }) => node.id === firstChild.id)!;
    const secondChildLayout = layout.individuals.find(({ node }) => node.id === secondChild.id)!;
    const unrelatedIntermediateNodes = layout.individuals.filter(
      ({ node }) => node.id === unrelatedFirst.id || node.id === unrelatedSecond.id,
    );

    expect(firstChildLayout.y).toBe(secondChildLayout.y);
    layout.edges
      .filter(({ edge }) => edge.kind === 'child' && edge.sourceNodeId === parentFamily.id)
      .forEach(({ points }) => {
        points.slice(1).forEach((point, index) => {
          const previous = points[index]!;
          unrelatedIntermediateNodes.forEach((node) => {
            const crossesHorizontally =
              previous.y === point.y &&
              previous.y > node.y - node.height / 2 &&
              previous.y < node.y + node.height / 2 &&
              Math.max(Math.min(previous.x, point.x), node.x - node.width / 2) <
                Math.min(Math.max(previous.x, point.x), node.x + node.width / 2);
            const crossesVertically =
              previous.x === point.x &&
              previous.x > node.x - node.width / 2 &&
              previous.x < node.x + node.width / 2 &&
              Math.max(Math.min(previous.y, point.y), node.y - node.height / 2) <
                Math.min(Math.max(previous.y, point.y), node.y + node.height / 2);
            expect(crossesHorizontally || crossesVertically).toBe(false);
          });
        });
      });
    expect(
      layout.edges
        .filter(({ edge }) => edge.kind === 'partner' && edge.targetNodeId === crossRankPair.id)
        .every(({ points }) => points.length === 4),
    ).toBe(true);
  });

  test('falls back to biological ranks when partner compression splits full siblings', () => {
    const mother = GraphFixture.individual('fallback-mother', 0, { gender: 'female' });
    const hiddenFatherRoot = GraphFixture.individual('fallback-father-root', 0, { gender: 'male' });
    const partnerRoot = GraphFixture.individual('fallback-partner-root', 0, { gender: 'male' });
    const hiddenFather = GraphFixture.individual('fallback-hidden-father', 1, { gender: 'male' });
    const coParent = GraphFixture.individual('fallback-co-parent', 1, { gender: 'male' });
    const focus = GraphFixture.individual('fallback-focus', 2, { gender: 'male' });
    const fullSibling = GraphFixture.individual('fallback-full-sibling', 2);
    const halfSibling = GraphFixture.individual('fallback-half-sibling', 1, { gender: 'female' });
    const focusPartner = GraphFixture.individual('fallback-focus-partner', 2, { gender: 'female' });
    const hiddenFatherFamily = GraphFixture.family('f:fallback-hidden-father', 0, {
      missingParentRoles: ['mother'],
    });
    const coParentFamily = GraphFixture.family('f:fallback-co-parent', 0, {
      missingParentRoles: ['mother'],
    });
    const fullSiblingFamily = GraphFixture.family('f:fallback-full-siblings', 1);
    const halfSiblingFamily = GraphFixture.family('f:fallback-half-sibling', 0, {
      missingParentRoles: ['father'],
    });
    const focusPartnerFamily = GraphFixture.family('f:fallback-focus-partner', 1);
    const pairFamily = GraphFixture.family('f:fallback-pair', 2, {
      origin: 'pair',
      pairIds: ['pair:fallback'],
    });
    const nodes = [
      mother,
      hiddenFatherRoot,
      partnerRoot,
      hiddenFather,
      coParent,
      focus,
      fullSibling,
      halfSibling,
      focusPartner,
      hiddenFatherFamily,
      coParentFamily,
      fullSiblingFamily,
      halfSiblingFamily,
      focusPartnerFamily,
      pairFamily,
    ];
    const graph = GraphFixture.graph(
      nodes,
      [
        GraphFixture.partner(hiddenFatherRoot.id, hiddenFatherFamily.id, 'male'),
        GraphFixture.child(hiddenFatherFamily.id, hiddenFather.id),
        GraphFixture.partner(partnerRoot.id, coParentFamily.id, 'male'),
        GraphFixture.child(coParentFamily.id, coParent.id),
        GraphFixture.partner(hiddenFather.id, fullSiblingFamily.id, 'male'),
        GraphFixture.partner(mother.id, fullSiblingFamily.id, 'female'),
        GraphFixture.child(fullSiblingFamily.id, focus.id),
        GraphFixture.child(fullSiblingFamily.id, fullSibling.id),
        GraphFixture.partner(mother.id, halfSiblingFamily.id, 'female'),
        GraphFixture.child(halfSiblingFamily.id, halfSibling.id),
        GraphFixture.partner(coParent.id, focusPartnerFamily.id, 'male'),
        GraphFixture.partner(halfSibling.id, focusPartnerFamily.id, 'female'),
        GraphFixture.child(focusPartnerFamily.id, focusPartner.id),
        GraphFixture.partner(focus.id, pairFamily.id, 'male'),
        GraphFixture.partner(focusPartner.id, pairFamily.id, 'female'),
      ],
      [
        GraphFixture.component(
          'component:fallback',
          nodes.map(({ id }) => id),
          [mother.id, hiddenFatherRoot.id, partnerRoot.id],
          0,
          2,
        ),
      ],
    );
    const layout = new KinshipGraphLayoutEngine().layout({
      graph,
      focusId: focus.individualId,
      depth: 0,
    });
    const focused = layout.individuals.find(({ node }) => node.id === focus.id)!;
    const sibling = layout.individuals.find(({ node }) => node.id === fullSibling.id)!;
    const renderedPair = layout.families.find(({ node }) => node.id === pairFamily.id)!;
    const familyByNodeId = new Map(layout.families.map((family) => [family.node.id, family] as const));

    expect(focused.y).toBe(sibling.y);
    expect(
      layout.edges
        .filter(({ edge }) => edge.kind === 'partner' && edge.targetNodeId === pairFamily.id)
        .every(({ points }) => points.length === 4),
    ).toBe(true);
    expect(
      renderedPair.x < Math.min(focused.x - focused.width / 2, sibling.x - sibling.width / 2) ||
        renderedPair.x > Math.max(...layout.individuals.map((individual) => individual.x + individual.width / 2)),
    ).toBe(true);
    layout.edges
      .filter(({ edge }) => edge.kind === 'child')
      .forEach(({ edge, points }) => {
        const family = familyByNodeId.get(edge.sourceNodeId);
        const relatedNodeIds = new Set([...(family?.partnerNodeIds ?? []), ...(family?.childNodeIds ?? [])]);
        points.slice(1).forEach((point, index) => {
          const previous = points[index]!;
          layout.individuals
            .filter(({ node }) => !relatedNodeIds.has(node.id))
            .forEach((individual) => {
              const crossesHorizontally =
                previous.y === point.y &&
                previous.y > individual.y - individual.height / 2 &&
                previous.y < individual.y + individual.height / 2 &&
                Math.max(Math.min(previous.x, point.x), individual.x - individual.width / 2) <
                  Math.min(Math.max(previous.x, point.x), individual.x + individual.width / 2);
              const crossesVertically =
                previous.x === point.x &&
                previous.x > individual.x - individual.width / 2 &&
                previous.x < individual.x + individual.width / 2 &&
                Math.max(Math.min(previous.y, point.y), individual.y - individual.height / 2) <
                  Math.min(Math.max(previous.y, point.y), individual.y + individual.height / 2);
              expect(crossesHorizontally || crossesVertically).toBe(false);
            });
        });
      });
  });

  test('orders external corridors so cross-rank trunks do not create false partner junctions', () => {
    const parent = GraphFixture.individual('external-parent', 0, { gender: 'male' });
    const coParent = GraphFixture.individual('external-co-parent', 0, { gender: 'female' });
    const child = GraphFixture.individual('external-child', 1, { gender: 'female' });
    const descendant = GraphFixture.individual('external-descendant', 2);
    const parentFamily = GraphFixture.family('f:external-parents');
    const crossRankPair = GraphFixture.family('f:external-cross-rank', 1, {
      origin: 'pair',
      pairIds: ['pair:external-cross-rank'],
    });
    const singleParentFamily = GraphFixture.family('f:external-single', 1, {
      missingParentRoles: ['father'],
    });
    const nodes = [parent, coParent, child, descendant, parentFamily, crossRankPair, singleParentFamily];
    const graph = GraphFixture.graph(
      nodes,
      [
        GraphFixture.partner(parent.id, parentFamily.id, 'male'),
        GraphFixture.partner(coParent.id, parentFamily.id, 'female'),
        GraphFixture.child(parentFamily.id, child.id),
        GraphFixture.partner(parent.id, crossRankPair.id, 'male'),
        GraphFixture.partner(child.id, crossRankPair.id, 'female'),
        GraphFixture.partner(child.id, singleParentFamily.id, 'female'),
        GraphFixture.child(singleParentFamily.id, descendant.id),
      ],
      [
        GraphFixture.component(
          'component:external-crossings',
          nodes.map(({ id }) => id),
          [parent.id, coParent.id],
          0,
          2,
        ),
      ],
    );
    const layout = new KinshipGraphLayoutEngine().layout({ graph });
    const partnerEdges = layout.edges.filter(({ edge }) => edge.kind === 'partner');

    partnerEdges.forEach((left, leftIndex) => {
      left.points.slice(1).forEach((point, pointIndex) => {
        const previous = left.points[pointIndex]!;
        partnerEdges.slice(leftIndex + 1).forEach((right) => {
          if (left.edge.sourceNodeId === right.edge.sourceNodeId) return;
          right.points.slice(1).forEach((otherPoint, otherPointIndex) => {
            const otherPrevious = right.points[otherPointIndex]!;
            const crosses =
              (previous.y === point.y &&
                otherPrevious.x === otherPoint.x &&
                otherPrevious.x > Math.min(previous.x, point.x) &&
                otherPrevious.x < Math.max(previous.x, point.x) &&
                previous.y > Math.min(otherPrevious.y, otherPoint.y) &&
                previous.y < Math.max(otherPrevious.y, otherPoint.y)) ||
              (previous.x === point.x &&
                otherPrevious.y === otherPoint.y &&
                otherPrevious.y > Math.min(previous.y, point.y) &&
                otherPrevious.y < Math.max(previous.y, point.y) &&
                previous.x > Math.min(otherPrevious.x, otherPoint.x) &&
                previous.x < Math.max(otherPrevious.x, otherPoint.x));
            expect(crosses).toBe(false);
          });
        });
      });
    });
  });

  test('accepts hostile opaque IDs without normalization, parsing, collision, or non-finite coordinates', () => {
    const individualIds = [
      `"><script>alert('bird')</script>`,
      '__proto__',
      'e\u0301',
      'é',
      'nul\u0000bird',
      '🦜:[ ],"',
    ];
    const nodes = individualIds.map((id) =>
      GraphFixture.individual(id, 0, {
        nodeId: `node:${id}`,
      }),
    );
    const graph = GraphFixture.graph(
      nodes,
      [],
      nodes.map((node, index) =>
        GraphFixture.component(`component:${index}:${node.individualId}`, [node.id], [node.id]),
      ),
    );
    const layout = new KinshipGraphLayoutEngine().layout({ graph });

    expect(layout.individuals.map(({ node }) => node.individualId).sort()).toEqual(individualIds.slice().sort());
    expect(new Set(layout.individuals.map(({ occurrenceId }) => occurrenceId)).size).toBe(individualIds.length);
    expect(layout.individuals.every(({ x, y, width, height }) => [x, y, width, height].every(Number.isFinite))).toBe(
      true,
    );
  });

  test('does not mutate frozen graph input', () => {
    const frozenGraph = structuredClone(COLLAPSE_GRAPH);
    frozenGraph.nodes.forEach((node) => {
      if (node.kind === 'family') {
        Object.freeze(node.pairIds);
        Object.freeze(node.missingParentRoles);
      }
      Object.freeze(node);
    });
    frozenGraph.edges.forEach(Object.freeze);
    frozenGraph.components.forEach((component) => {
      Object.freeze(component.nodeIds);
      Object.freeze(component.rootNodeIds);
      Object.freeze(component);
    });
    Object.freeze(frozenGraph.nodes);
    Object.freeze(frozenGraph.edges);
    Object.freeze(frozenGraph.components);
    Object.freeze(frozenGraph);
    const input = Object.freeze({ graph: frozenGraph });
    const before = JSON.stringify(input);

    const layout = new KinshipGraphLayoutEngine().layout(input);

    expect(layout.individuals).toHaveLength(COLLAPSE_INDIVIDUALS.length);
    expect(JSON.stringify(input)).toBe(before);
  });
});

describe('KinshipGraphLayoutEngine focus and option validation', () => {
  [
    {
      name: 'rejects depth without focus',
      input: { graph: SINGLE_GRAPH, depth: 1 },
      code: 'DEPTH_REQUIRES_FOCUS_ID',
    },
    {
      name: 'rejects partner context options without focus',
      input: { graph: SINGLE_GRAPH, includePartners: false },
      code: 'FOCUS_OPTIONS_REQUIRE_FOCUS_ID',
    },
    {
      name: 'rejects sibling context options without focus',
      input: { graph: SINGLE_GRAPH, includeSiblings: false },
      code: 'FOCUS_OPTIONS_REQUIRE_FOCUS_ID',
    },
    {
      name: 'rejects a missing focus individual',
      input: { graph: SINGLE_GRAPH, focusId: 'missing', depth: 0 },
      code: 'FOCUS_NOT_FOUND',
    },
    {
      name: 'does not confuse an opaque graph node ID with individualId',
      input: { graph: SINGLE_GRAPH, focusId: SINGLE_NODE.id, depth: 0 },
      code: 'FOCUS_NOT_FOUND',
    },
    {
      name: 'rejects negative focus depth',
      input: { graph: SINGLE_GRAPH, focusId: 'solo', depth: -1 },
      code: 'INVALID_DEPTH',
    },
    {
      name: 'rejects unsafe focus depth',
      input: { graph: SINGLE_GRAPH, focusId: 'solo', depth: Number.MAX_SAFE_INTEGER + 1 },
      code: 'INVALID_DEPTH',
    },
  ].forEach(({ name, input, code }) => {
    test(name, () => {
      let thrown: unknown;
      try {
        new KinshipGraphLayoutEngine().layout(input);
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBeInstanceOf(KinshipGraphError);
      expect((thrown as KinshipGraphError).code).toBe(code as KinshipGraphErrorCode);
    });
  });

  test('normalizes invalid runtime depth details to JSON-safe values', () => {
    let thrown: unknown;
    try {
      new KinshipGraphLayoutEngine().layout({
        graph: SINGLE_GRAPH,
        focusId: SINGLE_NODE.individualId,
        depth: 1n as unknown as number,
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(KinshipGraphError);
    expect((thrown as KinshipGraphError).code).toBe('INVALID_DEPTH');
    expect((thrown as KinshipGraphError).details).toEqual({ depth: '1' });
    expect(JSON.stringify((thrown as KinshipGraphError).details)).toBe('{"depth":"1"}');
  });

  test('rejects null-prototype runtime values with serializable KinshipGraphError details', () => {
    const unknownValue = Object.create(null) as unknown;
    [
      {
        input: {
          graph: {
            ...SINGLE_GRAPH,
            schemaVersion: unknownValue,
          },
        },
        code: 'UNSUPPORTED_SCHEMA_VERSION',
      },
      {
        input: {
          graph: {
            ...SINGLE_GRAPH,
            components: [
              {
                ...SINGLE_GRAPH.components[0],
                nodeIds: [unknownValue],
              },
            ],
          },
        },
        code: 'INVALID_COMPONENT',
      },
      {
        input: {
          graph: {
            ...SINGLE_GRAPH,
            components: [
              {
                ...SINGLE_GRAPH.components[0],
                rootNodeIds: [unknownValue],
              },
            ],
          },
        },
        code: 'INVALID_COMPONENT',
      },
      {
        input: {
          graph: SINGLE_GRAPH,
          focusId: unknownValue,
          depth: 0,
        },
        code: 'FOCUS_NOT_FOUND',
      },
      {
        input: {
          graph: SINGLE_GRAPH,
          focusId: SINGLE_NODE.individualId,
          depth: unknownValue,
        },
        code: 'INVALID_DEPTH',
      },
    ].forEach(({ input, code }) => {
      let thrown: unknown;
      try {
        new KinshipGraphLayoutEngine().layout(input as never);
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBeInstanceOf(KinshipGraphError);
      expect((thrown as KinshipGraphError).code).toBe(code as KinshipGraphErrorCode);
      expect(JSON.stringify((thrown as KinshipGraphError).details)).toBeString();
    });
  });

  test('rejects non-boolean lateral flags at runtime', () => {
    [{ includePartners: 'false' }, { includeSiblings: 0 }, { includePartners: null }].forEach((flags) => {
      let thrown: unknown;
      try {
        new KinshipGraphLayoutEngine().layout({
          graph: SINGLE_GRAPH,
          focusId: SINGLE_NODE.individualId,
          depth: 0,
          ...flags,
        } as never);
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBeInstanceOf(KinshipGraphError);
      expect((thrown as KinshipGraphError).code).toBe('INVALID_OPTIONS');
    });
  });

  test('rejects finite options whose derived geometry overflows', () => {
    let thrown: unknown;
    try {
      new KinshipGraphLayoutEngine({ nodeWidth: Number.MAX_VALUE }).layout({ graph: PAIR_GRAPH });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(KinshipGraphError);
    expect((thrown as KinshipGraphError).code).toBe('INVALID_OPTIONS');
  });

  test('rejects finite component packing whose accumulated height overflows', () => {
    const other = GraphFixture.individual('overflow-component');
    const graph = GraphFixture.graph(
      [SINGLE_NODE, other],
      [],
      [
        GraphFixture.component('component:overflow-a', [SINGLE_NODE.id], [SINGLE_NODE.id]),
        GraphFixture.component('component:overflow-b', [other.id], [other.id]),
      ],
    );
    let thrown: unknown;
    try {
      new KinshipGraphLayoutEngine({ componentGap: Number.MAX_VALUE }).layout({ graph });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(KinshipGraphError);
    expect((thrown as KinshipGraphError).code).toBe('INVALID_OPTIONS');
  });

  test('keeps very large finite edge coordinates finite when derived geometry remains representable', () => {
    const layout = new KinshipGraphLayoutEngine({
      nodeWidth: 2e305,
      nodeHeight: 1,
      horizontalGap: 1,
      generationGap: 1,
      padding: 1,
    }).layout({ graph: PAIR_GRAPH });

    expect(
      [
        layout.width,
        layout.height,
        ...layout.edges.flatMap(({ points }) => points.flatMap(({ x, y }) => [x, y])),
      ].every(Number.isFinite),
    ).toBe(true);
    expect(layout.edges.every(({ path }) => !path.includes('Infinity'))).toBe(true);
  });

  test('keeps representable family averages finite at very large coordinate magnitudes', () => {
    const individuals = ['a', 'b', 'c', 'd'].map((id, index) =>
      GraphFixture.individual(`large-average-${id}`, 0, {
        gender: index % 2 === 0 ? 'male' : 'female',
      }),
    );
    const families = [0, 1, 2].map((index) =>
      GraphFixture.family(`f:large-average-${index}`, 0, {
        origin: 'pair',
        pairIds: [`pair:large-average-${index}`],
      }),
    );
    const edges = families.flatMap((family, index) => [
      GraphFixture.partner(individuals[index]!.id, family.id, index % 2 === 0 ? 'male' : 'female'),
      GraphFixture.partner(individuals[index + 1]!.id, family.id, index % 2 === 0 ? 'female' : 'male'),
    ]);
    const nodes = [...individuals, ...families];
    const graph = GraphFixture.graph(nodes, edges, [
      GraphFixture.component(
        'component:large-average',
        nodes.map(({ id }) => id),
        individuals.map(({ id }) => id),
      ),
    ]);
    const layout = new KinshipGraphLayoutEngine({
      nodeWidth: 4e307,
      nodeHeight: 1,
      horizontalGap: 1,
      generationGap: 1,
      padding: 1,
    }).layout({ graph });

    expect(
      [
        layout.width,
        layout.height,
        ...layout.families.flatMap(({ x, y }) => [x, y]),
        ...layout.edges.flatMap(({ points }) => points.flatMap(({ x, y }) => [x, y])),
      ].every(Number.isFinite),
    ).toBe(true);
  });

  test('keeps focused hidden-family averages finite at very large coordinate magnitudes', () => {
    const layout = new KinshipGraphLayoutEngine({
      nodeWidth: 5e307,
      nodeHeight: 1,
      horizontalGap: 1,
      generationGap: 1,
      padding: 1,
    }).layout({
      graph: SIBLING_GRAPH,
      focusId: 'focus',
      depth: 0,
      includePartners: false,
    });

    expect(
      [
        layout.width,
        layout.height,
        ...layout.families.flatMap(({ x, y }) => [x, y]),
        ...layout.edges.flatMap(({ points }) => points.flatMap(({ x, y }) => [x, y])),
      ].every(Number.isFinite),
    ).toBe(true);
  });

  test('includes maximum card focus stroke in layout bounds even with tiny padding', () => {
    const layout = new KinshipGraphLayoutEngine({ padding: 0.1 }).layout({
      graph: SINGLE_GRAPH,
      focusId: SINGLE_NODE.individualId,
    });
    const node = layout.individuals[0]!;

    expect(node.x - node.width / 2).toBeGreaterThanOrEqual(2);
    expect(node.y - node.height / 2).toBeGreaterThanOrEqual(2);
    expect(node.x + node.width / 2 + 2).toBeLessThanOrEqual(layout.width);
    expect(node.y + node.height / 2 + 2).toBeLessThanOrEqual(layout.height);
  });

  test('validates rendering budgets after focus projection', () => {
    const focused = new KinshipGraphLayoutEngine({
      maxVisibleNodes: 1,
      maxVisibleEdges: 1,
    }).layout({
      graph: CHAIN_GRAPH,
      focusId: 'focus',
      depth: 0,
      includePartners: false,
      includeSiblings: false,
    });
    expect(focused.individuals.map(({ node }) => node.individualId)).toEqual(['focus']);

    [
      {
        engine: new KinshipGraphLayoutEngine({ maxVisibleNodes: 2 }),
        expectedKind: 'nodes',
      },
      {
        engine: new KinshipGraphLayoutEngine({
          maxVisibleNodes: Number.POSITIVE_INFINITY,
          maxVisibleEdges: 1,
        }),
        expectedKind: 'edges',
      },
    ].forEach(({ engine, expectedKind }) => {
      let thrown: unknown;
      try {
        engine.layout({ graph: ONE_PARENT_GRAPH });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(KinshipGraphError);
      expect((thrown as KinshipGraphError).code).toBe('VIEW_LIMIT_EXCEEDED');
      expect((thrown as KinshipGraphError).details.kind).toBe(expectedKind);
    });
  });

  [
    { option: { maxVisibleNodes: 0 }, label: 'zero node budget' },
    { option: { maxVisibleEdges: 1.5 }, label: 'fractional edge budget' },
    { option: { nodeWidth: Number.NaN }, label: 'non-finite geometry' },
    { option: { generationGap: -1 }, label: 'negative geometry' },
    { option: { nodeHeight: 0.5 }, label: 'sub-pixel node geometry' },
  ].forEach(({ option, label }) => {
    test(`rejects ${label}`, () => {
      let thrown: unknown;
      try {
        new KinshipGraphLayoutEngine(option);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(KinshipGraphError);
      expect((thrown as KinshipGraphError).code).toBe('INVALID_OPTIONS');
    });
  });
});

const CYCLE_INDIVIDUALS = [GraphFixture.individual('cycle-a'), GraphFixture.individual('cycle-b')];
const CYCLE_FAMILIES = [GraphFixture.family('f:cycle-a'), GraphFixture.family('f:cycle-b')];
const CYCLE_GRAPH = GraphFixture.graph(
  [...CYCLE_INDIVIDUALS, ...CYCLE_FAMILIES],
  [
    GraphFixture.partner('i:cycle-a', 'f:cycle-a', 'male'),
    GraphFixture.child('f:cycle-a', 'i:cycle-b'),
    GraphFixture.partner('i:cycle-b', 'f:cycle-b', 'male'),
    GraphFixture.child('f:cycle-b', 'i:cycle-a'),
  ],
  [
    GraphFixture.component(
      'component:cycle',
      [...CYCLE_INDIVIDUALS, ...CYCLE_FAMILIES].map(({ id }) => id),
      [],
    ),
  ],
);

const DISCONNECTED_MEMBERS = [GraphFixture.individual('disconnected-a'), GraphFixture.individual('disconnected-b')];
const CROSS_COMPONENT_FAMILY = GraphFixture.family('f:cross-component');
const CROSS_COMPONENT_PARENT = GraphFixture.individual('cross-parent');
const CROSS_COMPONENT_CHILD = GraphFixture.individual('cross-child', 1);
const SECOND_ONE_PARENT_CHILD = GraphFixture.individual('one-parent-second-child', 1);
const ONE_PARENT_TWO_CHILDREN_GRAPH = GraphFixture.graph(
  [...ONE_PARENT_GRAPH.nodes, SECOND_ONE_PARENT_CHILD],
  [...ONE_PARENT_GRAPH.edges, GraphFixture.child(ONE_PARENT_FAMILY.id, SECOND_ONE_PARENT_CHILD.id)],
  [
    GraphFixture.component(
      'component:one-parent-two-children',
      [...ONE_PARENT_GRAPH.nodes, SECOND_ONE_PARENT_CHILD].map(({ id }) => id),
      [ONE_PARENT.id],
      0,
      1,
    ),
  ],
);
const DUPLICATE_PARENTAGE_FATHER = GraphFixture.individual('duplicate-parentage-father', 0, { gender: 'male' });
const DUPLICATE_PARENTAGE_MOTHER = GraphFixture.individual('duplicate-parentage-mother', 0, { gender: 'female' });
const DUPLICATE_PARENTAGE_CHILD = GraphFixture.individual('duplicate-parentage-child', 1);
const DUPLICATE_PARENTAGE_FAMILIES = [
  GraphFixture.family('f:duplicate-parentage-father', 0, { missingParentRoles: ['mother'] }),
  GraphFixture.family('f:duplicate-parentage-mother', 0, { missingParentRoles: ['father'] }),
];
const DUPLICATE_PARENTAGE_NODES = [
  DUPLICATE_PARENTAGE_FATHER,
  DUPLICATE_PARENTAGE_MOTHER,
  DUPLICATE_PARENTAGE_CHILD,
  ...DUPLICATE_PARENTAGE_FAMILIES,
];
const DUPLICATE_PARENTAGE_GRAPH = GraphFixture.graph(
  DUPLICATE_PARENTAGE_NODES,
  [
    GraphFixture.partner(DUPLICATE_PARENTAGE_FATHER.id, DUPLICATE_PARENTAGE_FAMILIES[0]!.id, 'male'),
    GraphFixture.child(DUPLICATE_PARENTAGE_FAMILIES[0]!.id, DUPLICATE_PARENTAGE_CHILD.id),
    GraphFixture.partner(DUPLICATE_PARENTAGE_MOTHER.id, DUPLICATE_PARENTAGE_FAMILIES[1]!.id, 'female'),
    GraphFixture.child(DUPLICATE_PARENTAGE_FAMILIES[1]!.id, DUPLICATE_PARENTAGE_CHILD.id),
  ],
  [
    GraphFixture.component(
      'component:duplicate-parentage',
      DUPLICATE_PARENTAGE_NODES.map(({ id }) => id),
      [DUPLICATE_PARENTAGE_FATHER.id, DUPLICATE_PARENTAGE_MOTHER.id],
      0,
      1,
    ),
  ],
);
const ROLE_CONFLICT_SHARED = GraphFixture.individual('role-conflict-shared');
const ROLE_CONFLICT_PARTNERS = [GraphFixture.individual('role-conflict-a'), GraphFixture.individual('role-conflict-b')];
const ROLE_CONFLICT_FAMILIES = [
  GraphFixture.family('f:role-conflict-a', 0, { origin: 'pair', pairIds: ['pair:role-a'] }),
  GraphFixture.family('f:role-conflict-b', 0, { origin: 'pair', pairIds: ['pair:role-b'] }),
];
const ROLE_CONFLICT_NODES = [ROLE_CONFLICT_SHARED, ...ROLE_CONFLICT_PARTNERS, ...ROLE_CONFLICT_FAMILIES];
const ROLE_CONFLICT_GRAPH = GraphFixture.graph(
  ROLE_CONFLICT_NODES,
  [
    GraphFixture.partner(ROLE_CONFLICT_SHARED.id, ROLE_CONFLICT_FAMILIES[0]!.id, 'male'),
    GraphFixture.partner(ROLE_CONFLICT_PARTNERS[0]!.id, ROLE_CONFLICT_FAMILIES[0]!.id, 'female'),
    GraphFixture.partner(ROLE_CONFLICT_PARTNERS[1]!.id, ROLE_CONFLICT_FAMILIES[1]!.id, 'male'),
    GraphFixture.partner(ROLE_CONFLICT_SHARED.id, ROLE_CONFLICT_FAMILIES[1]!.id, 'female'),
  ],
  [
    GraphFixture.component(
      'component:role-conflict',
      ROLE_CONFLICT_NODES.map(({ id }) => id),
      [ROLE_CONFLICT_SHARED.id, ...ROLE_CONFLICT_PARTNERS.map(({ id }) => id)],
    ),
  ],
);
const DUPLICATE_PAIR_ID_FAMILIES = [
  GraphFixture.family('f:duplicate-pair-a', 0, { origin: 'pair', pairIds: ['pair:duplicate-global'] }),
  GraphFixture.family('f:duplicate-pair-b', 0, { origin: 'pair', pairIds: ['pair:duplicate-global'] }),
];

const INVALID_GRAPH_CASES: readonly {
  readonly name: string;
  readonly graph: KinshipGraphData;
  readonly code: KinshipGraphErrorCode;
}[] = [
  {
    name: 'rejects unsupported schema versions',
    graph: { ...EMPTY_GRAPH, schemaVersion: 2 } as unknown as KinshipGraphData,
    code: 'UNSUPPORTED_SCHEMA_VERSION',
  },
  {
    name: 'rejects biological cycles even when the caller claims a successful graph',
    graph: CYCLE_GRAPH,
    code: 'INVALID_GRAPH',
  },
  {
    name: 'rejects an edge with a missing endpoint',
    graph: GraphFixture.graph(
      [SINGLE_NODE],
      [GraphFixture.child('f:missing', SINGLE_NODE.id)],
      [GraphFixture.component('component:solo', [SINGLE_NODE.id], [SINGLE_NODE.id])],
    ),
    code: 'MISSING_EDGE_NODE',
  },
  {
    name: 'rejects duplicate graph node IDs',
    graph: GraphFixture.graph(
      [SINGLE_NODE, { ...SINGLE_NODE, individualId: 'other' }],
      [],
      [GraphFixture.component('component:duplicate-node', [SINGLE_NODE.id], [SINGLE_NODE.id])],
    ),
    code: 'DUPLICATE_NODE_ID',
  },
  {
    name: 'rejects duplicate individual IDs behind distinct node IDs',
    graph: GraphFixture.graph(
      [SINGLE_NODE, { ...SINGLE_NODE, id: 'i:other-node' }],
      [],
      [GraphFixture.component('component:duplicate-individual', [SINGLE_NODE.id, 'i:other-node'], [SINGLE_NODE.id])],
    ),
    code: 'DUPLICATE_INDIVIDUAL_ID',
  },
  {
    name: 'rejects duplicate edge IDs',
    graph: GraphFixture.graph(
      ONE_PARENT_GRAPH.nodes,
      [ONE_PARENT_GRAPH.edges[0]!, { ...ONE_PARENT_GRAPH.edges[1]!, id: ONE_PARENT_GRAPH.edges[0]!.id }],
      ONE_PARENT_GRAPH.components,
    ),
    code: 'DUPLICATE_EDGE_ID',
  },
  {
    name: 'rejects duplicate semantic relationships behind distinct edge IDs',
    graph: GraphFixture.graph(
      ONE_PARENT_GRAPH.nodes,
      [
        ONE_PARENT_GRAPH.edges[0]!,
        GraphFixture.partner(ONE_PARENT.id, ONE_PARENT_FAMILY.id, 'female', 'edge:duplicate-semantic-relationship'),
        ONE_PARENT_GRAPH.edges[1]!,
      ],
      ONE_PARENT_GRAPH.components,
    ),
    code: 'INVALID_EDGE',
  },
  {
    name: 'rejects duplicate partner roles within one family',
    graph: GraphFixture.graph(
      PAIR_GRAPH.nodes,
      [
        PAIR_GRAPH.edges[0]!,
        GraphFixture.partner(PAIR_INDIVIDUALS[1]!.id, PAIR_FAMILY.id, 'male', 'edge:duplicate-partner-role'),
      ],
      PAIR_GRAPH.components,
    ),
    code: 'INVALID_EDGE',
  },
  {
    name: 'rejects duplicate family metadata values',
    graph: GraphFixture.graph(
      PAIR_GRAPH.nodes.map((node) =>
        node.kind === 'family'
          ? {
              ...node,
              pairIds: ['pair:duplicate', 'pair:duplicate'],
            }
          : node,
      ),
      PAIR_GRAPH.edges,
      PAIR_GRAPH.components,
    ),
    code: 'INVALID_GRAPH',
  },
  {
    name: 'rejects family origin metadata that contradicts pair topology',
    graph: GraphFixture.graph(
      PAIR_GRAPH.nodes.map((node) =>
        node.kind === 'family'
          ? {
              ...node,
              pairIds: [],
            }
          : node,
      ),
      PAIR_GRAPH.edges,
      PAIR_GRAPH.components,
    ),
    code: 'INVALID_GRAPH',
  },
  {
    name: 'rejects a missing-parent role that contradicts the known partner role',
    graph: GraphFixture.graph(
      ONE_PARENT_GRAPH.nodes.map((node) =>
        node.kind === 'family'
          ? {
              ...node,
              missingParentRoles: ['father'],
            }
          : node,
      ),
      ONE_PARENT_GRAPH.edges,
      ONE_PARENT_GRAPH.components,
    ),
    code: 'INVALID_GRAPH',
  },
  {
    name: 'rejects multiple children assigned to one unknown co-parent',
    graph: ONE_PARENT_TWO_CHILDREN_GRAPH,
    code: 'INVALID_GRAPH',
  },
  {
    name: 'rejects one individual assigned to multiple biological families',
    graph: DUPLICATE_PARENTAGE_GRAPH,
    code: 'INVALID_GRAPH',
  },
  {
    name: 'rejects one individual with inconsistent partner roles across families',
    graph: ROLE_CONFLICT_GRAPH,
    code: 'INVALID_GRAPH',
  },
  {
    name: 'rejects a Pair ID assigned to multiple families',
    graph: GraphFixture.graph(
      [ROLE_CONFLICT_SHARED, ...ROLE_CONFLICT_PARTNERS, ...DUPLICATE_PAIR_ID_FAMILIES],
      [
        GraphFixture.partner(ROLE_CONFLICT_SHARED.id, DUPLICATE_PAIR_ID_FAMILIES[0]!.id, 'male'),
        GraphFixture.partner(ROLE_CONFLICT_PARTNERS[0]!.id, DUPLICATE_PAIR_ID_FAMILIES[0]!.id, 'female'),
        GraphFixture.partner(ROLE_CONFLICT_SHARED.id, DUPLICATE_PAIR_ID_FAMILIES[1]!.id, 'male'),
        GraphFixture.partner(ROLE_CONFLICT_PARTNERS[1]!.id, DUPLICATE_PAIR_ID_FAMILIES[1]!.id, 'female'),
      ],
      [
        GraphFixture.component(
          'component:duplicate-pair-id',
          [ROLE_CONFLICT_SHARED, ...ROLE_CONFLICT_PARTNERS, ...DUPLICATE_PAIR_ID_FAMILIES].map(({ id }) => id),
          [ROLE_CONFLICT_SHARED.id, ...ROLE_CONFLICT_PARTNERS.map(({ id }) => id)],
        ),
      ],
    ),
    code: 'INVALID_GRAPH',
  },
  {
    name: 'rejects lineageDepth values that contradict biological topology',
    graph: GraphFixture.graph(
      [{ ...SINGLE_NODE, lineageDepth: 1 }],
      [],
      [GraphFixture.component('component:wrong-root-depth', [SINGLE_NODE.id], [SINGLE_NODE.id], 1, 1)],
    ),
    code: 'INVALID_GRAPH',
  },
  {
    name: 'rejects duplicate component IDs',
    graph: GraphFixture.graph(
      DISCONNECTED_MEMBERS,
      [],
      [
        GraphFixture.component('component:duplicate', [DISCONNECTED_MEMBERS[0]!.id], [DISCONNECTED_MEMBERS[0]!.id]),
        GraphFixture.component('component:duplicate', [DISCONNECTED_MEMBERS[1]!.id], [DISCONNECTED_MEMBERS[1]!.id]),
      ],
    ),
    code: 'DUPLICATE_COMPONENT_ID',
  },
  {
    name: 'rejects nodes omitted from component membership',
    graph: GraphFixture.graph([SINGLE_NODE], [], []),
    code: 'INVALID_COMPONENT',
  },
  {
    name: 'rejects duplicate node membership across components',
    graph: GraphFixture.graph(
      [SINGLE_NODE],
      [],
      [
        GraphFixture.component('component:first', [SINGLE_NODE.id], [SINGLE_NODE.id]),
        GraphFixture.component('component:second', [SINGLE_NODE.id], [SINGLE_NODE.id]),
      ],
    ),
    code: 'INVALID_COMPONENT',
  },
  {
    name: 'rejects edges crossing declared component boundaries',
    graph: GraphFixture.graph(
      [CROSS_COMPONENT_PARENT, CROSS_COMPONENT_CHILD, CROSS_COMPONENT_FAMILY],
      [
        GraphFixture.partner(CROSS_COMPONENT_PARENT.id, CROSS_COMPONENT_FAMILY.id, 'male'),
        GraphFixture.child(CROSS_COMPONENT_FAMILY.id, CROSS_COMPONENT_CHILD.id),
      ],
      [
        GraphFixture.component('component:cross-parent', [CROSS_COMPONENT_PARENT.id], [CROSS_COMPONENT_PARENT.id]),
        GraphFixture.component(
          'component:cross-family',
          [CROSS_COMPONENT_FAMILY.id, CROSS_COMPONENT_CHILD.id],
          [],
          0,
          1,
        ),
      ],
    ),
    code: 'INVALID_COMPONENT',
  },
  {
    name: 'rejects empty component records',
    graph: GraphFixture.graph([], [], [GraphFixture.component('component:empty', [], [])]),
    code: 'INVALID_COMPONENT',
  },
  {
    name: 'rejects disconnected nodes grouped into one component',
    graph: GraphFixture.graph(
      DISCONNECTED_MEMBERS,
      [],
      [
        GraphFixture.component(
          'component:not-connected',
          DISCONNECTED_MEMBERS.map(({ id }) => id),
          DISCONNECTED_MEMBERS.map(({ id }) => id),
        ),
      ],
    ),
    code: 'INVALID_COMPONENT',
  },
  {
    name: 'rejects component roots that do not match biological roots',
    graph: GraphFixture.graph(
      [SINGLE_NODE],
      [],
      [GraphFixture.component('component:wrong-roots', [SINGLE_NODE.id], [])],
    ),
    code: 'INVALID_COMPONENT',
  },
  {
    name: 'rejects component lineage bounds that do not match its nodes',
    graph: GraphFixture.graph(
      [SINGLE_NODE],
      [],
      [GraphFixture.component('component:wrong-depth', [SINGLE_NODE.id], [SINGLE_NODE.id], 1, 1)],
    ),
    code: 'INVALID_COMPONENT',
  },
  {
    name: 'rejects a family-only component with no biological root',
    graph: GraphFixture.graph(
      [GraphFixture.family('f:rootless')],
      [],
      [GraphFixture.component('component:rootless', ['f:rootless'], ['f:rootless'])],
    ),
    code: 'INVALID_COMPONENT',
  },
];

describe('KinshipGraphLayoutEngine graph validation', () => {
  INVALID_GRAPH_CASES.forEach(({ name, graph, code }) => {
    test(name, () => {
      let thrown: unknown;
      try {
        new KinshipGraphLayoutEngine().layout({ graph });
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBeInstanceOf(KinshipGraphError);
      expect((thrown as KinshipGraphError).code).toBe(code);
    });
  });

  test('rejects sparse graph collections instead of invoking missing entries', () => {
    const sparseNodes = Array.from({ length: 1 }, () => SINGLE_NODE);
    delete sparseNodes[0];
    const graph = {
      schemaVersion: 1,
      nodes: sparseNodes,
      edges: [],
      components: [],
    } satisfies KinshipGraphData;
    let thrown: unknown;

    try {
      new KinshipGraphLayoutEngine().layout({ graph });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(KinshipGraphError);
    expect((thrown as KinshipGraphError).code).toBe('INVALID_GRAPH');
  });

  test('captures graph, record, collection, and focus accessors exactly once', () => {
    const reads = new Map<string, number>();
    const node = {} as Record<string, unknown>;
    Object.entries(SINGLE_NODE).forEach(([key, value]) => {
      Object.defineProperty(node, key, {
        enumerable: true,
        get: () => {
          reads.set(`node.${key}`, (reads.get(`node.${key}`) ?? 0) + 1);
          return value;
        },
      });
    });
    const sourceComponent = SINGLE_GRAPH.components[0]!;
    const component = {} as Record<string, unknown>;
    Object.entries(sourceComponent).forEach(([key, value]) => {
      Object.defineProperty(component, key, {
        enumerable: true,
        get: () => {
          reads.set(`component.${key}`, (reads.get(`component.${key}`) ?? 0) + 1);
          return value;
        },
      });
    });
    const graph = {
      get schemaVersion() {
        reads.set('graph.schemaVersion', (reads.get('graph.schemaVersion') ?? 0) + 1);
        return 1 as const;
      },
      get nodes() {
        reads.set('graph.nodes', (reads.get('graph.nodes') ?? 0) + 1);
        return [node as unknown as KinshipGraphNode];
      },
      get edges() {
        reads.set('graph.edges', (reads.get('graph.edges') ?? 0) + 1);
        return [];
      },
      get components() {
        reads.set('graph.components', (reads.get('graph.components') ?? 0) + 1);
        return [component as unknown as KinshipGraphComponent];
      },
    } satisfies KinshipGraphData;
    const input = {
      get graph() {
        reads.set('input.graph', (reads.get('input.graph') ?? 0) + 1);
        return graph;
      },
      get focusId() {
        reads.set('input.focusId', (reads.get('input.focusId') ?? 0) + 1);
        return 'solo';
      },
      get includePartners() {
        reads.set('input.includePartners', (reads.get('input.includePartners') ?? 0) + 1);
        return true;
      },
      get includeSiblings() {
        reads.set('input.includeSiblings', (reads.get('input.includeSiblings') ?? 0) + 1);
        return true;
      },
      get depth() {
        reads.set('input.depth', (reads.get('input.depth') ?? 0) + 1);
        return 0;
      },
    };

    const layout = new KinshipGraphLayoutEngine().layout(input);

    expect(layout.individuals).toHaveLength(1);
    expect(Array.from(reads.values()).every((count) => count === 1)).toBe(true);
    expect(Array.from(reads.keys()).sort()).toEqual(
      [
        'component.id',
        'component.maxLineageDepth',
        'component.minLineageDepth',
        'component.nodeIds',
        'component.rootNodeIds',
        'graph.components',
        'graph.edges',
        'graph.nodes',
        'graph.schemaVersion',
        'input.depth',
        'input.focusId',
        'input.graph',
        'input.includePartners',
        'input.includeSiblings',
        'node.gender',
        'node.id',
        'node.individualId',
        'node.kind',
        'node.lineageDepth',
        'node.resolution',
      ].sort(),
    );
  });

  test('captures family, edge, and nested collection accessors exactly once', () => {
    const reads = new Map<string, number>();
    const father = GraphFixture.individual('access-father', 0, { gender: 'male' });
    const mother = GraphFixture.individual('access-mother', 0, { gender: 'female' });
    const child = GraphFixture.individual('access-child', 1);
    const pairIds = new Proxy(['access-pair'], {
      get: (target, property, receiver) => {
        if (property === 'length' || property === '0') {
          reads.set(`pairIds.${String(property)}`, (reads.get(`pairIds.${String(property)}`) ?? 0) + 1);
        }
        return Reflect.get(target, property, receiver);
      },
      getOwnPropertyDescriptor: (target, property) => {
        if (property === '0') reads.set('pairIds.own.0', (reads.get('pairIds.own.0') ?? 0) + 1);
        return Reflect.getOwnPropertyDescriptor(target, property);
      },
    });
    const missingParentRoles = new Proxy([] as Array<'father' | 'mother'>, {
      get: (target, property, receiver) => {
        if (property === 'length') {
          reads.set('missingParentRoles.length', (reads.get('missingParentRoles.length') ?? 0) + 1);
        }
        return Reflect.get(target, property, receiver);
      },
    });
    const familySource = GraphFixture.family('family:access', 0, {
      pairIds,
      origin: 'both',
      missingParentRoles,
    });
    const family = new Proxy(familySource, {
      get: (target, property, receiver) => {
        if (typeof property === 'string') {
          reads.set(`family.${property}`, (reads.get(`family.${property}`) ?? 0) + 1);
        }
        return Reflect.get(target, property, receiver);
      },
    });
    const edgeSources = [
      GraphFixture.partner(father.id, familySource.id, 'male', 'edge:access-father'),
      GraphFixture.partner(mother.id, familySource.id, 'female', 'edge:access-mother'),
      GraphFixture.child(familySource.id, child.id, 'edge:access-child'),
    ];
    const edges = edgeSources.map(
      (edge, index) =>
        new Proxy(edge, {
          get: (target, property, receiver) => {
            if (typeof property === 'string') {
              reads.set(`edge.${index}.${property}`, (reads.get(`edge.${index}.${property}`) ?? 0) + 1);
            }
            return Reflect.get(target, property, receiver);
          },
        }),
    );
    const componentNodeIds = new Proxy([father.id, mother.id, child.id, familySource.id], {
      get: (target, property, receiver) => {
        if (property === 'length' || /^[0-3]$/u.test(String(property))) {
          reads.set(`nodeIds.${String(property)}`, (reads.get(`nodeIds.${String(property)}`) ?? 0) + 1);
        }
        return Reflect.get(target, property, receiver);
      },
      getOwnPropertyDescriptor: (target, property) => {
        if (/^[0-3]$/u.test(String(property))) {
          reads.set(`nodeIds.own.${String(property)}`, (reads.get(`nodeIds.own.${String(property)}`) ?? 0) + 1);
        }
        return Reflect.getOwnPropertyDescriptor(target, property);
      },
    });
    const componentRootNodeIds = new Proxy([father.id, mother.id], {
      get: (target, property, receiver) => {
        if (property === 'length' || /^[0-1]$/u.test(String(property))) {
          reads.set(`rootNodeIds.${String(property)}`, (reads.get(`rootNodeIds.${String(property)}`) ?? 0) + 1);
        }
        return Reflect.get(target, property, receiver);
      },
      getOwnPropertyDescriptor: (target, property) => {
        if (/^[0-1]$/u.test(String(property))) {
          reads.set(`rootNodeIds.own.${String(property)}`, (reads.get(`rootNodeIds.own.${String(property)}`) ?? 0) + 1);
        }
        return Reflect.getOwnPropertyDescriptor(target, property);
      },
    });
    const componentSource = GraphFixture.component('component:access', componentNodeIds, componentRootNodeIds, 0, 1);
    const component = new Proxy(componentSource, {
      get: (target, property, receiver) => {
        if (typeof property === 'string') {
          reads.set(`component.${property}`, (reads.get(`component.${property}`) ?? 0) + 1);
        }
        return Reflect.get(target, property, receiver);
      },
    });
    const nodeCollection = new Proxy([father, mother, child, family], {
      get: (target, property, receiver) => {
        if (property === 'length' || /^[0-3]$/u.test(String(property))) {
          reads.set(`nodes.${String(property)}`, (reads.get(`nodes.${String(property)}`) ?? 0) + 1);
        }
        return Reflect.get(target, property, receiver);
      },
    });
    const edgeCollection = new Proxy(edges, {
      get: (target, property, receiver) => {
        if (property === 'length' || /^[0-2]$/u.test(String(property))) {
          reads.set(`edges.${String(property)}`, (reads.get(`edges.${String(property)}`) ?? 0) + 1);
        }
        return Reflect.get(target, property, receiver);
      },
    });
    const componentCollection = new Proxy([component], {
      get: (target, property, receiver) => {
        if (property === 'length' || property === '0') {
          reads.set(`components.${String(property)}`, (reads.get(`components.${String(property)}`) ?? 0) + 1);
        }
        return Reflect.get(target, property, receiver);
      },
    });

    const layout = new KinshipGraphLayoutEngine().layout({
      graph: {
        schemaVersion: 1,
        nodes: nodeCollection,
        edges: edgeCollection,
        components: componentCollection,
      },
    });

    expect(layout.individuals).toHaveLength(3);
    expect(layout.families).toHaveLength(1);
    expect(layout.edges).toHaveLength(3);
    expect(reads.get('edge.2.role')).toBeUndefined();
    expect(Array.from(reads.values()).every((count) => count === 1)).toBe(true);
  });

  test('preserves lazy validation precedence while snapshotting accessors', () => {
    const marker = new Error('later getter must not run');
    let unsupportedSchemaLaterReads = 0;
    const unsupportedSchema = {
      schemaVersion: 2,
      get nodes() {
        unsupportedSchemaLaterReads += 1;
        throw marker;
      },
    } as unknown as KinshipGraphData;
    let unsupportedSchemaError: unknown;
    try {
      new KinshipGraphLayoutEngine().layout({ graph: unsupportedSchema });
    } catch (error) {
      unsupportedSchemaError = error;
    }

    let invalidNodeLaterReads = 0;
    const invalidNode = {
      id: '',
      get lineageDepth() {
        invalidNodeLaterReads += 1;
        throw marker;
      },
    };
    let invalidNodeError: unknown;
    try {
      new KinshipGraphLayoutEngine().layout({
        graph: {
          schemaVersion: 1,
          nodes: [invalidNode as unknown as KinshipGraphNode],
          edges: [],
          components: [],
        },
      });
    } catch (error) {
      invalidNodeError = error;
    }

    let invalidEdgeLaterReads = 0;
    const invalidEdge = {
      id: '',
      get sourceNodeId() {
        invalidEdgeLaterReads += 1;
        throw marker;
      },
    };
    let invalidEdgeError: unknown;
    try {
      new KinshipGraphLayoutEngine().layout({
        graph: {
          schemaVersion: 1,
          nodes: [SINGLE_NODE],
          edges: [invalidEdge as unknown as KinshipGraphEdge],
          components: SINGLE_GRAPH.components,
        },
      });
    } catch (error) {
      invalidEdgeError = error;
    }

    let invalidComponentLaterReads = 0;
    const invalidComponent = {
      id: '',
      get nodeIds() {
        invalidComponentLaterReads += 1;
        throw marker;
      },
    };
    let invalidComponentError: unknown;
    try {
      new KinshipGraphLayoutEngine().layout({
        graph: {
          schemaVersion: 1,
          nodes: [SINGLE_NODE],
          edges: [],
          components: [invalidComponent as unknown as KinshipGraphComponent],
        },
      });
    } catch (error) {
      invalidComponentError = error;
    }

    let siblingReads = 0;
    let focusOptionError: unknown;
    try {
      new KinshipGraphLayoutEngine().layout({
        graph: SINGLE_GRAPH,
        includePartners: false,
        get includeSiblings(): boolean {
          siblingReads += 1;
          throw marker;
        },
      });
    } catch (error) {
      focusOptionError = error;
    }

    expect(unsupportedSchemaError).toBeInstanceOf(KinshipGraphError);
    expect((unsupportedSchemaError as KinshipGraphError).code).toBe('UNSUPPORTED_SCHEMA_VERSION');
    expect(unsupportedSchemaLaterReads).toBe(0);
    expect(invalidNodeError).toBeInstanceOf(KinshipGraphError);
    expect((invalidNodeError as KinshipGraphError).code).toBe('INVALID_GRAPH');
    expect(invalidNodeLaterReads).toBe(0);
    expect(invalidEdgeError).toBeInstanceOf(KinshipGraphError);
    expect((invalidEdgeError as KinshipGraphError).code).toBe('INVALID_EDGE');
    expect(invalidEdgeLaterReads).toBe(0);
    expect(invalidComponentError).toBeInstanceOf(KinshipGraphError);
    expect((invalidComponentError as KinshipGraphError).code).toBe('INVALID_COMPONENT');
    expect(invalidComponentLaterReads).toBe(0);
    expect(focusOptionError).toBeInstanceOf(KinshipGraphError);
    expect((focusOptionError as KinshipGraphError).code).toBe('FOCUS_OPTIONS_REQUIRE_FOCUS_ID');
    expect(siblingReads).toBe(0);
  });

  test('handles a deep lineage iteratively without recursion overflow', () => {
    const generationCount = 10_000;
    const individuals = Array.from({ length: generationCount }, (_value, index) =>
      GraphFixture.individual(`deep:${index}`, index, { gender: 'male' }),
    );
    const families = Array.from({ length: generationCount - 1 }, (_value, index) =>
      GraphFixture.family(`f:deep:${index}`, index, { missingParentRoles: ['mother'] }),
    );
    const edges = families.reduce<KinshipGraphEdge[]>((result, family, index) => {
      result.push(GraphFixture.partner(individuals[index]!.id, family.id, 'male'));
      result.push(GraphFixture.child(family.id, individuals[index + 1]!.id));
      return result;
    }, []);
    const graph = GraphFixture.graph([...individuals, ...families], edges, [
      GraphFixture.component(
        'component:deep',
        [...individuals, ...families].map(({ id }) => id),
        [individuals[0]!.id],
        0,
        generationCount - 1,
      ),
    ]);

    const layout = new KinshipGraphLayoutEngine({
      maxVisibleNodes: Number.POSITIVE_INFINITY,
      maxVisibleEdges: Number.POSITIVE_INFINITY,
    }).layout({ graph });

    expect(layout.individuals).toHaveLength(generationCount);
    expect(layout.families).toHaveLength(generationCount - 1);
    expect(layout.edges).toHaveLength((generationCount - 1) * 2);
    expect(layout.individuals.at(-1)!.y).toBeGreaterThan(layout.individuals[0]!.y);
    expect([layout.width, layout.height, layout.individuals.at(-1)!.y].every(Number.isFinite)).toBe(true);
  }, 30_000);
});
