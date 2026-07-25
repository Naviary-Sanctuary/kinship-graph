import { describe, expect, test } from 'bun:test';

import { KinshipGraphError } from '../src/error.js';
import { KinshipGraphLayoutEngine } from '../src/layout.js';
import type {
  KinshipGraphComponent,
  KinshipGraphData,
  KinshipGraphEdge,
  KinshipGraphErrorCode,
  KinshipGraphFamilyNode,
  KinshipGraphIndividualNode,
  KinshipGraphLayout,
  KinshipGraphNode,
} from '../src/model.js';

class GraphFixture {
  static individual(
    individualId: string,
    lineageDepth = 0,
    options: {
      readonly gender?: 'male' | 'female' | 'unknown';
      readonly resolution?: 'resolved' | 'unresolved';
    } = {},
  ): KinshipGraphIndividualNode {
    return {
      id: `i:${individualId}`,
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
      readonly origin?: 'parentage' | 'pair' | 'both';
      readonly pairIds?: readonly string[];
      readonly missingParentRoles?: readonly ('father' | 'mother')[];
    } = {},
  ): KinshipGraphFamilyNode {
    return {
      id: `f:${id}`,
      kind: 'family',
      pairIds: options.pairIds ?? [],
      origin: options.origin ?? 'parentage',
      missingParentRoles: options.missingParentRoles ?? [],
      lineageDepth,
    };
  }

  static partner(
    individual: KinshipGraphIndividualNode,
    family: KinshipGraphFamilyNode,
    role: 'male' | 'female',
  ): KinshipGraphEdge {
    return {
      id: `e:partner:${individual.individualId}:${family.id}:${role}`,
      kind: 'partner',
      sourceNodeId: individual.id,
      targetNodeId: family.id,
      role,
    };
  }

  static child(family: KinshipGraphFamilyNode, individual: KinshipGraphIndividualNode): KinshipGraphEdge {
    return {
      id: `e:child:${family.id}:${individual.individualId}`,
      kind: 'child',
      sourceNodeId: family.id,
      targetNodeId: individual.id,
    };
  }

  static component(
    id: string,
    nodes: readonly KinshipGraphNode[],
    rootNodeIds: readonly string[],
    minLineageDepth: number,
    maxLineageDepth: number,
  ): KinshipGraphComponent {
    return {
      id: `component:${id}`,
      nodeIds: nodes.map((node) => node.id),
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

const ROWAN = GraphFixture.individual('rowan', 0, { gender: 'male' });
const IRIS = GraphFixture.individual('iris', 0, { gender: 'female' });
const ELIAS = GraphFixture.individual('elias', 1, { gender: 'male' });
const MARA = GraphFixture.individual('mara', 0, { gender: 'female' });
const NOA = GraphFixture.individual('noa', 2, { gender: 'male' });
const LUCA = GraphFixture.individual('luca', 2, { gender: 'male' });
const SORA = GraphFixture.individual('sora', 0, { gender: 'female' });
const AVA = GraphFixture.individual('ava', 0, { gender: 'female' });
const KAI = GraphFixture.individual('kai', 3, { gender: 'male' });
const MIA = GraphFixture.individual('mia', 3, { gender: 'female' });
const NORI = GraphFixture.individual('nori', 3, {
  resolution: 'unresolved',
});

const ROWAN_IRIS = GraphFixture.family('rowan-iris', 0, {
  origin: 'both',
  pairIds: ['pair:rowan-iris'],
});
const ELIAS_MARA = GraphFixture.family('elias-mara', 1, {
  origin: 'both',
  pairIds: ['pair:elias-mara'],
});
const NOA_SORA = GraphFixture.family('noa-sora', 2, {
  origin: 'both',
  pairIds: ['pair:noa-sora'],
});
const NOA_AVA = GraphFixture.family('noa-ava', 2, {
  origin: 'pair',
  pairIds: ['pair:noa-ava'],
});
const LUCA_UNKNOWN = GraphFixture.family('luca-unknown', 2, {
  missingParentRoles: ['mother'],
});

const REFERENCE_INDIVIDUALS = [ROWAN, IRIS, ELIAS, MARA, NOA, LUCA, SORA, AVA, KAI, MIA, NORI] as const;
const REFERENCE_FAMILIES = [ROWAN_IRIS, ELIAS_MARA, NOA_SORA, NOA_AVA, LUCA_UNKNOWN] as const;
const REFERENCE_NODES = [...REFERENCE_INDIVIDUALS, ...REFERENCE_FAMILIES] as const;
const REFERENCE_EDGES = [
  GraphFixture.partner(ROWAN, ROWAN_IRIS, 'male'),
  GraphFixture.partner(IRIS, ROWAN_IRIS, 'female'),
  GraphFixture.child(ROWAN_IRIS, ELIAS),
  GraphFixture.partner(ELIAS, ELIAS_MARA, 'male'),
  GraphFixture.partner(MARA, ELIAS_MARA, 'female'),
  GraphFixture.child(ELIAS_MARA, NOA),
  GraphFixture.child(ELIAS_MARA, LUCA),
  GraphFixture.partner(NOA, NOA_SORA, 'male'),
  GraphFixture.partner(SORA, NOA_SORA, 'female'),
  GraphFixture.child(NOA_SORA, KAI),
  GraphFixture.child(NOA_SORA, MIA),
  GraphFixture.partner(NOA, NOA_AVA, 'male'),
  GraphFixture.partner(AVA, NOA_AVA, 'female'),
  GraphFixture.partner(LUCA, LUCA_UNKNOWN, 'male'),
  GraphFixture.child(LUCA_UNKNOWN, NORI),
] as const;
const REFERENCE_COMPONENT = GraphFixture.component(
  'reference',
  REFERENCE_NODES,
  [ROWAN.id, IRIS.id, MARA.id, SORA.id, AVA.id],
  0,
  3,
);
const REFERENCE_GRAPH = GraphFixture.graph(REFERENCE_NODES, REFERENCE_EDGES, [REFERENCE_COMPONENT]);

const CHAIN_INDIVIDUALS = ['great', 'grand', 'parent', 'focus', 'child', 'grandchild'].map((id, lineageDepth) =>
  GraphFixture.individual(id, lineageDepth, { gender: 'male' }),
);
const CHAIN_FAMILIES = CHAIN_INDIVIDUALS.slice(0, -1).map((individual, index) =>
  GraphFixture.family(`${individual.individualId}-family`, index, {
    missingParentRoles: ['mother'],
  }),
);
const CHAIN_EDGES = CHAIN_FAMILIES.flatMap((family, index) => [
  GraphFixture.partner(CHAIN_INDIVIDUALS[index]!, family, 'male'),
  GraphFixture.child(family, CHAIN_INDIVIDUALS[index + 1]!),
]);
const CHAIN_NODES = [...CHAIN_INDIVIDUALS, ...CHAIN_FAMILIES];
const CHAIN_GRAPH = GraphFixture.graph(CHAIN_NODES, CHAIN_EDGES, [
  GraphFixture.component('chain', CHAIN_NODES, [CHAIN_INDIVIDUALS[0]!.id], 0, 5),
]);

const SINGLE_PARENT = GraphFixture.individual('single-parent', 0, { gender: 'male' });
const SINGLE_CHILD = GraphFixture.individual('single-child', 1);
const SINGLE_PARENT_FAMILY = GraphFixture.family('single-parent-family', 0, {
  missingParentRoles: ['mother'],
});
const SINGLE_PARENT_NODES = [SINGLE_PARENT, SINGLE_CHILD, SINGLE_PARENT_FAMILY] as const;
const SINGLE_PARENT_GRAPH = GraphFixture.graph(
  SINGLE_PARENT_NODES,
  [
    GraphFixture.partner(SINGLE_PARENT, SINGLE_PARENT_FAMILY, 'male'),
    GraphFixture.child(SINGLE_PARENT_FAMILY, SINGLE_CHILD),
  ],
  [GraphFixture.component('single-parent', SINGLE_PARENT_NODES, [SINGLE_PARENT.id], 0, 1)],
);

const PAIR_MALE = GraphFixture.individual('pair-male', 0, { gender: 'male' });
const PAIR_FEMALE = GraphFixture.individual('pair-female', 0, { gender: 'female' });
const PAIR_FAMILY = GraphFixture.family('childless-pair', 0, {
  origin: 'pair',
  pairIds: ['pair:childless'],
});
const PAIR_NODES = [PAIR_MALE, PAIR_FEMALE, PAIR_FAMILY] as const;
const PAIR_GRAPH = GraphFixture.graph(
  PAIR_NODES,
  [GraphFixture.partner(PAIR_MALE, PAIR_FAMILY, 'male'), GraphFixture.partner(PAIR_FEMALE, PAIR_FAMILY, 'female')],
  [GraphFixture.component('pair', PAIR_NODES, [PAIR_MALE.id, PAIR_FEMALE.id], 0, 0)],
);

const EMPTY_GRAPH = GraphFixture.graph([], [], []);
const ISOLATED_A = GraphFixture.individual('isolated-a');
const ISOLATED_B = GraphFixture.individual('isolated-b');
const DISCONNECTED_GRAPH = GraphFixture.graph(
  [ISOLATED_B, ISOLATED_A],
  [],
  [
    GraphFixture.component('z', [ISOLATED_B], [ISOLATED_B.id], 0, 0),
    GraphFixture.component('a', [ISOLATED_A], [ISOLATED_A.id], 0, 0),
  ],
);

describe('KinshipGraphLayoutEngine pedigree layout', () => {
  test('lays out empty and isolated graphs without manufacturing relationships', () => {
    const empty = new KinshipGraphLayoutEngine().layout({ graph: EMPTY_GRAPH });
    const isolated = new KinshipGraphLayoutEngine().layout({
      graph: GraphFixture.graph(
        [ISOLATED_A],
        [],
        [GraphFixture.component('isolated', [ISOLATED_A], [ISOLATED_A.id], 0, 0)],
      ),
    });

    expect(empty.individuals).toEqual([]);
    expect(empty.families).toEqual([]);
    expect(empty.edges).toEqual([]);
    expect(empty.components).toEqual([]);
    expect([empty.width, empty.height]).toEqual([112, 112]);
    expect(isolated.individuals).toHaveLength(1);
    expect(isolated.families).toEqual([]);
    expect(isolated.edges).toEqual([]);
    expect([isolated.width, isolated.height].every(Number.isFinite)).toBe(true);
  });

  test('places every visible couple on one row even when an external partner has lineageDepth zero', () => {
    const layout = new KinshipGraphLayoutEngine().layout({ graph: REFERENCE_GRAPH });
    const individualByOccurrenceId = new Map(
      layout.individuals.map((individual) => [individual.occurrenceId, individual] as const),
    );

    layout.families
      .filter((family) => family.partnerNodeIds.length === 2)
      .forEach((family) => {
        const partnerEdges = layout.edges.filter(
          ({ edge, targetOccurrenceId }) =>
            edge.kind === 'partner' &&
            edge.targetNodeId === family.node.id &&
            targetOccurrenceId === family.occurrenceId,
        );
        const partners = partnerEdges.map(({ sourceOccurrenceId }) => individualByOccurrenceId.get(sourceOccurrenceId));
        const partnerXs = partners.map((partner) => partner?.x ?? Number.NaN);

        expect(partners).toHaveLength(2);
        expect(partners.every((partner) => partner?.y === family.y)).toBe(true);
        expect(family.x).toBeGreaterThan(Math.min(...partnerXs));
        expect(family.x).toBeLessThan(Math.max(...partnerXs));
        expect(partnerEdges.every(({ points }) => points.every(({ y }) => y === family.y))).toBe(true);
      });

    const elias = layout.individuals.find(({ node }) => node.individualId === ELIAS.individualId);
    const mara = layout.individuals.find(({ node }) => node.individualId === MARA.individualId);
    const noa = layout.individuals.find(({ node }) => node.individualId === NOA.individualId);
    const sora = layout.individuals.find(({ node }) => node.individualId === SORA.individualId);

    expect(elias?.node.lineageDepth).toBe(1);
    expect(mara?.node.lineageDepth).toBe(0);
    expect(elias?.y).toBe(mara?.y);
    expect(noa?.node.lineageDepth).toBe(2);
    expect(sora?.node.lineageDepth).toBe(0);
    expect(noa?.y).toBe(sora?.y);
  });

  test('keeps the shared person between multiple partners without an outer corridor', () => {
    const layout = new KinshipGraphLayoutEngine().layout({ graph: REFERENCE_GRAPH });
    const noaOccurrences = layout.individuals.filter(({ node }) => node.individualId === NOA.individualId);
    const ava = layout.individuals.find(({ node }) => node.individualId === AVA.individualId);
    const sora = layout.individuals.find(({ node }) => node.individualId === SORA.individualId);
    const noa = noaOccurrences[0];
    const multiPartnerEdges = layout.edges.filter(
      ({ edge }) =>
        edge.kind === 'partner' &&
        edge.sourceNodeId === NOA.id &&
        (edge.targetNodeId === NOA_AVA.id || edge.targetNodeId === NOA_SORA.id),
    );

    expect(noaOccurrences).toHaveLength(1);
    expect(noa?.y).toBe(ava?.y);
    expect(noa?.y).toBe(sora?.y);
    expect(noa?.x).toBeGreaterThan(Math.min(ava?.x ?? Number.NaN, sora?.x ?? Number.NaN));
    expect(noa?.x).toBeLessThan(Math.max(ava?.x ?? Number.NaN, sora?.x ?? Number.NaN));
    expect(multiPartnerEdges).toHaveLength(2);
    expect(multiPartnerEdges.every(({ points }) => points.length === 2)).toBe(true);
    expect(multiPartnerEdges.every(({ points }) => points.every(({ y }) => y === (points[0]?.y ?? Number.NaN)))).toBe(
      true,
    );
  });

  test('places children below their family and keeps routes inside finite component bounds', () => {
    const layout = new KinshipGraphLayoutEngine().layout({ graph: REFERENCE_GRAPH });
    const familyByOccurrenceId = new Map(layout.families.map((family) => [family.occurrenceId, family] as const));
    const individualByOccurrenceId = new Map(
      layout.individuals.map((individual) => [individual.occurrenceId, individual] as const),
    );
    const allCoordinates = [
      layout.width,
      layout.height,
      ...layout.individuals.flatMap(({ x, y, width, height }) => [x, y, width, height]),
      ...layout.families.flatMap(({ x, y }) => [x, y]),
      ...layout.edges.flatMap(({ points }) => points.flatMap(({ x, y }) => [x, y])),
    ];

    layout.edges
      .filter(({ edge }) => edge.kind === 'child')
      .forEach(({ sourceOccurrenceId, targetOccurrenceId, points, path }) => {
        const family = familyByOccurrenceId.get(sourceOccurrenceId);
        const child = individualByOccurrenceId.get(targetOccurrenceId);

        expect(family).toBeDefined();
        expect(child).toBeDefined();
        expect(child!.y).toBeGreaterThan(family!.y);
        expect(points[0]).toEqual({ x: family!.x, y: family!.y });
        expect(points.at(-1)).toEqual({ x: child!.x, y: child!.y });
        expect(path).toMatch(/^M /);
        expect(path).not.toMatch(/NaN|Infinity/);
      });

    expect(allCoordinates.every(Number.isFinite)).toBe(true);
    layout.individuals.forEach((individual) => {
      expect(individual.x - individual.width / 2).toBeGreaterThanOrEqual(0);
      expect(individual.y - individual.height / 2).toBeGreaterThanOrEqual(0);
      expect(individual.x + individual.width / 2).toBeLessThanOrEqual(layout.width);
      expect(individual.y + individual.height / 2).toBeLessThanOrEqual(layout.height);
    });
    layout.edges.forEach(({ points }) =>
      points.forEach(({ x, y }) => {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(layout.width);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(layout.height);
      }),
    );
  });

  test('renders one-known-parent families without inventing another individual', () => {
    const layout = new KinshipGraphLayoutEngine().layout({ graph: SINGLE_PARENT_GRAPH });
    const family = layout.families[0];
    const parent = layout.individuals.find(({ node }) => node.id === SINGLE_PARENT.id);
    const child = layout.individuals.find(({ node }) => node.id === SINGLE_CHILD.id);

    expect(layout.individuals).toHaveLength(2);
    expect(layout.families).toHaveLength(1);
    expect(layout.edges).toHaveLength(2);
    expect(family?.node.missingParentRoles).toEqual(['mother']);
    expect(family?.partnerNodeIds).toEqual([SINGLE_PARENT.id]);
    expect(family?.childNodeIds).toEqual([SINGLE_CHILD.id]);
    expect(family?.x).toBe(parent?.x);
    expect(family?.y).toBe(parent?.y);
    expect(child!.y).toBeGreaterThan(parent!.y);
    expect(layout.individuals.some(({ node }) => node.resolution === 'unresolved')).toBe(false);
  });

  test('renders a childless Pair as a compact horizontal couple', () => {
    const layout = new KinshipGraphLayoutEngine().layout({ graph: PAIR_GRAPH });
    const family = layout.families[0];
    const partnerEdges = layout.edges.filter(({ edge }) => edge.kind === 'partner');
    const partnerXs = layout.individuals.map(({ x }) => x);

    expect(layout.individuals).toHaveLength(2);
    expect(layout.families).toHaveLength(1);
    expect(layout.edges).toHaveLength(2);
    expect(family?.node.origin).toBe('pair');
    expect(family?.node.pairIds).toEqual(['pair:childless']);
    expect(family?.childNodeIds).toEqual([]);
    expect(new Set(layout.individuals.map(({ y }) => y)).size).toBe(1);
    expect(family!.x).toBeGreaterThan(Math.min(...partnerXs));
    expect(family!.x).toBeLessThan(Math.max(...partnerXs));
    expect(partnerEdges.every(({ points }) => points.length === 2)).toBe(true);
  });

  test('stacks disconnected components deterministically without overlap', () => {
    const layout = new KinshipGraphLayoutEngine().layout({ graph: DISCONNECTED_GRAPH });
    const [top, bottom] = layout.components;

    expect(layout.components.map(({ sourceComponentId }) => sourceComponentId)).toEqual(['component:a', 'component:z']);
    expect(top).toBeDefined();
    expect(bottom).toBeDefined();
    expect(top!.y + top!.height).toBeLessThan(bottom!.y);
    expect(bottom!.y + bottom!.height).toBe(layout.height);
  });

  test('is deterministic when every source collection is reversed', () => {
    const shuffled = GraphFixture.graph(
      REFERENCE_GRAPH.nodes.slice().reverse(),
      REFERENCE_GRAPH.edges.slice().reverse(),
      REFERENCE_GRAPH.components
        .slice()
        .reverse()
        .map((component) => ({
          ...component,
          nodeIds: component.nodeIds.slice().reverse(),
          rootNodeIds: component.rootNodeIds.slice().reverse(),
        })),
    );
    const engine = new KinshipGraphLayoutEngine();

    expect(engine.layout({ graph: shuffled })).toEqual(engine.layout({ graph: REFERENCE_GRAPH }));
  });

  test('does not overlap individual cards in the reference pedigree', () => {
    const layout = new KinshipGraphLayoutEngine().layout({ graph: REFERENCE_GRAPH });

    layout.individuals.forEach((left, index) => {
      layout.individuals.slice(index + 1).forEach((right) => {
        const horizontallySeparated = Math.abs(left.x - right.x) >= (left.width + right.width) / 2;
        const verticallySeparated = Math.abs(left.y - right.y) >= (left.height + right.height) / 2;
        expect(horizontallySeparated || verticallySeparated).toBe(true);
      });
    });
  });

  test('keeps every route segment out of unrelated cards', () => {
    const layout = new KinshipGraphLayoutEngine().layout({ graph: REFERENCE_GRAPH });

    layout.edges.forEach((edge) => {
      const sourceFamily = layout.families.find(({ occurrenceId }) => occurrenceId === edge.sourceOccurrenceId);
      edge.points.slice(1).forEach((point, pointIndex) => {
        const previous = edge.points[pointIndex]!;
        expect(previous.x === point.x || previous.y === point.y).toBe(true);

        layout.individuals
          .filter(
            ({ occurrenceId, node }) =>
              occurrenceId !== edge.sourceOccurrenceId &&
              occurrenceId !== edge.targetOccurrenceId &&
              sourceFamily?.partnerNodeIds.includes(node.id) !== true,
          )
          .forEach((individual) => {
            const left = individual.x - individual.width / 2;
            const right = individual.x + individual.width / 2;
            const top = individual.y - individual.height / 2;
            const bottom = individual.y + individual.height / 2;
            const crossesHorizontally =
              previous.y === point.y &&
              previous.y > top &&
              previous.y < bottom &&
              Math.max(Math.min(previous.x, point.x), left) < Math.min(Math.max(previous.x, point.x), right);
            const crossesVertically =
              previous.x === point.x &&
              previous.x > left &&
              previous.x < right &&
              Math.max(Math.min(previous.y, point.y), top) < Math.min(Math.max(previous.y, point.y), bottom);

            expect(crossesHorizontally || crossesVertically).toBe(false);
          });
      });
    });
  });

  test('never silently collapses a cross-generation Pair cycle onto one row', () => {
    const parent = GraphFixture.individual('cycle-parent', 0, { gender: 'male' });
    const child = GraphFixture.individual('cycle-child', 1, { gender: 'female' });
    const parentage = GraphFixture.family('cycle-parentage', 0, {
      missingParentRoles: ['mother'],
    });
    const crossGenerationPair = GraphFixture.family('cycle-pair', 1, {
      origin: 'pair',
      pairIds: ['pair:cycle'],
    });
    const nodes = [parent, child, parentage, crossGenerationPair] as const;
    const graph = GraphFixture.graph(
      nodes,
      [
        GraphFixture.partner(parent, parentage, 'male'),
        GraphFixture.child(parentage, child),
        GraphFixture.partner(parent, crossGenerationPair, 'male'),
        GraphFixture.partner(child, crossGenerationPair, 'female'),
      ],
      [GraphFixture.component('cycle', nodes, [parent.id], 0, 1)],
    );
    let result: KinshipGraphLayout | KinshipGraphError;

    try {
      result = new KinshipGraphLayoutEngine().layout({ graph });
    } catch (error) {
      if (!(error instanceof KinshipGraphError)) throw error;
      result = error;
    }

    if (result instanceof KinshipGraphError) {
      expect(result.code).toBe('INVALID_GRAPH');
      expect(result.message).toMatch(/ancestor|descendant|cross-generation|generation cycle/i);
      return;
    }

    const parentageFamily = result.families.find(({ node }) => node.id === parentage.id);
    const biologicalChildEdge = result.edges.find(({ edge }) => edge.kind === 'child');
    const parentOccurrenceId = result.edges.find(
      ({ edge }) => edge.kind === 'partner' && edge.targetNodeId === parentage.id,
    )?.sourceOccurrenceId;
    const parentOccurrence = result.individuals.find(({ occurrenceId }) => occurrenceId === parentOccurrenceId);
    const childOccurrence = result.individuals.find(
      ({ occurrenceId }) => occurrenceId === biologicalChildEdge?.targetOccurrenceId,
    );
    const pairPartnerEdges = result.edges.filter(
      ({ edge }) => edge.kind === 'partner' && edge.targetNodeId === crossGenerationPair.id,
    );
    const pairPartnerOccurrenceIds = new Set(pairPartnerEdges.map(({ sourceOccurrenceId }) => sourceOccurrenceId));
    const pairPartnerOccurrences = pairPartnerEdges.map(({ sourceOccurrenceId }) =>
      result.individuals.find(({ occurrenceId }) => occurrenceId === sourceOccurrenceId),
    );

    expect(parentageFamily).toBeDefined();
    expect(parentOccurrence).toBeDefined();
    expect(childOccurrence).toBeDefined();
    expect(childOccurrence!.y).toBeGreaterThan(parentOccurrence!.y);
    expect(pairPartnerEdges).toHaveLength(2);
    expect(pairPartnerOccurrences.every((occurrence) => occurrence !== undefined)).toBe(true);
    expect(new Set(pairPartnerOccurrences.map((occurrence) => occurrence?.y)).size).toBe(1);
    expect(
      pairPartnerOccurrenceIds.has(parentOccurrenceId ?? '') &&
        pairPartnerOccurrenceIds.has(biologicalChildEdge?.targetOccurrenceId ?? ''),
    ).toBe(false);
  });

  test('routes a three-partner star without crossing an unrelated partner card', () => {
    const center = GraphFixture.individual('star-center', 0, { gender: 'male' });
    const partnerA = GraphFixture.individual('star-a', 0, { gender: 'female' });
    const partnerB = GraphFixture.individual('star-b', 0, { gender: 'female' });
    const partnerC = GraphFixture.individual('star-c', 0, { gender: 'female' });
    const familyA = GraphFixture.family('star-a', 0, {
      origin: 'pair',
      pairIds: ['pair:star-a'],
    });
    const familyB = GraphFixture.family('star-b', 0, {
      origin: 'pair',
      pairIds: ['pair:star-b'],
    });
    const familyC = GraphFixture.family('star-c', 0, {
      origin: 'pair',
      pairIds: ['pair:star-c'],
    });
    const nodes = [center, partnerA, partnerB, partnerC, familyA, familyB, familyC] as const;
    const graph = GraphFixture.graph(
      nodes,
      [
        GraphFixture.partner(center, familyA, 'male'),
        GraphFixture.partner(partnerA, familyA, 'female'),
        GraphFixture.partner(center, familyB, 'male'),
        GraphFixture.partner(partnerB, familyB, 'female'),
        GraphFixture.partner(center, familyC, 'male'),
        GraphFixture.partner(partnerC, familyC, 'female'),
      ],
      [GraphFixture.component('star', nodes, [center.id, partnerA.id, partnerB.id, partnerC.id], 0, 0)],
    );
    const layout = new KinshipGraphLayoutEngine().layout({ graph });
    const penetrations = layout.edges
      .filter(({ edge }) => edge.kind === 'partner')
      .flatMap((edge) => {
        const family = layout.families.find(({ occurrenceId }) => occurrenceId === edge.targetOccurrenceId);
        const partnerOccurrenceIds = new Set(
          layout.edges
            .filter(
              ({ edge: candidate, targetOccurrenceId }) =>
                candidate.kind === 'partner' && targetOccurrenceId === family?.occurrenceId,
            )
            .map(({ sourceOccurrenceId }) => sourceOccurrenceId),
        );
        return edge.points.slice(1).flatMap((point, pointIndex) => {
          const previous = edge.points[pointIndex]!;
          return layout.individuals
            .filter(({ occurrenceId }) => !partnerOccurrenceIds.has(occurrenceId))
            .flatMap((individual) => {
              const left = individual.x - individual.width / 2;
              const right = individual.x + individual.width / 2;
              const top = individual.y - individual.height / 2;
              const bottom = individual.y + individual.height / 2;
              const crossesHorizontally =
                previous.y === point.y &&
                previous.y > top &&
                previous.y < bottom &&
                Math.max(Math.min(previous.x, point.x), left) < Math.min(Math.max(previous.x, point.x), right);
              const crossesVertically =
                previous.x === point.x &&
                previous.x > left &&
                previous.x < right &&
                Math.max(Math.min(previous.y, point.y), top) < Math.min(Math.max(previous.y, point.y), bottom);
              return crossesHorizontally || crossesVertically
                ? [{ edgeId: edge.edge.id, individualId: individual.node.individualId, pointIndex }]
                : [];
            });
        });
      });

    expect(new Set(layout.individuals.map(({ node }) => node.individualId))).toEqual(
      new Set([center.individualId, partnerA.individualId, partnerB.individualId, partnerC.individualId]),
    );
    expect(new Set(layout.individuals.map(({ y }) => y)).size).toBe(1);
    expect(penetrations).toEqual([]);
  });

  test('keeps separate missing-parent families continuous and distinguishable for each child', () => {
    const parent = GraphFixture.individual('shared-single-parent', 0, { gender: 'male' });
    const childA = GraphFixture.individual('single-child-a', 1);
    const childB = GraphFixture.individual('single-child-b', 1);
    const familyA = GraphFixture.family('missing-mother-a', 0, {
      missingParentRoles: ['mother'],
    });
    const familyB = GraphFixture.family('missing-mother-b', 0, {
      missingParentRoles: ['mother'],
    });
    const nodes = [parent, childA, childB, familyA, familyB] as const;
    const graph = GraphFixture.graph(
      nodes,
      [
        GraphFixture.partner(parent, familyA, 'male'),
        GraphFixture.child(familyA, childA),
        GraphFixture.partner(parent, familyB, 'male'),
        GraphFixture.child(familyB, childB),
      ],
      [GraphFixture.component('shared-single-parent', nodes, [parent.id], 0, 1)],
    );
    const layout = new KinshipGraphLayoutEngine().layout({ graph });
    const childEdges = layout.edges.filter(({ edge }) => edge.kind === 'child');
    const penetrations = childEdges.flatMap((edge) => {
      const sourceFamily = layout.families.find(({ occurrenceId }) => occurrenceId === edge.sourceOccurrenceId);
      return edge.points.slice(1).flatMap((point, pointIndex) => {
        const previous = edge.points[pointIndex]!;
        return layout.individuals
          .filter(
            ({ occurrenceId, node }) =>
              occurrenceId !== edge.targetOccurrenceId && sourceFamily?.partnerNodeIds.includes(node.id) !== true,
          )
          .flatMap((individual) => {
            const left = individual.x - individual.width / 2;
            const right = individual.x + individual.width / 2;
            const top = individual.y - individual.height / 2;
            const bottom = individual.y + individual.height / 2;
            const crossesHorizontally =
              previous.y === point.y &&
              previous.y > top &&
              previous.y < bottom &&
              Math.max(Math.min(previous.x, point.x), left) < Math.min(Math.max(previous.x, point.x), right);
            const crossesVertically =
              previous.x === point.x &&
              previous.x > left &&
              previous.x < right &&
              Math.max(Math.min(previous.y, point.y), top) < Math.min(Math.max(previous.y, point.y), bottom);
            return crossesHorizontally || crossesVertically
              ? [{ edgeId: edge.edge.id, individualId: individual.node.individualId, pointIndex }]
              : [];
          });
      });
    });

    expect(childEdges).toHaveLength(2);
    expect(new Set(childEdges.map(({ sourceOccurrenceId }) => sourceOccurrenceId)).size).toBe(2);
    expect(new Set(childEdges.map(({ targetOccurrenceId }) => targetOccurrenceId)).size).toBe(2);
    expect(new Set(childEdges.map(({ path }) => path)).size).toBe(2);
    childEdges.forEach(({ points, path }) => {
      expect(points.length).toBeGreaterThanOrEqual(2);
      expect(
        points.slice(1).every((point, index) => point.x === points[index]!.x || point.y === points[index]!.y),
      ).toBe(true);
      expect(path.match(/M/g)).toHaveLength(1);
      expect(path).not.toMatch(/NaN|Infinity/);
    });
    expect(penetrations).toEqual([]);
  });

  test('keeps biological siblings on one generation when one has a deeper-pedigree partner', () => {
    const father = GraphFixture.individual('sibling-father', 0, { gender: 'male' });
    const mother = GraphFixture.individual('sibling-mother', 0, { gender: 'female' });
    const siblingA = GraphFixture.individual('sibling-a', 1, { gender: 'male' });
    const siblingB = GraphFixture.individual('sibling-b', 1, { gender: 'female' });
    const deepGrandparent = GraphFixture.individual('deep-grandparent', 0, { gender: 'male' });
    const deepParent = GraphFixture.individual('deep-parent', 1, { gender: 'male' });
    const deepPartner = GraphFixture.individual('deep-partner', 2, { gender: 'female' });
    const siblingFamily = GraphFixture.family('sibling-family', 0, {
      origin: 'both',
      pairIds: ['pair:sibling-parents'],
    });
    const deepParentFamily = GraphFixture.family('deep-parent-family', 0, {
      missingParentRoles: ['mother'],
    });
    const deepPartnerFamily = GraphFixture.family('deep-partner-family', 1, {
      missingParentRoles: ['mother'],
    });
    const crossPedigreePair = GraphFixture.family('cross-pedigree-pair', 2, {
      origin: 'pair',
      pairIds: ['pair:cross-pedigree'],
    });
    const nodes = [
      father,
      mother,
      siblingA,
      siblingB,
      deepGrandparent,
      deepParent,
      deepPartner,
      siblingFamily,
      deepParentFamily,
      deepPartnerFamily,
      crossPedigreePair,
    ] as const;
    const graph = GraphFixture.graph(
      nodes,
      [
        GraphFixture.partner(father, siblingFamily, 'male'),
        GraphFixture.partner(mother, siblingFamily, 'female'),
        GraphFixture.child(siblingFamily, siblingA),
        GraphFixture.child(siblingFamily, siblingB),
        GraphFixture.partner(deepGrandparent, deepParentFamily, 'male'),
        GraphFixture.child(deepParentFamily, deepParent),
        GraphFixture.partner(deepParent, deepPartnerFamily, 'male'),
        GraphFixture.child(deepPartnerFamily, deepPartner),
        GraphFixture.partner(siblingA, crossPedigreePair, 'male'),
        GraphFixture.partner(deepPartner, crossPedigreePair, 'female'),
      ],
      [GraphFixture.component('cross-pedigree', nodes, [father.id, mother.id, deepGrandparent.id], 0, 2)],
    );
    const layout = new KinshipGraphLayoutEngine().layout({ graph });
    const siblingAPosition = layout.individuals.find(({ node }) => node.id === siblingA.id);
    const siblingBPosition = layout.individuals.find(({ node }) => node.id === siblingB.id);
    const deepPartnerPosition = layout.individuals.find(({ node }) => node.id === deepPartner.id);

    expect(siblingAPosition).toBeDefined();
    expect(siblingBPosition).toBeDefined();
    expect(deepPartnerPosition).toBeDefined();
    expect(siblingAPosition?.y).toBe(deepPartnerPosition?.y);
    expect(siblingAPosition?.y).toBe(siblingBPosition?.y);
  });

  test('keeps child buses outside every card with generationGap one and overlapping lanes', () => {
    const parent = GraphFixture.individual('tight-parent', 0, { gender: 'male' });
    const childA = GraphFixture.individual('tight-child-a', 1);
    const childB = GraphFixture.individual('tight-child-b', 1);
    const familyA = GraphFixture.family('tight-family-a', 0, {
      missingParentRoles: ['mother'],
    });
    const familyB = GraphFixture.family('tight-family-b', 0, {
      missingParentRoles: ['mother'],
    });
    const nodes = [parent, childA, childB, familyA, familyB] as const;
    const graph = GraphFixture.graph(
      nodes,
      [
        GraphFixture.partner(parent, familyA, 'male'),
        GraphFixture.child(familyA, childA),
        GraphFixture.partner(parent, familyB, 'male'),
        GraphFixture.child(familyB, childB),
      ],
      [GraphFixture.component('tight-lanes', nodes, [parent.id], 0, 1)],
    );
    const layout = new KinshipGraphLayoutEngine({ generationGap: 1 }).layout({ graph });
    const childEdges = layout.edges.filter(({ edge }) => edge.kind === 'child');
    const busPenetrations = childEdges.flatMap((edge) => {
      const busStart = edge.points[1];
      const busEnd = edge.points[2];
      if (!busStart || !busEnd) return [];
      return layout.individuals.flatMap((individual) => {
        const left = individual.x - individual.width / 2;
        const right = individual.x + individual.width / 2;
        const top = individual.y - individual.height / 2;
        const bottom = individual.y + individual.height / 2;
        const crossesCard =
          busStart.y === busEnd.y &&
          busStart.y > top &&
          busStart.y < bottom &&
          Math.max(Math.min(busStart.x, busEnd.x), left) < Math.min(Math.max(busStart.x, busEnd.x), right);
        return crossesCard ? [{ edgeId: edge.edge.id, individualId: individual.node.individualId }] : [];
      });
    });

    expect(childEdges).toHaveLength(2);
    expect(busPenetrations).toEqual([]);
  });
});

describe('KinshipGraphLayoutEngine focus projection', () => {
  const depthCases = [
    {
      depth: 0,
      expectedIndividuals: ['focus'],
      expectedFamilies: [] as string[],
      expectedOffsets: [['focus', 0]],
    },
    {
      depth: 1,
      expectedIndividuals: ['child', 'focus', 'parent'],
      expectedFamilies: [CHAIN_FAMILIES[2]!.id, CHAIN_FAMILIES[3]!.id],
      expectedOffsets: [
        ['child', 1],
        ['focus', 0],
        ['parent', -1],
      ],
    },
    {
      depth: 2,
      expectedIndividuals: ['child', 'focus', 'grand', 'grandchild', 'parent'],
      expectedFamilies: [CHAIN_FAMILIES[1]!.id, CHAIN_FAMILIES[2]!.id, CHAIN_FAMILIES[3]!.id, CHAIN_FAMILIES[4]!.id],
      expectedOffsets: [
        ['child', 1],
        ['focus', 0],
        ['grand', -2],
        ['grandchild', 2],
        ['parent', -1],
      ],
    },
  ] as const;

  depthCases.forEach(({ depth, expectedIndividuals, expectedFamilies, expectedOffsets }) => {
    test(`selects exact biological generations at depth ${depth}`, () => {
      const layout = new KinshipGraphLayoutEngine().layout({
        graph: CHAIN_GRAPH,
        focusId: 'focus',
        depth,
        includePartners: false,
        includeSiblings: false,
      });

      expect(layout.individuals.map(({ node }) => node.individualId).sort()).toEqual([...expectedIndividuals]);
      expect(layout.families.map(({ node }) => node.id).sort()).toEqual([...expectedFamilies].sort());
      expect(
        layout.individuals
          .map(({ node, generationOffset }) => [node.individualId, generationOffset] as const)
          .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
      ).toEqual([...expectedOffsets]);
      expect(layout.individuals.find(({ focused }) => focused)?.node.individualId).toBe('focus');
    });
  });

  test('selects the complete source component when focus has no depth', () => {
    const layout = new KinshipGraphLayoutEngine().layout({
      graph: CHAIN_GRAPH,
      focusId: 'focus',
    });

    expect(layout.individuals).toHaveLength(CHAIN_INDIVIDUALS.length);
    expect(layout.families).toHaveLength(CHAIN_FAMILIES.length);
    expect(layout.components.map(({ sourceComponentId }) => sourceComponentId)).toEqual(['component:chain']);
  });

  test('adds only configured same-generation context at depth zero', () => {
    const defaultContext = new KinshipGraphLayoutEngine().layout({
      graph: REFERENCE_GRAPH,
      focusId: NOA.individualId,
      depth: 0,
    });
    const focusOnly = new KinshipGraphLayoutEngine().layout({
      graph: REFERENCE_GRAPH,
      focusId: NOA.individualId,
      depth: 0,
      includePartners: false,
      includeSiblings: false,
    });

    expect(defaultContext.individuals.map(({ node }) => node.individualId).sort()).toEqual([
      AVA.individualId,
      LUCA.individualId,
      NOA.individualId,
      SORA.individualId,
    ]);
    const siblingConnector = defaultContext.families.find(({ node }) => node.id === ELIAS_MARA.id);
    const siblingEdges = defaultContext.edges.filter(
      ({ edge, sourceOccurrenceId }) => edge.kind === 'child' && sourceOccurrenceId === siblingConnector?.occurrenceId,
    );
    expect(siblingConnector?.partnerNodeIds).toEqual([]);
    expect(siblingEdges).toHaveLength(2);
    expect(siblingEdges.every(({ points }) => points[0]?.y === points[1]?.y)).toBe(true);
    expect(focusOnly.individuals.map(({ node }) => node.individualId)).toEqual([NOA.individualId]);
    expect(focusOnly.families).toEqual([]);
    expect(focusOnly.edges).toEqual([]);
  });

  test('normalizes half siblings to the focused generation even when their source depths differ', () => {
    const sharedParent = GraphFixture.individual('shared-parent', 0, { gender: 'male' });
    const focusParent = GraphFixture.individual('focus-parent', 0, { gender: 'female' });
    const focus = GraphFixture.individual('half-sibling-focus', 1, { gender: 'male' });
    const deepLineage = ['deep-root', 'deep-one', 'deep-two', 'deep-three'].map((id, lineageDepth) =>
      GraphFixture.individual(id, lineageDepth, { gender: 'male' }),
    );
    const deepParent = GraphFixture.individual('deep-parent', 4, { gender: 'female' });
    const halfSibling = GraphFixture.individual('half-sibling', 5, { gender: 'female' });
    const focusFamily = GraphFixture.family('half-sibling-focus-family', 0);
    const deepFamilies = deepLineage.map((individual, index) =>
      GraphFixture.family(`${individual.individualId}-family`, index, {
        missingParentRoles: ['mother'],
      }),
    );
    const halfSiblingFamily = GraphFixture.family('half-sibling-family', 4);
    const individuals = [sharedParent, focusParent, focus, ...deepLineage, deepParent, halfSibling];
    const families = [focusFamily, ...deepFamilies, halfSiblingFamily];
    const nodes = [...individuals, ...families];
    const graph = GraphFixture.graph(
      nodes,
      [
        GraphFixture.partner(sharedParent, focusFamily, 'male'),
        GraphFixture.partner(focusParent, focusFamily, 'female'),
        GraphFixture.child(focusFamily, focus),
        ...deepFamilies.flatMap((family, index) => [
          GraphFixture.partner(deepLineage[index]!, family, 'male'),
          GraphFixture.child(family, index === deepFamilies.length - 1 ? deepParent : deepLineage[index + 1]!),
        ]),
        GraphFixture.partner(sharedParent, halfSiblingFamily, 'male'),
        GraphFixture.partner(deepParent, halfSiblingFamily, 'female'),
        GraphFixture.child(halfSiblingFamily, halfSibling),
      ],
      [GraphFixture.component('half-siblings', nodes, [sharedParent.id, focusParent.id, deepLineage[0]!.id], 0, 5)],
    );
    const layout = new KinshipGraphLayoutEngine().layout({
      graph,
      focusId: focus.individualId,
      depth: 0,
      includePartners: false,
      includeSiblings: true,
    });
    const focusedLayout = layout.individuals.find(({ node }) => node.id === focus.id);
    const halfSiblingLayout = layout.individuals.find(({ node }) => node.id === halfSibling.id);

    expect(focusedLayout?.generationOffset).toBe(0);
    expect(halfSiblingLayout?.relation).toBe('sibling');
    expect(halfSiblingLayout?.generationOffset).toBe(0);
    expect(halfSiblingLayout?.y).toBe(focusedLayout?.y);
  });

  test('duplicates a pedigree-collapse individual when parent and child roles require different focused rows', () => {
    const founder = GraphFixture.individual('collapse-founder', 0, { gender: 'male' });
    const founderPartner = GraphFixture.individual('collapse-founder-partner', 0, { gender: 'female' });
    const collateralChild = GraphFixture.individual('collapse-collateral-child', 1, { gender: 'male' });
    const parentChild = GraphFixture.individual('collapse-parent-child', 1, { gender: 'female' });
    const focus = GraphFixture.individual('collapse-focus', 2, { gender: 'male' });
    const founderFamily = GraphFixture.family('collapse-founder-family', 0);
    const focusFamily = GraphFixture.family('collapse-focus-family', 1);
    const nodes = [founder, founderPartner, collateralChild, parentChild, focus, founderFamily, focusFamily];
    const graph = GraphFixture.graph(
      nodes,
      [
        GraphFixture.partner(founder, founderFamily, 'male'),
        GraphFixture.partner(founderPartner, founderFamily, 'female'),
        GraphFixture.child(founderFamily, collateralChild),
        GraphFixture.child(founderFamily, parentChild),
        GraphFixture.partner(founder, focusFamily, 'male'),
        GraphFixture.partner(parentChild, focusFamily, 'female'),
        GraphFixture.child(focusFamily, focus),
      ],
      [GraphFixture.component('pedigree-collapse', nodes, [founder.id, founderPartner.id], 0, 2)],
    );
    const layout = new KinshipGraphLayoutEngine().layout({
      graph,
      focusId: focus.individualId,
      depth: 2,
      includePartners: true,
      includeSiblings: true,
    });
    const parentChildOccurrences = layout.individuals.filter(({ node }) => node.id === parentChild.id);
    const familyByOccurrenceId = new Map(layout.families.map((family) => [family.occurrenceId, family] as const));
    const individualByOccurrenceId = new Map(
      layout.individuals.map((individual) => [individual.occurrenceId, individual] as const),
    );
    const invalidChildEdges = layout.edges.filter(({ edge, sourceOccurrenceId, targetOccurrenceId }) => {
      if (edge.kind !== 'child') return false;
      const family = familyByOccurrenceId.get(sourceOccurrenceId);
      const child = individualByOccurrenceId.get(targetOccurrenceId);
      return !family || !child || child.y <= family.y;
    });

    expect(parentChildOccurrences).toHaveLength(2);
    expect(parentChildOccurrences.map(({ generationOffset }) => generationOffset).sort()).toEqual([-1, 0]);
    expect(invalidChildEdges).toEqual([]);
  });

  const invalidFocusInputs = [
    {
      name: 'depth without focus',
      input: { graph: CHAIN_GRAPH, depth: 1 },
      code: 'DEPTH_REQUIRES_FOCUS_ID',
    },
    {
      name: 'partner options without focus',
      input: { graph: CHAIN_GRAPH, includePartners: false },
      code: 'FOCUS_OPTIONS_REQUIRE_FOCUS_ID',
    },
    {
      name: 'partner context without depth',
      input: { graph: CHAIN_GRAPH, focusId: 'focus', includePartners: false },
      code: 'INVALID_OPTIONS',
    },
    {
      name: 'sibling context without depth',
      input: { graph: CHAIN_GRAPH, focusId: 'focus', includeSiblings: false },
      code: 'INVALID_OPTIONS',
    },
    {
      name: 'missing focus',
      input: { graph: CHAIN_GRAPH, focusId: 'missing', depth: 1 },
      code: 'FOCUS_NOT_FOUND',
    },
    {
      name: 'negative depth',
      input: { graph: CHAIN_GRAPH, focusId: 'focus', depth: -1 },
      code: 'INVALID_DEPTH',
    },
    {
      name: 'fractional depth',
      input: { graph: CHAIN_GRAPH, focusId: 'focus', depth: 1.5 },
      code: 'INVALID_DEPTH',
    },
  ] satisfies readonly {
    readonly name: string;
    readonly input: Parameters<KinshipGraphLayoutEngine['layout']>[0];
    readonly code: KinshipGraphErrorCode;
  }[];

  invalidFocusInputs.forEach(({ name, input, code }) => {
    test(`rejects ${name}`, () => {
      try {
        new KinshipGraphLayoutEngine().layout(input);
        throw new Error('Expected layout to reject invalid focus input.');
      } catch (error) {
        expect(error).toBeInstanceOf(KinshipGraphError);
        expect((error as KinshipGraphError).code).toBe(code);
      }
    });
  });
});

describe('KinshipGraphLayoutEngine validation and budgets', () => {
  const invalidGraphs: readonly {
    readonly name: string;
    readonly graph: KinshipGraphData;
    readonly code: KinshipGraphErrorCode;
  }[] = [
    {
      name: 'unsupported schema',
      graph: { ...EMPTY_GRAPH, schemaVersion: 2 } as unknown as KinshipGraphData,
      code: 'UNSUPPORTED_SCHEMA_VERSION',
    },
    {
      name: 'duplicate node ID',
      graph: {
        ...DISCONNECTED_GRAPH,
        nodes: [ISOLATED_A, { ...ISOLATED_A }],
      },
      code: 'DUPLICATE_NODE_ID',
    },
    {
      name: 'edge with a missing endpoint',
      graph: {
        ...SINGLE_PARENT_GRAPH,
        edges: [
          {
            id: 'e:missing',
            kind: 'child',
            sourceNodeId: SINGLE_PARENT_FAMILY.id,
            targetNodeId: 'i:missing',
          },
        ],
      },
      code: 'MISSING_EDGE_NODE',
    },
    {
      name: 'duplicate component ID',
      graph: {
        ...DISCONNECTED_GRAPH,
        components: [
          DISCONNECTED_GRAPH.components[0]!,
          {
            ...DISCONNECTED_GRAPH.components[1]!,
            id: DISCONNECTED_GRAPH.components[0]!.id,
          },
        ],
      },
      code: 'DUPLICATE_COMPONENT_ID',
    },
    {
      name: 'missing component membership',
      graph: {
        ...DISCONNECTED_GRAPH,
        components: [DISCONNECTED_GRAPH.components[0]!],
      },
      code: 'INVALID_COMPONENT',
    },
    {
      name: 'family metadata that contradicts its topology',
      graph: {
        ...PAIR_GRAPH,
        nodes: PAIR_GRAPH.nodes.map((node) =>
          node.id === PAIR_FAMILY.id
            ? {
                ...node,
                origin: 'parentage' as const,
              }
            : node,
        ),
      },
      code: 'INVALID_GRAPH',
    },
    {
      name: 'lineage depth that contradicts parentage',
      graph: {
        ...SINGLE_PARENT_GRAPH,
        nodes: SINGLE_PARENT_GRAPH.nodes.map((node) =>
          node.id === SINGLE_CHILD.id
            ? {
                ...node,
                lineageDepth: 2,
              }
            : node,
        ),
        components: [
          {
            ...SINGLE_PARENT_GRAPH.components[0]!,
            maxLineageDepth: 2,
          },
        ],
      },
      code: 'INVALID_GRAPH',
    },
  ];

  invalidGraphs.forEach(({ name, graph, code }) => {
    test(`rejects ${name}`, () => {
      try {
        new KinshipGraphLayoutEngine().layout({ graph });
        throw new Error('Expected graph validation to fail.');
      } catch (error) {
        expect(error).toBeInstanceOf(KinshipGraphError);
        expect((error as KinshipGraphError).code).toBe(code);
      }
    });
  });

  [
    { name: 'zero node width', options: { nodeWidth: 0 } },
    { name: 'non-finite generation gap', options: { generationGap: Number.NaN } },
    { name: 'zero padding', options: { padding: 0 } },
    { name: 'fractional node budget', options: { maxVisibleNodes: 1.5 } },
    { name: 'zero edge budget', options: { maxVisibleEdges: 0 } },
  ].forEach(({ name, options }) => {
    test(`rejects ${name}`, () => {
      try {
        new KinshipGraphLayoutEngine(options);
        throw new Error('Expected layout options to be rejected.');
      } catch (error) {
        expect(error).toBeInstanceOf(KinshipGraphError);
        expect((error as KinshipGraphError).code).toBe('INVALID_OPTIONS');
      }
    });
  });

  [
    {
      name: 'node budget',
      engine: new KinshipGraphLayoutEngine({ maxVisibleNodes: 2 }),
      graph: SINGLE_PARENT_GRAPH,
      kind: 'nodes',
    },
    {
      name: 'edge budget',
      engine: new KinshipGraphLayoutEngine({ maxVisibleEdges: 1 }),
      graph: SINGLE_PARENT_GRAPH,
      kind: 'edges',
    },
  ].forEach(({ name, engine, graph, kind }) => {
    test(`enforces ${name}`, () => {
      try {
        engine.layout({ graph });
        throw new Error('Expected the configured view budget to be exceeded.');
      } catch (error) {
        expect(error).toBeInstanceOf(KinshipGraphError);
        expect((error as KinshipGraphError).code).toBe('VIEW_LIMIT_EXCEEDED');
        expect((error as KinshipGraphError).details.kind).toBe(kind);
      }
    });
  });

  test('returns JSON-safe deterministic layout data', () => {
    const layout: KinshipGraphLayout = new KinshipGraphLayoutEngine().layout({
      graph: REFERENCE_GRAPH,
    });

    expect(JSON.parse(JSON.stringify(layout))).toEqual(layout);
  });
});
