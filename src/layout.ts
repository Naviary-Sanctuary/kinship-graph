import { KinshipGraphError } from './error.js';
import type {
  ComponentId,
  GraphNodeId,
  KinshipGraphComponent,
  KinshipGraphData,
  KinshipGraphEdge,
  KinshipGraphFamilyNode,
  KinshipGraphFounderGroup,
  KinshipGraphIndividual,
  KinshipGraphIndividualNode,
  KinshipGraphLayout,
  KinshipGraphLayoutComponent,
  KinshipGraphLayoutEdge,
  KinshipGraphLayoutFamily,
  KinshipGraphLayoutFounderGroup,
  KinshipGraphLayoutIndividual,
  KinshipGraphLayoutOptions,
  KinshipGraphRelation,
  KinshipGraphRenderInput,
} from './model.js';

interface KinshipGraphLayoutSettings {
  readonly layoutMode: 'pedigree' | 'generations';
  readonly nodeWidth: number;
  readonly nodeHeight: number;
  readonly horizontalGap: number;
  readonly generationGap: number;
  readonly componentGap: number;
  readonly padding: number;
  readonly maxVisibleNodes: number;
  readonly maxVisibleEdges: number;
}

interface KinshipGraphFamilyRelations {
  readonly node: KinshipGraphFamilyNode;
  readonly partners: readonly GraphNodeId[];
  readonly children: readonly GraphNodeId[];
}

interface KinshipGraphValidatedData {
  readonly nodes: readonly (KinshipGraphIndividualNode | KinshipGraphFamilyNode)[];
  readonly edges: readonly KinshipGraphEdge[];
  readonly components: readonly KinshipGraphComponent[];
  readonly nodeById: ReadonlyMap<GraphNodeId, KinshipGraphIndividualNode | KinshipGraphFamilyNode>;
  readonly individualByIndividualId: ReadonlyMap<string, KinshipGraphIndividualNode>;
  readonly familyById: ReadonlyMap<GraphNodeId, KinshipGraphFamilyRelations>;
  readonly componentByNodeId: ReadonlyMap<GraphNodeId, KinshipGraphComponent>;
  readonly parentFamiliesByChildId: ReadonlyMap<GraphNodeId, readonly GraphNodeId[]>;
  readonly childFamiliesByPartnerId: ReadonlyMap<GraphNodeId, readonly GraphNodeId[]>;
}

interface KinshipGraphProjection {
  readonly selectedNodeIds: ReadonlySet<GraphNodeId>;
  readonly relations: ReadonlyMap<GraphNodeId, KinshipGraphRelation>;
  readonly generationOffsets: ReadonlyMap<GraphNodeId, number>;
  readonly focusNodeId: GraphNodeId | null;
  readonly normalizeToFocusGeneration: boolean;
}

interface KinshipGraphComponentDraft {
  readonly component: KinshipGraphComponent;
  readonly width: number;
  readonly height: number;
  readonly individuals: readonly {
    readonly occurrenceId: string;
    readonly nodeId: GraphNodeId;
    readonly canonical: boolean;
    readonly rank: number;
    readonly x: number;
    readonly y: number;
  }[];
  readonly families: readonly {
    readonly occurrenceId: string;
    readonly nodeId: GraphNodeId;
    readonly partnerOccurrenceIds: readonly string[];
    readonly childOccurrenceIds: readonly string[];
    readonly x: number;
    readonly y: number;
  }[];
  readonly edges: readonly {
    readonly occurrenceId: string;
    readonly edge: KinshipGraphEdge;
    readonly sourceOccurrenceId: string;
    readonly targetOccurrenceId: string;
    readonly points: readonly { readonly x: number; readonly y: number }[];
  }[];
}

interface KinshipGraphNodeCandidate {
  readonly id?: unknown;
  readonly kind?: unknown;
  readonly individualId?: unknown;
  readonly resolution?: unknown;
  readonly gender?: unknown;
  readonly lineageDepth?: unknown;
  readonly pairIds?: unknown;
  readonly origin?: unknown;
  readonly missingParentRoles?: unknown;
}

interface KinshipGraphEdgeCandidate {
  readonly id?: unknown;
  readonly kind?: unknown;
  readonly sourceNodeId?: unknown;
  readonly targetNodeId?: unknown;
  readonly role?: unknown;
}

interface KinshipGraphComponentCandidate {
  readonly id?: unknown;
  readonly nodeIds?: unknown;
  readonly rootNodeIds?: unknown;
  readonly minLineageDepth?: unknown;
  readonly maxLineageDepth?: unknown;
}

class KinshipGraphDisjointSet {
  readonly #parent: number[];

  constructor(size: number) {
    this.#parent = Array.from({ length: size }, (_value, index) => index);
  }

  find(start: number): number {
    let root = start;
    while (this.#parent[root] !== root) {
      root = this.#parent[root] ?? root;
    }
    let current = start;
    while (this.#parent[current] !== current) {
      const next = this.#parent[current] ?? root;
      this.#parent[current] = root;
      current = next;
    }
    return root;
  }

  union(left: number, right: number): void {
    const leftRoot = this.find(left);
    const rightRoot = this.find(right);
    if (leftRoot !== rightRoot) this.#parent[rightRoot] = leftRoot;
  }
}

export class KinshipGraphLayoutEngine<TIndividual extends KinshipGraphIndividual = KinshipGraphIndividual> {
  readonly #settings: KinshipGraphLayoutSettings;

  constructor(options: KinshipGraphLayoutOptions = {}) {
    if (typeof options !== 'object' || options === null || Array.isArray(options)) {
      throw new KinshipGraphError('INVALID_OPTIONS', 'options must be an object when supplied.');
    }
    const nodeWidth = options.nodeWidth ?? 112;
    const layoutMode = options.layoutMode ?? 'pedigree';
    if (layoutMode !== 'pedigree' && layoutMode !== 'generations') {
      throw new KinshipGraphError('INVALID_OPTIONS', 'layoutMode must be pedigree or generations.');
    }
    const nodeHeight = options.nodeHeight ?? 144;
    const horizontalGap = options.horizontalGap ?? 52;
    const generationGap = options.generationGap ?? 60;
    const componentGap = options.componentGap ?? 96;
    const padding = options.padding ?? 48;
    const maxVisibleNodes = options.maxVisibleNodes ?? 2_000;
    const maxVisibleEdges = options.maxVisibleEdges ?? 6_000;

    [
      ['nodeWidth', nodeWidth],
      ['nodeHeight', nodeHeight],
      ['horizontalGap', horizontalGap],
      ['generationGap', generationGap],
      ['componentGap', componentGap],
      ['padding', padding],
    ].forEach(([name, value]) => {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        throw new KinshipGraphError('INVALID_OPTIONS', `${name} must be a finite number greater than zero.`, {
          option: String(name),
        });
      }
    });
    if (nodeWidth < 1 || nodeHeight < 1) {
      throw new KinshipGraphError('INVALID_OPTIONS', 'nodeWidth and nodeHeight must each be at least 1.', {
        option: nodeWidth < 1 ? 'nodeWidth' : 'nodeHeight',
      });
    }

    [
      ['maxVisibleNodes', maxVisibleNodes],
      ['maxVisibleEdges', maxVisibleEdges],
    ].forEach(([name, value]) => {
      if (
        typeof value !== 'number' ||
        (value !== Number.POSITIVE_INFINITY && (!Number.isSafeInteger(value) || value <= 0))
      ) {
        throw new KinshipGraphError('INVALID_OPTIONS', `${name} must be a positive safe integer or Infinity.`, {
          option: String(name),
        });
      }
    });

    this.#settings = {
      layoutMode,
      nodeWidth,
      nodeHeight,
      horizontalGap: Math.max(horizontalGap, 12),
      generationGap,
      componentGap,
      padding,
      maxVisibleNodes,
      maxVisibleEdges,
    };
  }

  layout(input: KinshipGraphRenderInput<TIndividual>): KinshipGraphLayout {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new KinshipGraphError('INVALID_GRAPH', 'render input must be an object.');
    }
    const graph = input.graph;
    const validated = this.#validateGraph(graph);
    const projection = this.#project(validated, input);
    const selectedNodes = validated.nodes.filter((node) => projection.selectedNodeIds.has(node.id));
    const selectedEdges = validated.edges.filter(
      (edge) => projection.selectedNodeIds.has(edge.sourceNodeId) && projection.selectedNodeIds.has(edge.targetNodeId),
    );

    if (selectedNodes.length > this.#settings.maxVisibleNodes) {
      throw new KinshipGraphError(
        'VIEW_LIMIT_EXCEEDED',
        `The projected graph contains ${selectedNodes.length} nodes; the configured limit is ${this.#settings.maxVisibleNodes}.`,
        {
          actual: selectedNodes.length,
          limit: this.#settings.maxVisibleNodes,
          kind: 'nodes',
        },
      );
    }

    if (selectedEdges.length > this.#settings.maxVisibleEdges) {
      throw new KinshipGraphError(
        'VIEW_LIMIT_EXCEEDED',
        `The projected graph contains ${selectedEdges.length} edges; the configured limit is ${this.#settings.maxVisibleEdges}.`,
        {
          actual: selectedEdges.length,
          limit: this.#settings.maxVisibleEdges,
          kind: 'edges',
        },
      );
    }

    const founderGroups = this.#validateFounderGroups(validated, input.founderGroups);
    if (this.#settings.layoutMode === 'generations') {
      return this.#layoutGenerations(validated, projection, selectedEdges, founderGroups);
    }
    if (founderGroups.length > 0) {
      throw new KinshipGraphError('INVALID_OPTIONS', 'founderGroups require the generations layout mode.');
    }

    const selectedEdgesByComponentId = selectedEdges.reduce<Map<ComponentId, KinshipGraphEdge[]>>((result, edge) => {
      const componentId = validated.componentByNodeId.get(edge.sourceNodeId)?.id;
      if (componentId === undefined) return result;
      const componentEdges = result.get(componentId) ?? [];
      componentEdges.push(edge);
      result.set(componentId, componentEdges);
      return result;
    }, new Map());
    const componentDrafts = validated.components
      .filter((component) => component.nodeIds.some((nodeId) => projection.selectedNodeIds.has(nodeId)))
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
      .map((component) =>
        this.#layoutComponent(validated, projection, component, selectedEdgesByComponentId.get(component.id) ?? []),
      );
    const visibleOccurrenceNodeCount = componentDrafts.reduce(
      (count, draft) => count + draft.individuals.length + draft.families.length,
      0,
    );
    if (visibleOccurrenceNodeCount > this.#settings.maxVisibleNodes) {
      throw new KinshipGraphError(
        'VIEW_LIMIT_EXCEEDED',
        `The projected graph contains ${visibleOccurrenceNodeCount} visible occurrences; the configured limit is ${this.#settings.maxVisibleNodes}.`,
        {
          actual: visibleOccurrenceNodeCount,
          limit: this.#settings.maxVisibleNodes,
          kind: 'nodes',
        },
      );
    }
    const width = componentDrafts.reduce(
      (maximum, component) => Math.max(maximum, component.width),
      Math.max(this.#settings.padding * 2, this.#settings.nodeWidth),
    );
    let verticalOffset = 0;
    const individuals: KinshipGraphLayoutIndividual[] = [];
    const families: KinshipGraphLayoutFamily[] = [];
    const edges: KinshipGraphLayoutEdge[] = [];
    const components: KinshipGraphLayoutComponent[] = [];

    componentDrafts.forEach((draft) => {
      const horizontalOffset = (width - draft.width) / 2;
      const individualOccurrenceIds: string[] = [];
      const familyOccurrenceIds: string[] = [];
      const edgeOccurrenceIds: string[] = [];
      const individualNodeIdByOccurrenceId = new Map<string, GraphNodeId>();

      draft.individuals
        .slice()
        .sort((left, right) =>
          left.occurrenceId < right.occurrenceId ? -1 : left.occurrenceId > right.occurrenceId ? 1 : 0,
        )
        .forEach((occurrence) => {
          const sourceNode = validated.nodeById.get(occurrence.nodeId);
          if (!sourceNode || sourceNode.kind !== 'individual') {
            throw new KinshipGraphError('INVALID_GRAPH', 'An internal individual layout reference is invalid.', {
              nodeId: occurrence.nodeId,
            });
          }

          const layoutNode: KinshipGraphLayoutIndividual = {
            occurrenceId: occurrence.occurrenceId,
            node: sourceNode,
            sourceComponentId: draft.component.id,
            relation: projection.relations.get(occurrence.nodeId) ?? 'relative',
            generationOffset: projection.normalizeToFocusGeneration
              ? occurrence.rank
              : (projection.generationOffsets.get(occurrence.nodeId) ?? null),
            focused: occurrence.canonical && projection.focusNodeId === occurrence.nodeId,
            x: occurrence.x + horizontalOffset,
            y: occurrence.y + verticalOffset,
            width: this.#settings.nodeWidth,
            height: this.#settings.nodeHeight,
          };
          individuals.push(layoutNode);
          individualOccurrenceIds.push(occurrence.occurrenceId);
          individualNodeIdByOccurrenceId.set(occurrence.occurrenceId, occurrence.nodeId);
        });

      draft.families
        .slice()
        .sort((left, right) =>
          left.occurrenceId < right.occurrenceId ? -1 : left.occurrenceId > right.occurrenceId ? 1 : 0,
        )
        .forEach((occurrence) => {
          const relations = validated.familyById.get(occurrence.nodeId);
          if (!relations) {
            throw new KinshipGraphError('INVALID_GRAPH', 'An internal family layout reference is invalid.', {
              nodeId: occurrence.nodeId,
            });
          }

          const layoutFamily: KinshipGraphLayoutFamily = {
            occurrenceId: occurrence.occurrenceId,
            node: relations.node,
            sourceComponentId: draft.component.id,
            partnerNodeIds: occurrence.partnerOccurrenceIds.reduce<GraphNodeId[]>((result, occurrenceId) => {
              const nodeId = individualNodeIdByOccurrenceId.get(occurrenceId);
              if (nodeId !== undefined) result.push(nodeId);
              return result;
            }, []),
            childNodeIds: occurrence.childOccurrenceIds.reduce<GraphNodeId[]>((result, occurrenceId) => {
              const nodeId = individualNodeIdByOccurrenceId.get(occurrenceId);
              if (nodeId !== undefined) result.push(nodeId);
              return result;
            }, []),
            x: occurrence.x + horizontalOffset,
            y: occurrence.y + verticalOffset,
          };
          families.push(layoutFamily);
          familyOccurrenceIds.push(occurrence.occurrenceId);
        });

      const individualOccurrenceIdSet = new Set(individualOccurrenceIds);
      const familyOccurrenceIdSet = new Set(familyOccurrenceIds);
      draft.edges.forEach((occurrence) => {
        const points = occurrence.points.map((point) => ({
          x: point.x + horizontalOffset,
          y: point.y + verticalOffset,
        }));

        if (
          (occurrence.edge.kind === 'partner' &&
            (!individualOccurrenceIdSet.has(occurrence.sourceOccurrenceId) ||
              !familyOccurrenceIdSet.has(occurrence.targetOccurrenceId))) ||
          (occurrence.edge.kind === 'child' &&
            (!familyOccurrenceIdSet.has(occurrence.sourceOccurrenceId) ||
              !individualOccurrenceIdSet.has(occurrence.targetOccurrenceId)))
        ) {
          throw new KinshipGraphError('INVALID_EDGE', 'A projected edge has incompatible layout endpoints.', {
            edgeId: occurrence.edge.id,
          });
        }

        const normalizedPoints = points.reduce<Array<{ readonly x: number; readonly y: number }>>((result, point) => {
          const previous = result[result.length - 1];
          if (!previous || previous.x !== point.x || previous.y !== point.y) {
            result.push({
              x: point.x,
              y: point.y,
            });
          }
          return result;
        }, []);
        const path = normalizedPoints.reduce(
          (value, point, index) =>
            index === 0
              ? `M ${point.x} ${point.y}`
              : `${value} ${normalizedPoints[index - 1]?.x === point.x ? 'V' : 'H'} ${
                  normalizedPoints[index - 1]?.x === point.x ? point.y : point.x
                }`,
          '',
        );
        const layoutEdge: KinshipGraphLayoutEdge = {
          occurrenceId: occurrence.occurrenceId,
          edge: occurrence.edge,
          sourceOccurrenceId: occurrence.sourceOccurrenceId,
          targetOccurrenceId: occurrence.targetOccurrenceId,
          points: normalizedPoints,
          path,
        };
        edges.push(layoutEdge);
        edgeOccurrenceIds.push(occurrence.occurrenceId);
      });

      components.push({
        id: `view-component:${JSON.stringify(draft.component.id)}`,
        sourceComponentId: draft.component.id,
        individualOccurrenceIds,
        familyOccurrenceIds,
        edgeOccurrenceIds,
        x: horizontalOffset,
        y: verticalOffset,
        width: draft.width,
        height: draft.height,
      });
      verticalOffset += draft.height + this.#settings.componentGap;
    });

    const lastComponent = components[components.length - 1];
    const height =
      lastComponent === undefined
        ? Math.max(this.#settings.padding * 2, this.#settings.nodeWidth)
        : lastComponent.y + lastComponent.height;

    if (![width, height, verticalOffset].every(Number.isFinite)) {
      throw new KinshipGraphError('INVALID_OPTIONS', 'The configured geometry produces non-finite layout bounds.');
    }

    return {
      width,
      height,
      individuals,
      families,
      edges,
      components,
    };
  }

  #validateFounderGroups(
    validated: KinshipGraphValidatedData,
    suppliedGroups: readonly KinshipGraphFounderGroup[] | undefined,
  ): readonly KinshipGraphFounderGroup[] {
    if (suppliedGroups === undefined) return [];
    if (!Array.isArray(suppliedGroups)) {
      throw new KinshipGraphError('INVALID_INDIVIDUAL_DATA', 'founderGroups must be an array when supplied.');
    }
    const groupIds = new Set<string>();
    const groupedIndividualIds = new Set<string>();
    return Array.from(suppliedGroups)
      .map((group, index) => {
        const candidate = group as Partial<KinshipGraphFounderGroup> | null;
        if (
          typeof candidate !== 'object' ||
          candidate === null ||
          typeof candidate.id !== 'string' ||
          candidate.id.length === 0 ||
          candidate.id.trim() !== candidate.id ||
          typeof candidate.label !== 'string' ||
          candidate.label.trim().length === 0 ||
          !Array.isArray(candidate.individualIds)
        ) {
          throw new KinshipGraphError(
            'INVALID_INDIVIDUAL_DATA',
            'Every founder group must have an ID, label and individualIds array.',
            { index },
          );
        }
        if (groupIds.has(candidate.id)) {
          throw new KinshipGraphError('INVALID_INDIVIDUAL_DATA', 'Founder group IDs must be unique.', {
            groupId: candidate.id,
          });
        }
        groupIds.add(candidate.id);
        const individualIds = Array.from(candidate.individualIds).map((individualId: unknown) => {
          const node =
            typeof individualId === 'string' ? validated.individualByIndividualId.get(individualId) : undefined;
          if (
            typeof individualId !== 'string' ||
            node === undefined ||
            node.resolution !== 'resolved' ||
            validated.parentFamiliesByChildId.has(node.id)
          ) {
            throw new KinshipGraphError(
              'INVALID_INDIVIDUAL_DATA',
              'Founder groups may contain only resolved individuals without biological parents.',
              { groupId: candidate.id as string },
            );
          }
          if (groupedIndividualIds.has(individualId)) {
            throw new KinshipGraphError(
              'INVALID_INDIVIDUAL_DATA',
              'An individual may belong to only one founder group.',
              { individualId },
            );
          }
          groupedIndividualIds.add(individualId);
          return individualId;
        });
        return {
          id: candidate.id,
          label: candidate.label,
          individualIds: individualIds.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0)),
        };
      })
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  }

  #layoutGenerations(
    validated: KinshipGraphValidatedData,
    projection: KinshipGraphProjection,
    selectedEdges: readonly KinshipGraphEdge[],
    suppliedGroups: readonly KinshipGraphFounderGroup[],
    sharedBands?: {
      readonly lanesByRank: Map<number, number>;
      readonly ranks: Set<number>;
      readonly aligned: boolean;
    },
  ): KinshipGraphLayout {
    const { nodeWidth, nodeHeight, horizontalGap, generationGap, padding, maxVisibleNodes, maxVisibleEdges } =
      this.#settings;
    const selectedIndividuals = validated.nodes
      .filter(
        (node): node is KinshipGraphIndividualNode =>
          node.kind === 'individual' && projection.selectedNodeIds.has(node.id),
      )
      .sort(
        (left, right) =>
          left.lineageDepth - right.lineageDepth || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
      );
    const visibleIndividualIds = new Set(selectedIndividuals.map(({ individualId }) => individualId));
    const visibleGroups = suppliedGroups
      .map((group) => ({ ...group, individualIds: group.individualIds.filter((id) => visibleIndividualIds.has(id)) }))
      .filter((group) => group.individualIds.length > 0);
    const families = Array.from(validated.familyById.values())
      .filter(({ node }) => projection.selectedNodeIds.has(node.id))
      .sort((left, right) => (left.node.id < right.node.id ? -1 : left.node.id > right.node.id ? 1 : 0));
    const nodeCount = selectedIndividuals.length + families.length + visibleGroups.length;
    const edgeCount = selectedEdges.length + visibleGroups.reduce((sum, group) => sum + group.individualIds.length, 0);
    if (nodeCount > maxVisibleNodes || edgeCount > maxVisibleEdges) {
      const nodesExceeded = nodeCount > maxVisibleNodes;
      throw new KinshipGraphError(
        'VIEW_LIMIT_EXCEEDED',
        'The generation view and its origin annotations exceed the configured budget.',
        {
          actual: nodesExceeded ? nodeCount : edgeCount,
          limit: nodesExceeded ? maxVisibleNodes : maxVisibleEdges,
          kind: nodesExceeded ? 'nodes' : 'edges',
        },
      );
    }
    if (selectedIndividuals.length === 0) {
      const width = padding * 2 + 80;
      const height = padding * 2;
      if (![width, height].every(Number.isFinite)) {
        throw new KinshipGraphError(
          'INVALID_OPTIONS',
          'The configured geometry produces non-finite generation bounds.',
        );
      }
      return {
        width,
        height,
        individuals: [],
        families: [],
        edges: [],
        components: [],
        founderGroups: [],
        generationRows: [],
      };
    }

    if (visibleGroups.length > 0) {
      // Origins annotate the complete view; they must never pull unrelated families into one horizontal block.
      const layout = this.#layoutGenerations(validated, projection, selectedEdges, []);
      const individualById = new Map(
        layout.individuals.map((individual) => [individual.node.individualId, individual] as const),
      );
      const headers = visibleGroups
        .map((group) => {
          const members = group.individualIds.map((id) => individualById.get(id)!);
          return {
            group,
            members,
            desiredX: members.reduce((sum, member) => sum + member.x, 0) / members.length,
            x: 0,
          };
        })
        .sort(
          (left, right) =>
            left.desiredX - right.desiredX ||
            (left.group.id < right.group.id ? -1 : left.group.id > right.group.id ? 1 : 0),
        );
      const groupWidth = 640;
      const groupHeight = 144;
      let headerRight = padding + 80 - 24;
      headers.forEach((header) => {
        header.x = Math.max(header.desiredX, headerRight + 24 + groupWidth / 2);
        headerRight = header.x + groupWidth / 2;
      });
      const headerShift = Math.min(
        headers.reduce((sum, header) => sum + header.x - header.desiredX, 0) / headers.length,
        headers[0]!.x - groupWidth / 2 - padding - 80,
      );
      headers.forEach((header) => {
        header.x -= headerShift;
      });
      const laneByGroupId = new Map<string, number>();
      const laneEnds: number[] = [];
      headers
        .map((header) => ({
          header,
          minimum: header.members.reduce((minimum, member) => Math.min(minimum, member.x), header.x),
          maximum: header.members.reduce((maximum, member) => Math.max(maximum, member.x), header.x),
        }))
        .sort(
          (left, right) =>
            left.minimum - right.minimum ||
            left.maximum - right.maximum ||
            (left.header.group.id < right.header.group.id ? -1 : 1),
        )
        .forEach(({ header, minimum, maximum }) => {
          const available = laneEnds.findIndex((end) => end + 12 < minimum);
          const lane = available === -1 ? laneEnds.length : available;
          laneEnds[lane] = maximum;
          laneByGroupId.set(header.group.id, lane);
        });
      const originSpace = groupHeight + 48 + laneEnds.length * 20;
      const headerById = new Map(headers.map((header) => [header.group.id, header] as const));
      const founderGroups: KinshipGraphLayoutFounderGroup[] = visibleGroups.map((group) => {
        const { x, members } = headerById.get(group.id)!;
        const y = padding + groupHeight / 2;
        const branchY = padding + groupHeight + 24 + laneByGroupId.get(group.id)! * 20;
        return {
          id: group.id,
          label: group.label,
          x,
          y,
          width: groupWidth,
          height: groupHeight,
          individualOccurrenceIds: members.map(({ occurrenceId }) => occurrenceId),
          connectors: members.map((member) => {
            const points = [
              { x, y: y + groupHeight / 2 },
              { x, y: branchY },
              { x: member.x, y: branchY },
              { x: member.x, y: member.y + originSpace - nodeHeight / 2 },
            ].filter(
              (point, index, raw) => index === 0 || point.x !== raw[index - 1]?.x || point.y !== raw[index - 1]?.y,
            );
            return {
              targetOccurrenceId: member.occurrenceId,
              points,
              path: points.reduce(
                (path, point, index) =>
                  index === 0
                    ? `M ${point.x} ${point.y}`
                    : `${path} ${points[index - 1]?.x === point.x ? 'V' : 'H'} ${points[index - 1]?.x === point.x ? point.y : point.x}`,
                '',
              ),
            };
          }),
        };
      });
      const width = Math.max(
        layout.width,
        headers.reduce((maximum, header) => Math.max(maximum, header.x + groupWidth / 2 + padding), 0),
      );
      const height = layout.height + originSpace;
      if (
        ![width, height].every(Number.isFinite) ||
        founderGroups.some((group) =>
          group.connectors.some(({ points }) => points.some(({ x, y }) => ![x, y].every(Number.isFinite))),
        )
      ) {
        throw new KinshipGraphError(
          'INVALID_OPTIONS',
          'The configured geometry produces non-finite origin annotations.',
        );
      }
      return {
        ...layout,
        width,
        height,
        individuals: layout.individuals.map((individual) => ({ ...individual, y: individual.y + originSpace })),
        families: layout.families.map((family) => ({ ...family, y: family.y + originSpace })),
        edges: layout.edges.map((edge) => {
          const points = edge.points.map((point) => ({ ...point, y: point.y + originSpace }));
          return {
            ...edge,
            points,
            path: points.reduce(
              (path, point, index) =>
                index === 0
                  ? `M ${point.x} ${point.y}`
                  : `${path} ${points[index - 1]?.x === point.x ? 'V' : 'H'} ${points[index - 1]?.x === point.x ? point.y : point.x}`,
              '',
            ),
          };
        }),
        components: layout.components.map((component) => ({ ...component, y: component.y + originSpace })),
        generationRows: (layout.generationRows ?? []).map((row) => ({ ...row, y: row.y + originSpace })),
        founderGroups,
      };
    }

    const visibleComponents = validated.components
      .filter((component) =>
        selectedIndividuals.some((node) => validated.componentByNodeId.get(node.id)?.id === component.id),
      )
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
    if (visibleComponents.length > 1) {
      // Measure each family first so independent blocks can share generation rows without sharing horizontal space.
      const bands = {
        lanesByRank: new Map<number, number>(),
        ranks: new Set<number>(),
        aligned: false,
      };
      const views = visibleComponents.map((component) => {
        const selectedNodeIds = new Set(component.nodeIds.filter((id) => projection.selectedNodeIds.has(id)));
        const componentProjection = { ...projection, selectedNodeIds };
        const edges = selectedEdges.filter((edge) => selectedNodeIds.has(edge.sourceNodeId));
        this.#layoutGenerations(validated, componentProjection, edges, suppliedGroups, bands);
        return { component, projection: componentProjection, edges };
      });
      let cursor = padding + 80;
      const layouts = views.map((view) => {
        const layout = this.#layoutGenerations(validated, view.projection, view.edges, suppliedGroups, {
          ...bands,
          aligned: true,
        });
        const component = layout.components[0]!;
        const offset = cursor - component.x;
        cursor += component.width + this.#settings.componentGap;
        return {
          ...layout,
          individuals: layout.individuals.map((individual) => ({ ...individual, x: individual.x + offset })),
          families: layout.families.map((family) => ({ ...family, x: family.x + offset })),
          edges: layout.edges.map((edge) => {
            const points = edge.points.map((point) => ({ ...point, x: point.x + offset }));
            return {
              ...edge,
              points,
              path: points.reduce(
                (path, point, index) =>
                  index === 0
                    ? `M ${point.x} ${point.y}`
                    : `${path} ${points[index - 1]?.x === point.x ? 'V' : 'H'} ${points[index - 1]?.x === point.x ? point.y : point.x}`,
                '',
              ),
            };
          }),
          components: layout.components.map((component) => ({ ...component, x: component.x + offset })),
        };
      });
      const individuals = layouts.flatMap((layout) => layout.individuals);
      const layoutFamilies = layouts.flatMap((layout) => layout.families);
      const width = cursor - this.#settings.componentGap + padding;
      const height = layouts.reduce((maximum, layout) => Math.max(maximum, layout.height), 0);
      if (![width, height].every(Number.isFinite))
        throw new KinshipGraphError('INVALID_OPTIONS', 'The configured geometry produces non-finite family bounds.');
      return {
        width,
        height,
        individuals,
        families: layoutFamilies,
        edges: layouts.flatMap((layout) => layout.edges),
        founderGroups: [],
        components: layouts.flatMap((layout) => layout.components),
        generationRows: Array.from(
          new Map(
            layouts.flatMap((layout) => (layout.generationRows ?? []).map((row) => [row.generation, row] as const)),
          ).values(),
        ).sort((left, right) => left.generation - right.generation),
      };
    }

    const rowNodes = selectedIndividuals.reduce<Map<number, KinshipGraphIndividualNode[]>>((rows, node) => {
      const row = rows.get(node.lineageDepth) ?? [];
      row.push(node);
      rows.set(node.lineageDepth, row);
      return rows;
    }, new Map());
    const ranks = Array.from(rowNodes.keys()).sort((left, right) => left - right);
    const leftBoundary = padding + 80;
    const unitsByRank = new Map(
      ranks.map((rank) => {
        const row = rowNodes.get(rank) ?? [];
        const indexById = new Map(row.map((node, index) => [node.id, index] as const));
        const units = new KinshipGraphDisjointSet(row.length);
        families.forEach((family) => {
          const members = (rank === 0 ? family.partners : family.children).filter((id) => indexById.has(id));
          const first = members[0];
          if (first === undefined) return;
          members.slice(1).forEach((id) => {
            units.union(indexById.get(first)!, indexById.get(id)!);
          });
        });
        const membersByUnit = row.reduce<Map<number, KinshipGraphIndividualNode[]>>((result, node, index) => {
          const root = units.find(index);
          const members = result.get(root) ?? [];
          members.push(node);
          result.set(root, members);
          return result;
        }, new Map());
        const rowUnits = Array.from(membersByUnit.values()).map((members) => ({
          id: members[0]!.id,
          members,
          step: nodeWidth + horizontalGap,
          width: members.length * nodeWidth + (members.length - 1) * horizontalGap,
        }));
        rowUnits.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
        return [rank, rowUnits] as const;
      }),
    );
    const founderUnits = unitsByRank.get(0) ?? [];
    const founderUnitByNodeId = new Map(
      founderUnits.flatMap((unit) => unit.members.map((node) => [node.id, unit] as const)),
    );
    const neighboringFounders = new Map(founderUnits.map((unit) => [unit.id, new Set<string>()] as const));
    families.forEach((family) => {
      if (family.partners.some((id) => validated.nodeById.get(id)?.lineageDepth !== 1)) return;
      const ancestors = family.partners.map((id) => {
        const parentFamilyId = validated.parentFamiliesByChildId.get(id)?.[0];
        const parentFamily = parentFamilyId === undefined ? undefined : validated.familyById.get(parentFamilyId);
        const parents = parentFamily?.partners.flatMap((parentId) => founderUnitByNodeId.get(parentId) ?? []) ?? [];
        return parents.length > 0 && parents.every((unit) => unit.id === parents[0]!.id) ? parents[0] : undefined;
      });
      const first = ancestors[0];
      const second = ancestors[1];
      if (first === undefined || second === undefined || first.id === second.id) return;
      neighboringFounders.get(first.id)!.add(second.id);
      neighboringFounders.get(second.id)!.add(first.id);
    });
    const founderUnitById = new Map(founderUnits.map((unit) => [unit.id, unit] as const));
    const orderedFounders: typeof founderUnits = [];
    const visitedFounders = new Set<string>();
    founderUnits.forEach((unit) => {
      const pending = [unit.id];
      while (pending.length > 0) {
        const id = pending.pop()!;
        if (visitedFounders.has(id)) continue;
        visitedFounders.add(id);
        orderedFounders.push(founderUnitById.get(id)!);
        pending.push(
          ...Array.from(neighboringFounders.get(id) ?? []).sort((left, right) =>
            left < right ? 1 : left > right ? -1 : 0,
          ),
        );
      }
    });
    unitsByRank.set(0, orderedFounders);
    const xByNodeId = new Map<GraphNodeId, number>();
    // Whole sibling rows need space first; upward passes then put each parent pair over its own children.
    const passes = [
      ...ranks.map((rank) => ({ rank, upward: false })),
      ...Array.from({ length: 4 }, () => [
        ...ranks
          .slice()
          .reverse()
          .map((rank) => ({ rank, upward: true })),
        ...ranks.map((rank) => ({ rank, upward: false })),
      ]).flat(),
    ];
    passes.forEach(({ rank, upward }) => {
      const units = unitsByRank.get(rank) ?? [];
      const desiredByUnitId = new Map(
        units.map((unit) => {
          const localXById = new Map(
            unit.members.map(
              (member, index) => [member.id, (index - (unit.members.length - 1) / 2) * unit.step] as const,
            ),
          );
          const connectedFamilies = new Set(
            unit.members.flatMap(
              (member) =>
                (upward ? validated.childFamiliesByPartnerId : validated.parentFamiliesByChildId).get(member.id) ?? [],
            ),
          );
          const anchors = Array.from(connectedFamilies).flatMap((id) => {
            const family = validated.familyById.get(id)!;
            const relatives = (upward ? family.children : family.partners).filter((relativeId) =>
              xByNodeId.has(relativeId),
            );
            if (relatives.length === 0 || !projection.selectedNodeIds.has(id)) return [];
            if (upward && family.partners.some((partnerId) => validated.nodeById.get(partnerId)?.lineageDepth !== rank))
              return [];
            const members = (upward ? family.partners : family.children).filter((memberId) => localXById.has(memberId));
            return [
              relatives.reduce((sum, relativeId) => sum + xByNodeId.get(relativeId)!, 0) / relatives.length -
                members.reduce((sum, memberId) => sum + localXById.get(memberId)!, 0) / members.length,
            ];
          });
          return [
            unit.id,
            anchors.length > 0
              ? anchors.reduce((sum, x) => sum + x, 0) / anchors.length
              : unit.members.reduce((sum, member) => sum + (xByNodeId.get(member.id) ?? 0), 0) / unit.members.length,
          ] as const;
        }),
      );
      if (!upward && rank > 0) {
        units.sort(
          (left, right) =>
            (desiredByUnitId.get(left.id) ?? 0) - (desiredByUnitId.get(right.id) ?? 0) ||
            (left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
        );
      }
      const offsets: number[] = [];
      units.forEach((unit, index) => {
        const previous = units[index - 1];
        const gap = horizontalGap * 1.5;
        offsets.push(
          previous === undefined ? unit.width / 2 : offsets[index - 1]! + previous.width / 2 + gap + unit.width / 2,
        );
      });
      // Pool overlapping blocks symmetrically, instead of pushing every later family to the right.
      const pools: { start: number; end: number; sum: number; count: number }[] = [];
      units.forEach((unit, index) => {
        pools.push({ start: index, end: index, sum: (desiredByUnitId.get(unit.id) ?? 0) - offsets[index]!, count: 1 });
        while (pools.length > 1) {
          const right = pools[pools.length - 1]!;
          const left = pools[pools.length - 2]!;
          if (left.sum / left.count <= right.sum / right.count) break;
          pools.splice(-2, 2, {
            start: left.start,
            end: right.end,
            sum: left.sum + right.sum,
            count: left.count + right.count,
          });
        }
      });
      pools.forEach((pool) => {
        units.slice(pool.start, pool.end + 1).forEach((unit, index) => {
          const center = pool.sum / pool.count + offsets[pool.start + index]!;
          unit.members.forEach((member, memberIndex) => {
            xByNodeId.set(member.id, center + (memberIndex - (unit.members.length - 1) / 2) * unit.step);
          });
        });
      });
    });
    const minimumX = Array.from(xByNodeId.values()).reduce(
      (minimum, x) => Math.min(minimum, x - nodeWidth / 2),
      Infinity,
    );
    const horizontalShift = leftBoundary - minimumX;
    xByNodeId.forEach((x, id) => xByNodeId.set(id, x + horizontalShift));

    const visiblePartnersByFamilyId = new Map(
      families.map((family) => [family.node.id, family.partners.filter((id) => xByNodeId.has(id))] as const),
    );
    const visibleChildrenByFamilyId = new Map(
      families.map((family) => [family.node.id, family.children.filter((id) => xByNodeId.has(id))] as const),
    );
    const familyRankById = new Map(
      families.map((family) => {
        const visibleChildren = visibleChildrenByFamilyId.get(family.node.id) ?? [];
        const visiblePartners = visiblePartnersByFamilyId.get(family.node.id) ?? [];
        const rank =
          visibleChildren.length > 0
            ? family.node.lineageDepth
            : visiblePartners.reduce((maximum, id) => {
                const node = validated.nodeById.get(id);
                return Math.max(maximum, node?.lineageDepth ?? 0);
              }, 0);
        return [family.node.id, rank] as const;
      }),
    );
    const familyXById = new Map(
      families.map((family) => {
        const partners = visiblePartnersByFamilyId.get(family.node.id) ?? [];
        const anchors = partners.length > 0 ? partners : (visibleChildrenByFamilyId.get(family.node.id) ?? []);
        return [
          family.node.id,
          anchors.reduce((sum, id) => sum + (xByNodeId.get(id) ?? 0), 0) / Math.max(1, anchors.length),
        ] as const;
      }),
    );
    const cardRight = selectedIndividuals.reduce(
      (maximum, node) => Math.max(maximum, (xByNodeId.get(node.id) ?? 0) + nodeWidth / 2),
      leftBoundary,
    );
    const crossGenerationFamilies = families.filter((family) =>
      (visiblePartnersByFamilyId.get(family.node.id) ?? []).some(
        (id) => validated.nodeById.get(id)?.lineageDepth !== familyRankById.get(family.node.id),
      ),
    );
    const corridorXByFamilyId = new Map<GraphNodeId, number>();
    crossGenerationFamilies.forEach((family, index) => {
      const familyRank = familyRankById.get(family.node.id) ?? 0;
      const firstRank = (visiblePartnersByFamilyId.get(family.node.id) ?? []).reduce(
        (minimum, id) => Math.min(minimum, validated.nodeById.get(id)?.lineageDepth ?? familyRank),
        familyRank,
      );
      const occupied: { minimum: number; maximum: number }[] = [];
      selectedIndividuals
        .filter((node) => node.lineageDepth > firstRank && node.lineageDepth <= familyRank)
        .map((node) => ({
          minimum: xByNodeId.get(node.id)! - nodeWidth / 2 - 12,
          maximum: xByNodeId.get(node.id)! + nodeWidth / 2 + 12,
        }))
        .sort((left, right) => left.minimum - right.minimum)
        .forEach((interval) => {
          const previous = occupied.at(-1);
          if (previous !== undefined && interval.minimum <= previous.maximum)
            previous.maximum = Math.max(previous.maximum, interval.maximum);
          else occupied.push(interval);
        });
      const familyX = familyXById.get(family.node.id) ?? 0;
      const candidates = [leftBoundary - 24, cardRight + 32 + index * 18];
      occupied.slice(1).forEach((interval, intervalIndex) => {
        const left = occupied[intervalIndex]!.maximum;
        const right = interval.minimum;
        candidates.push(left, right, Math.max(left, Math.min(right, familyX)));
      });
      const corridor = candidates
        .filter((x) => Array.from(corridorXByFamilyId.values()).every((existing) => Math.abs(existing - x) >= 8))
        .sort((left, right) => Math.abs(left - familyX) - Math.abs(right - familyX) || left - right)[0];
      corridorXByFamilyId.set(family.node.id, corridor ?? cardRight + 32 + index * 18);
    });
    const intervalsByRank = new Map<
      number,
      Array<{ readonly familyId: string; readonly minimumX: number; readonly maximumX: number }>
    >();
    families.forEach((family) => {
      const points = [
        familyXById.get(family.node.id) ?? 0,
        ...(visiblePartnersByFamilyId.get(family.node.id) ?? []).map((id) => xByNodeId.get(id) ?? 0),
        ...(visibleChildrenByFamilyId.get(family.node.id) ?? []).map((id) => xByNodeId.get(id) ?? 0),
      ];
      const corridor = corridorXByFamilyId.get(family.node.id);
      if (corridor !== undefined) points.push(corridor);
      const rank = familyRankById.get(family.node.id) ?? 0;
      const intervals = intervalsByRank.get(rank) ?? [];
      intervals.push({
        familyId: family.node.id,
        minimumX: points.reduce((minimum, x) => Math.min(minimum, x), Infinity),
        maximumX: points.reduce((maximum, x) => Math.max(maximum, x), -Infinity),
      });
      intervalsByRank.set(rank, intervals);
    });
    const laneByFamilyId = new Map<string, number>();
    const lanesByRank = new Map<number, number>();
    intervalsByRank.forEach((intervals, rank) => {
      const laneEnds: number[] = [];
      intervals
        .sort(
          (left, right) =>
            left.minimumX - right.minimumX ||
            left.maximumX - right.maximumX ||
            (left.familyId < right.familyId ? -1 : left.familyId > right.familyId ? 1 : 0),
        )
        .forEach((interval) => {
          const available = laneEnds.findIndex((end) => end + 12 < interval.minimumX);
          const lane = available === -1 ? laneEnds.length : available;
          laneEnds[lane] = interval.maximumX;
          laneByFamilyId.set(interval.familyId, lane);
        });
      lanesByRank.set(rank, laneEnds.length);
    });
    const ownRanks = new Set([...ranks, ...familyRankById.values()]);
    if (sharedBands !== undefined && !sharedBands.aligned) {
      ownRanks.forEach((rank) => sharedBands.ranks.add(rank));
      lanesByRank.forEach((lanes, rank) =>
        sharedBands.lanesByRank.set(rank, Math.max(lanes, sharedBands.lanesByRank.get(rank) ?? 0)),
      );
    }
    const layoutRanks = Array.from(sharedBands?.aligned ? sharedBands.ranks : ownRanks).sort(
      (left, right) => left - right,
    );
    const rowYByRank = new Map<number, number>();
    let rowY = padding + nodeHeight / 2;
    layoutRanks.forEach((rank, index) => {
      const previousRank = layoutRanks[index - 1];
      if (previousRank !== undefined) {
        rowY +=
          (rank - previousRank) * nodeHeight +
          Math.max(
            generationGap,
            48 + ((sharedBands?.aligned ? sharedBands.lanesByRank : lanesByRank).get(previousRank) ?? 0) * 20,
          ) +
          Math.max(0, rank - previousRank - 1) * generationGap;
      }
      rowYByRank.set(rank, rowY);
    });
    const focusedNode = projection.focusNodeId === null ? undefined : validated.nodeById.get(projection.focusNodeId);
    const individuals: KinshipGraphLayoutIndividual[] = selectedIndividuals.map((node) => ({
      occurrenceId: `occurrence:${JSON.stringify(['individual', node.id])}`,
      node,
      sourceComponentId: validated.componentByNodeId.get(node.id)?.id as ComponentId,
      relation: projection.relations.get(node.id) ?? 'relative',
      generationOffset: focusedNode === undefined ? null : node.lineageDepth - focusedNode.lineageDepth,
      focused: projection.focusNodeId === node.id,
      x: xByNodeId.get(node.id) ?? 0,
      y: rowYByRank.get(node.lineageDepth) ?? 0,
      width: nodeWidth,
      height: nodeHeight,
    }));
    const individualByNodeId = new Map(individuals.map((individual) => [individual.node.id, individual] as const));
    const layoutFamilies: KinshipGraphLayoutFamily[] = families.map((family) => ({
      occurrenceId: `occurrence:${JSON.stringify(['family', family.node.id])}`,
      node: family.node,
      sourceComponentId: validated.componentByNodeId.get(family.node.id)?.id as ComponentId,
      partnerNodeIds: visiblePartnersByFamilyId.get(family.node.id) ?? [],
      childNodeIds: visibleChildrenByFamilyId.get(family.node.id) ?? [],
      x: familyXById.get(family.node.id) ?? 0,
      y:
        (rowYByRank.get(familyRankById.get(family.node.id) ?? 0) ?? 0) +
        nodeHeight / 2 +
        28 +
        (laneByFamilyId.get(family.node.id) ?? 0) * 20,
    }));
    const familyByNodeId = new Map(layoutFamilies.map((family) => [family.node.id, family] as const));
    const edges: KinshipGraphLayoutEdge[] = selectedEdges
      .slice()
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
      .map((edge) => {
        const family = familyByNodeId.get(edge.kind === 'partner' ? edge.targetNodeId : edge.sourceNodeId);
        const individual = individualByNodeId.get(edge.kind === 'partner' ? edge.sourceNodeId : edge.targetNodeId);
        if (!family || !individual)
          throw new KinshipGraphError('INVALID_EDGE', 'A generation edge has no visible endpoint.', {
            edgeId: edge.id,
          });
        const crossGeneration =
          edge.kind === 'partner' && individual.node.lineageDepth !== familyRankById.get(family.node.id);
        const corridorX = corridorXByFamilyId.get(family.node.id) ?? cardRight + 32;
        const rawPoints =
          edge.kind === 'child'
            ? [
                { x: family.x, y: family.y },
                { x: individual.x, y: family.y },
                { x: individual.x, y: individual.y - nodeHeight / 2 },
              ]
            : crossGeneration
              ? [
                  { x: individual.x, y: individual.y + nodeHeight / 2 },
                  { x: individual.x, y: individual.y + nodeHeight / 2 + 12 },
                  { x: corridorX, y: individual.y + nodeHeight / 2 + 12 },
                  { x: corridorX, y: family.y },
                  { x: family.x, y: family.y },
                ]
              : [
                  { x: individual.x, y: individual.y + nodeHeight / 2 },
                  { x: individual.x, y: family.y },
                  { x: family.x, y: family.y },
                ];
        const points = rawPoints.filter(
          (point, index) => index === 0 || point.x !== rawPoints[index - 1]?.x || point.y !== rawPoints[index - 1]?.y,
        );
        return {
          occurrenceId: `occurrence:${JSON.stringify(['edge', edge.id])}`,
          edge,
          sourceOccurrenceId: edge.kind === 'partner' ? individual.occurrenceId : family.occurrenceId,
          targetOccurrenceId: edge.kind === 'partner' ? family.occurrenceId : individual.occurrenceId,
          points,
          path: points.reduce(
            (path, point, index) =>
              index === 0
                ? `M ${point.x} ${point.y}`
                : `${path} ${points[index - 1]?.x === point.x ? 'V' : 'H'} ${points[index - 1]?.x === point.x ? point.y : point.x}`,
            '',
          ),
        };
      });
    const components: KinshipGraphLayoutComponent[] = validated.components
      .slice()
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
      .flatMap((component) => {
        const componentIndividuals = individuals.filter(({ sourceComponentId }) => sourceComponentId === component.id);
        if (componentIndividuals.length === 0) return [];
        const componentFamilies = layoutFamilies.filter(({ sourceComponentId }) => sourceComponentId === component.id);
        const componentEdges = edges.filter(
          ({ edge }) => validated.componentByNodeId.get(edge.sourceNodeId)?.id === component.id,
        );
        const points = [
          ...componentIndividuals.flatMap((individual) => [
            { x: individual.x - nodeWidth / 2, y: individual.y - nodeHeight / 2 },
            { x: individual.x + nodeWidth / 2, y: individual.y + nodeHeight / 2 },
          ]),
          ...componentFamilies.map(({ x, y }) => ({ x, y })),
          ...componentEdges.flatMap(({ points }) => points),
        ];
        const bounds = points.reduce(
          (result, point) => ({
            left: Math.min(result.left, point.x),
            right: Math.max(result.right, point.x),
            top: Math.min(result.top, point.y),
            bottom: Math.max(result.bottom, point.y),
          }),
          { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity },
        );
        return [
          {
            id: `view-component:${JSON.stringify(component.id)}`,
            sourceComponentId: component.id,
            individualOccurrenceIds: componentIndividuals.map(({ occurrenceId }) => occurrenceId),
            familyOccurrenceIds: componentFamilies.map(({ occurrenceId }) => occurrenceId),
            edgeOccurrenceIds: componentEdges.map(({ occurrenceId }) => occurrenceId),
            x: bounds.left,
            y: bounds.top,
            width: bounds.right - bounds.left,
            height: bounds.bottom - bounds.top,
          },
        ];
      });
    const width =
      Math.max(
        cardRight,
        edges.reduce((maximum, edge) => edge.points.reduce((bound, point) => Math.max(bound, point.x), maximum), 0),
      ) + padding;
    const height =
      Math.max(
        individuals.reduce((maximum, individual) => Math.max(maximum, individual.y + nodeHeight / 2), 0),
        layoutFamilies.reduce((maximum, family) => Math.max(maximum, family.y + 4), 0),
      ) + padding;
    if (
      ![width, height].every(Number.isFinite) ||
      individuals.some(({ x, y }) => ![x, y].every(Number.isFinite)) ||
      edges.some(({ points }) => points.some(({ x, y }) => ![x, y].every(Number.isFinite)))
    ) {
      throw new KinshipGraphError(
        'INVALID_OPTIONS',
        'The configured geometry produces non-finite generation coordinates.',
      );
    }
    return {
      width,
      height,
      individuals,
      families: layoutFamilies,
      edges,
      components,
      founderGroups: [],
      generationRows: ranks.map((rank) => ({ generation: rank + 1, y: rowYByRank.get(rank) ?? 0 })),
    };
  }

  #validateGraph(graph: KinshipGraphData): KinshipGraphValidatedData {
    if (typeof graph !== 'object' || graph === null) {
      throw new KinshipGraphError('INVALID_GRAPH', 'graph must be an object.');
    }

    const graphCandidate = graph as {
      readonly schemaVersion?: unknown;
      readonly nodes?: unknown;
      readonly edges?: unknown;
      readonly components?: unknown;
    };
    const schemaVersion = graphCandidate.schemaVersion;
    if (schemaVersion !== 1) {
      const schemaVersionDiagnostic =
        typeof schemaVersion === 'object' || typeof schemaVersion === 'function'
          ? typeof schemaVersion
          : String(schemaVersion);
      throw new KinshipGraphError(
        'UNSUPPORTED_SCHEMA_VERSION',
        `kinship-graph supports schemaVersion 1; received ${schemaVersionDiagnostic}.`,
        {
          schemaVersion: schemaVersionDiagnostic,
        },
      );
    }

    const graphNodes = graphCandidate.nodes;
    if (!Array.isArray(graphNodes)) {
      throw new KinshipGraphError('INVALID_GRAPH', 'graph nodes, edges, and components must be arrays.');
    }
    const graphEdges = graphCandidate.edges;
    if (!Array.isArray(graphEdges)) {
      throw new KinshipGraphError('INVALID_GRAPH', 'graph nodes, edges, and components must be arrays.');
    }
    const graphComponents = graphCandidate.components;
    if (!Array.isArray(graphComponents)) {
      throw new KinshipGraphError('INVALID_GRAPH', 'graph nodes, edges, and components must be arrays.');
    }
    const nodeCount = graphNodes.length;

    const nodes: Array<KinshipGraphIndividualNode | KinshipGraphFamilyNode> = [];
    const nodeById = new Map<GraphNodeId, KinshipGraphIndividualNode | KinshipGraphFamilyNode>();
    const individualByIndividualId = new Map<string, KinshipGraphIndividualNode>();
    const familyById = new Map<
      GraphNodeId,
      { node: KinshipGraphFamilyNode; partners: GraphNodeId[]; children: GraphNodeId[] }
    >();
    const familyIdByPairId = new Map<string, GraphNodeId>();
    let nodeIndex = 0;

    while (nodeIndex < nodeCount) {
      if (!Object.hasOwn(graphNodes, nodeIndex)) {
        throw new KinshipGraphError('INVALID_GRAPH', 'graph.nodes must not contain sparse entries.', {
          index: nodeIndex,
        });
      }

      const node = graphNodes[nodeIndex] as unknown;
      if (typeof node !== 'object' || node === null) {
        throw new KinshipGraphError('INVALID_GRAPH', 'Every graph node must be an object.', {
          index: nodeIndex,
        });
      }

      const sourceCandidate = node as KinshipGraphNodeCandidate;
      const candidateId = sourceCandidate.id;
      if (typeof candidateId !== 'string' || candidateId.length === 0 || candidateId.trim() !== candidateId) {
        throw new KinshipGraphError('INVALID_GRAPH', 'Every graph node must have a non-empty, unpadded ID.', {
          index: nodeIndex,
        });
      }

      if (nodeById.has(candidateId)) {
        throw new KinshipGraphError('DUPLICATE_NODE_ID', `Duplicate graph node ID: ${candidateId}.`, {
          nodeId: candidateId,
        });
      }

      const lineageDepth = sourceCandidate.lineageDepth;
      if (typeof lineageDepth !== 'number' || !Number.isSafeInteger(lineageDepth) || lineageDepth < 0) {
        throw new KinshipGraphError('INVALID_GRAPH', 'Every graph node must have a non-negative lineageDepth.', {
          nodeId: candidateId,
        });
      }

      const kind = sourceCandidate.kind;
      if (kind === 'individual') {
        const individualId = sourceCandidate.individualId;
        if (typeof individualId !== 'string' || individualId.length === 0 || individualId.trim() !== individualId) {
          throw new KinshipGraphError('INVALID_GRAPH', `Individual node ${candidateId} is malformed.`, {
            nodeId: candidateId,
          });
        }
        const resolution = sourceCandidate.resolution;
        if (resolution !== 'resolved' && resolution !== 'unresolved') {
          throw new KinshipGraphError('INVALID_GRAPH', `Individual node ${candidateId} is malformed.`, {
            nodeId: candidateId,
          });
        }
        const gender = sourceCandidate.gender;
        if (gender !== 'male' && gender !== 'female' && gender !== 'unknown') {
          throw new KinshipGraphError('INVALID_GRAPH', `Individual node ${candidateId} is malformed.`, {
            nodeId: candidateId,
          });
        }

        if (individualByIndividualId.has(individualId)) {
          throw new KinshipGraphError(
            'DUPLICATE_INDIVIDUAL_ID',
            `Duplicate individualId in graph nodes: ${individualId}.`,
            {
              individualId,
            },
          );
        }

        const individualNode: KinshipGraphIndividualNode = {
          id: candidateId,
          kind: 'individual',
          individualId,
          resolution,
          gender,
          lineageDepth,
        };
        nodes.push(individualNode);
        nodeById.set(individualNode.id, individualNode);
        individualByIndividualId.set(individualNode.individualId, individualNode);
      } else if (kind === 'family') {
        const pairIds = sourceCandidate.pairIds;
        if (!Array.isArray(pairIds)) {
          throw new KinshipGraphError('INVALID_GRAPH', `Family node ${candidateId} is malformed.`, {
            nodeId: candidateId,
          });
        }
        const missingParentRoles = sourceCandidate.missingParentRoles;
        if (!Array.isArray(missingParentRoles)) {
          throw new KinshipGraphError('INVALID_GRAPH', `Family node ${candidateId} is malformed.`, {
            nodeId: candidateId,
          });
        }
        const origin = sourceCandidate.origin;
        if (origin !== 'parentage' && origin !== 'pair' && origin !== 'both') {
          throw new KinshipGraphError('INVALID_GRAPH', `Family node ${candidateId} is malformed.`, {
            nodeId: candidateId,
          });
        }
        const pairIdCount = pairIds.length;
        const normalizedPairIds: string[] = [];
        const normalizedMissingParentRoles: Array<'father' | 'mother'> = [];
        const pairIdSet = new Set<string>();
        const missingParentRoleSet = new Set<'father' | 'mother'>();
        let pairIdIndex = 0;
        while (pairIdIndex < pairIdCount) {
          if (!Object.hasOwn(pairIds, pairIdIndex)) {
            throw new KinshipGraphError(
              'INVALID_GRAPH',
              `Family node ${candidateId} pairIds must not contain sparse entries.`,
              {
                nodeId: candidateId,
                index: pairIdIndex,
              },
            );
          }
          const pairId = pairIds[pairIdIndex];
          if (
            typeof pairId !== 'string' ||
            pairId.length === 0 ||
            pairId.trim() !== pairId ||
            pairIdSet.has(pairId) ||
            familyIdByPairId.has(pairId)
          ) {
            throw new KinshipGraphError('INVALID_GRAPH', `Family node ${candidateId} pairIds are malformed.`, {
              nodeId: candidateId,
              index: pairIdIndex,
            });
          }
          pairIdSet.add(pairId);
          familyIdByPairId.set(pairId, candidateId);
          normalizedPairIds.push(pairId);
          pairIdIndex += 1;
        }

        const missingParentRoleCount = missingParentRoles.length;
        let missingParentRoleIndex = 0;
        while (missingParentRoleIndex < missingParentRoleCount) {
          if (!Object.hasOwn(missingParentRoles, missingParentRoleIndex)) {
            throw new KinshipGraphError(
              'INVALID_GRAPH',
              `Family node ${candidateId} missingParentRoles must not contain sparse entries.`,
              {
                nodeId: candidateId,
                index: missingParentRoleIndex,
              },
            );
          }
          const role = missingParentRoles[missingParentRoleIndex];
          if ((role !== 'father' && role !== 'mother') || missingParentRoleSet.has(role)) {
            throw new KinshipGraphError(
              'INVALID_GRAPH',
              `Family node ${candidateId} missingParentRoles are malformed.`,
              {
                nodeId: candidateId,
                index: missingParentRoleIndex,
              },
            );
          }
          missingParentRoleSet.add(role);
          normalizedMissingParentRoles.push(role);
          missingParentRoleIndex += 1;
        }
        normalizedPairIds.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
        normalizedMissingParentRoles.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));

        const familyNode: KinshipGraphFamilyNode = {
          id: candidateId,
          kind: 'family',
          pairIds: normalizedPairIds,
          origin,
          missingParentRoles: normalizedMissingParentRoles,
          lineageDepth,
        };
        nodes.push(familyNode);
        nodeById.set(familyNode.id, familyNode);
        familyById.set(familyNode.id, {
          node: familyNode,
          partners: [],
          children: [],
        });
      } else {
        throw new KinshipGraphError('INVALID_GRAPH', `Graph node ${candidateId} has an unsupported kind.`, {
          nodeId: candidateId,
        });
      }

      nodeIndex += 1;
    }

    const edges: KinshipGraphEdge[] = [];
    const edgeIds = new Set<string>();
    const relationshipIds = new Set<string>();
    const partnerRoleIds = new Set<string>();
    const partnerRoleByIndividualNodeId = new Map<GraphNodeId, 'male' | 'female'>();
    const partnerRolesByFamilyId = new Map<GraphNodeId, Set<'male' | 'female'>>();
    const parentFamilyByChildNodeId = new Map<GraphNodeId, GraphNodeId>();
    const edgeCount = graphEdges.length;
    let edgeIndex = 0;
    while (edgeIndex < edgeCount) {
      if (!Object.hasOwn(graphEdges, edgeIndex)) {
        throw new KinshipGraphError('INVALID_GRAPH', 'graph.edges must not contain sparse entries.', {
          index: edgeIndex,
        });
      }

      const edge = graphEdges[edgeIndex] as unknown;
      if (typeof edge !== 'object' || edge === null) {
        throw new KinshipGraphError('INVALID_EDGE', 'Every graph edge must be an object.', {
          index: edgeIndex,
        });
      }

      const sourceCandidate = edge as KinshipGraphEdgeCandidate;
      const candidateId = sourceCandidate.id;
      if (typeof candidateId !== 'string' || candidateId.length === 0 || candidateId.trim() !== candidateId) {
        throw new KinshipGraphError('INVALID_EDGE', 'Every graph edge must have valid IDs.', {
          index: edgeIndex,
        });
      }
      const sourceNodeId = sourceCandidate.sourceNodeId;
      if (typeof sourceNodeId !== 'string' || sourceNodeId.length === 0 || sourceNodeId.trim() !== sourceNodeId) {
        throw new KinshipGraphError('INVALID_EDGE', 'Every graph edge must have valid IDs.', {
          index: edgeIndex,
        });
      }
      const targetNodeId = sourceCandidate.targetNodeId;
      if (typeof targetNodeId !== 'string' || targetNodeId.length === 0 || targetNodeId.trim() !== targetNodeId) {
        throw new KinshipGraphError('INVALID_EDGE', 'Every graph edge must have valid IDs.', {
          index: edgeIndex,
        });
      }

      if (edgeIds.has(candidateId)) {
        throw new KinshipGraphError('DUPLICATE_EDGE_ID', `Duplicate graph edge ID: ${candidateId}.`, {
          edgeId: candidateId,
        });
      }

      const source = nodeById.get(sourceNodeId);
      const target = nodeById.get(targetNodeId);
      if (!source || !target) {
        throw new KinshipGraphError('MISSING_EDGE_NODE', `Graph edge ${candidateId} references a missing node.`, {
          edgeId: candidateId,
        });
      }

      const kind = sourceCandidate.kind;
      const role = kind === 'partner' ? sourceCandidate.role : undefined;
      if (
        (kind === 'partner' &&
          (source.kind !== 'individual' || target.kind !== 'family' || (role !== 'male' && role !== 'female'))) ||
        (kind === 'child' && (source.kind !== 'family' || target.kind !== 'individual')) ||
        (kind !== 'partner' && kind !== 'child')
      ) {
        throw new KinshipGraphError('INVALID_EDGE', `Graph edge ${candidateId} has invalid direction or metadata.`, {
          edgeId: candidateId,
        });
      }

      const relationshipId = JSON.stringify([kind, sourceNodeId, targetNodeId]);
      const partnerRoleId = kind === 'partner' ? JSON.stringify([targetNodeId, role]) : null;
      if (relationshipIds.has(relationshipId) || (partnerRoleId !== null && partnerRoleIds.has(partnerRoleId))) {
        throw new KinshipGraphError('INVALID_EDGE', `Graph edge ${candidateId} duplicates an existing relationship.`, {
          edgeId: candidateId,
        });
      }

      const normalizedEdge: KinshipGraphEdge =
        kind === 'partner'
          ? {
              id: candidateId,
              kind: 'partner',
              sourceNodeId,
              targetNodeId,
              role: role === 'male' ? 'male' : 'female',
            }
          : {
              id: candidateId,
              kind: 'child',
              sourceNodeId,
              targetNodeId,
            };
      edges.push(normalizedEdge);
      edgeIds.add(normalizedEdge.id);
      relationshipIds.add(relationshipId);
      if (partnerRoleId !== null) partnerRoleIds.add(partnerRoleId);
      const family = familyById.get(
        normalizedEdge.kind === 'partner' ? normalizedEdge.targetNodeId : normalizedEdge.sourceNodeId,
      );
      if (!family) {
        throw new KinshipGraphError('INVALID_EDGE', `Graph edge ${candidateId} does not reference a family node.`, {
          edgeId: candidateId,
        });
      }
      if (normalizedEdge.kind === 'partner') {
        const existingRole = partnerRoleByIndividualNodeId.get(normalizedEdge.sourceNodeId);
        if (existingRole !== undefined && existingRole !== normalizedEdge.role) {
          throw new KinshipGraphError(
            'INVALID_GRAPH',
            `Individual node ${normalizedEdge.sourceNodeId} has inconsistent partner roles.`,
            {
              nodeId: normalizedEdge.sourceNodeId,
            },
          );
        }
        partnerRoleByIndividualNodeId.set(normalizedEdge.sourceNodeId, normalizedEdge.role);
        const roles = partnerRolesByFamilyId.get(normalizedEdge.targetNodeId) ?? new Set<'male' | 'female'>();
        roles.add(normalizedEdge.role);
        partnerRolesByFamilyId.set(normalizedEdge.targetNodeId, roles);
        family.partners.push(normalizedEdge.sourceNodeId);
      } else {
        if (parentFamilyByChildNodeId.has(normalizedEdge.targetNodeId)) {
          throw new KinshipGraphError(
            'INVALID_GRAPH',
            `Individual node ${normalizedEdge.targetNodeId} belongs to more than one biological family.`,
            {
              nodeId: normalizedEdge.targetNodeId,
            },
          );
        }
        parentFamilyByChildNodeId.set(normalizedEdge.targetNodeId, normalizedEdge.sourceNodeId);
        family.children.push(normalizedEdge.targetNodeId);
      }
      edgeIndex += 1;
    }

    const components: KinshipGraphComponent[] = [];
    const componentIds = new Set<ComponentId>();
    const componentByNodeId = new Map<GraphNodeId, KinshipGraphComponent>();
    const componentCount = graphComponents.length;
    let componentIndex = 0;
    while (componentIndex < componentCount) {
      if (!Object.hasOwn(graphComponents, componentIndex)) {
        throw new KinshipGraphError('INVALID_COMPONENT', 'graph.components must not contain sparse entries.', {
          index: componentIndex,
        });
      }

      const component = graphComponents[componentIndex] as unknown;
      if (typeof component !== 'object' || component === null) {
        throw new KinshipGraphError('INVALID_COMPONENT', 'Every graph component must be an object.', {
          index: componentIndex,
        });
      }

      const sourceCandidate = component as KinshipGraphComponentCandidate;
      const candidateId = sourceCandidate.id;
      if (typeof candidateId !== 'string' || candidateId.length === 0 || candidateId.trim() !== candidateId) {
        throw new KinshipGraphError('INVALID_COMPONENT', 'A graph component is malformed.', {
          index: componentIndex,
        });
      }
      const nodeIds = sourceCandidate.nodeIds;
      if (!Array.isArray(nodeIds)) {
        throw new KinshipGraphError('INVALID_COMPONENT', 'A graph component is malformed.', {
          index: componentIndex,
        });
      }
      const componentNodeCount = nodeIds.length;
      if (componentNodeCount === 0) {
        throw new KinshipGraphError('INVALID_COMPONENT', 'A graph component is malformed.', {
          index: componentIndex,
        });
      }
      const rootNodeIds = sourceCandidate.rootNodeIds;
      if (!Array.isArray(rootNodeIds)) {
        throw new KinshipGraphError('INVALID_COMPONENT', 'A graph component is malformed.', {
          index: componentIndex,
        });
      }
      const minLineageDepth = sourceCandidate.minLineageDepth;
      if (typeof minLineageDepth !== 'number' || !Number.isSafeInteger(minLineageDepth) || minLineageDepth < 0) {
        throw new KinshipGraphError('INVALID_COMPONENT', 'A graph component is malformed.', {
          index: componentIndex,
        });
      }
      const maxLineageDepth = sourceCandidate.maxLineageDepth;
      if (
        typeof maxLineageDepth !== 'number' ||
        !Number.isSafeInteger(maxLineageDepth) ||
        maxLineageDepth < minLineageDepth
      ) {
        throw new KinshipGraphError('INVALID_COMPONENT', 'A graph component is malformed.', {
          index: componentIndex,
        });
      }

      if (componentIds.has(candidateId)) {
        throw new KinshipGraphError('DUPLICATE_COMPONENT_ID', `Duplicate graph component ID: ${candidateId}.`, {
          componentId: candidateId,
        });
      }

      const localNodeIds = new Set<GraphNodeId>();
      const normalizedNodeIds: GraphNodeId[] = [];
      let componentNodeIndex = 0;
      while (componentNodeIndex < (componentNodeCount ?? 0)) {
        if (!Object.hasOwn(nodeIds, componentNodeIndex)) {
          throw new KinshipGraphError(
            'INVALID_COMPONENT',
            `Component ${candidateId} nodeIds must not contain sparse entries.`,
            {
              componentId: candidateId,
              index: componentNodeIndex,
            },
          );
        }
        const nodeId = nodeIds[componentNodeIndex] as unknown;
        if (
          typeof nodeId !== 'string' ||
          !nodeById.has(nodeId) ||
          localNodeIds.has(nodeId) ||
          componentByNodeId.has(nodeId)
        ) {
          throw new KinshipGraphError(
            'INVALID_COMPONENT',
            `Component ${candidateId} has invalid or duplicate node membership.`,
            {
              componentId: candidateId,
              nodeId: typeof nodeId === 'object' || typeof nodeId === 'function' ? typeof nodeId : String(nodeId),
            },
          );
        }
        localNodeIds.add(nodeId);
        normalizedNodeIds.push(nodeId);
        componentNodeIndex += 1;
      }

      const componentRootNodeCount = rootNodeIds.length;
      const normalizedRootNodeIds: GraphNodeId[] = [];
      const localRootNodeIds = new Set<GraphNodeId>();
      let rootNodeIndex = 0;
      while (rootNodeIndex < (componentRootNodeCount ?? 0)) {
        if (!Object.hasOwn(rootNodeIds, rootNodeIndex)) {
          throw new KinshipGraphError(
            'INVALID_COMPONENT',
            `Component ${candidateId} rootNodeIds must not contain sparse entries.`,
            {
              componentId: candidateId,
              index: rootNodeIndex,
            },
          );
        }
        const nodeId = rootNodeIds[rootNodeIndex] as unknown;
        if (typeof nodeId !== 'string' || !localNodeIds.has(nodeId) || localRootNodeIds.has(nodeId)) {
          throw new KinshipGraphError(
            'INVALID_COMPONENT',
            `Component ${candidateId} has an invalid or duplicate root.`,
            {
              componentId: candidateId,
              nodeId: typeof nodeId === 'object' || typeof nodeId === 'function' ? typeof nodeId : String(nodeId),
            },
          );
        }
        localRootNodeIds.add(nodeId);
        normalizedRootNodeIds.push(nodeId);
        rootNodeIndex += 1;
      }

      const normalizedComponent: KinshipGraphComponent = {
        id: candidateId,
        nodeIds: normalizedNodeIds,
        rootNodeIds: normalizedRootNodeIds,
        minLineageDepth,
        maxLineageDepth,
      };
      normalizedNodeIds.forEach((nodeId) => componentByNodeId.set(nodeId, normalizedComponent));
      componentIds.add(normalizedComponent.id);
      components.push(normalizedComponent);
      componentIndex += 1;
    }

    if (componentByNodeId.size !== nodes.length) {
      throw new KinshipGraphError('INVALID_COMPONENT', 'Every graph node must belong to exactly one component.');
    }

    edges.forEach((edge) => {
      const sourceComponent = componentByNodeId.get(edge.sourceNodeId);
      const targetComponent = componentByNodeId.get(edge.targetNodeId);
      if (!sourceComponent || sourceComponent.id !== targetComponent?.id) {
        throw new KinshipGraphError('INVALID_COMPONENT', `Graph edge ${edge.id} crosses component boundaries.`, {
          edgeId: edge.id,
        });
      }
    });

    const incomingChildNodeIds = new Set(parentFamilyByChildNodeId.keys());
    const adjacentNodeIds = new Map(nodes.map((node) => [node.id, [] as GraphNodeId[]] as const));
    edges.forEach((edge) => {
      adjacentNodeIds.get(edge.sourceNodeId)?.push(edge.targetNodeId);
      adjacentNodeIds.get(edge.targetNodeId)?.push(edge.sourceNodeId);
    });
    components.forEach((component) => {
      const expectedRootNodeIds = component.nodeIds.reduce<GraphNodeId[]>((result, nodeId) => {
        const node = nodeById.get(nodeId);
        if (node?.kind === 'individual' && !incomingChildNodeIds.has(nodeId)) {
          result.push(nodeId);
        }
        return result;
      }, []);
      const actualRootNodeIds = new Set(component.rootNodeIds);
      if (
        expectedRootNodeIds.length > 0 &&
        (expectedRootNodeIds.length !== actualRootNodeIds.size ||
          expectedRootNodeIds.some((nodeId) => !actualRootNodeIds.has(nodeId)))
      ) {
        throw new KinshipGraphError(
          'INVALID_COMPONENT',
          `Component ${component.id} rootNodeIds do not match its biological roots.`,
          {
            componentId: component.id,
          },
        );
      }

      const lineageDepths = component.nodeIds.reduce<number[]>((result, nodeId) => {
        const node = nodeById.get(nodeId);
        if (node) result.push(node.lineageDepth);
        return result;
      }, []);
      const minimumLineageDepth = lineageDepths.reduce(
        (minimum, depth) => Math.min(minimum, depth),
        Number.POSITIVE_INFINITY,
      );
      const maximumLineageDepth = lineageDepths.reduce(
        (maximum, depth) => Math.max(maximum, depth),
        Number.NEGATIVE_INFINITY,
      );
      if (component.minLineageDepth !== minimumLineageDepth || component.maxLineageDepth !== maximumLineageDepth) {
        throw new KinshipGraphError(
          'INVALID_COMPONENT',
          `Component ${component.id} lineage depth bounds do not match its nodes.`,
          {
            componentId: component.id,
          },
        );
      }

      const connectedNodeIds = new Set<GraphNodeId>();
      const queue: GraphNodeId[] = [component.nodeIds[0] as GraphNodeId];
      let queueIndex = 0;
      while (queueIndex < queue.length) {
        const nodeId = queue[queueIndex];
        queueIndex += 1;
        if (nodeId === undefined || connectedNodeIds.has(nodeId)) continue;
        connectedNodeIds.add(nodeId);
        adjacentNodeIds.get(nodeId)?.forEach((adjacentNodeId) => {
          if (!connectedNodeIds.has(adjacentNodeId)) queue.push(adjacentNodeId);
        });
      }
      if (connectedNodeIds.size !== component.nodeIds.length) {
        throw new KinshipGraphError(
          'INVALID_COMPONENT',
          `Component ${component.id} contains disconnected graph nodes.`,
          {
            componentId: component.id,
          },
        );
      }
    });

    const parentFamiliesByChildId = new Map<GraphNodeId, GraphNodeId[]>();
    const childFamiliesByPartnerId = new Map<GraphNodeId, GraphNodeId[]>();
    familyById.forEach((family) => {
      family.partners.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
      family.children.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
      family.partners.forEach((partnerId) => {
        const familyIds = childFamiliesByPartnerId.get(partnerId) ?? [];
        familyIds.push(family.node.id);
        childFamiliesByPartnerId.set(partnerId, familyIds);
      });
      family.children.forEach((childId) => {
        const familyIds = parentFamiliesByChildId.get(childId) ?? [];
        familyIds.push(family.node.id);
        parentFamiliesByChildId.set(childId, familyIds);
      });
    });
    parentFamiliesByChildId.forEach((familyIds) =>
      familyIds.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0)),
    );
    childFamiliesByPartnerId.forEach((familyIds) =>
      familyIds.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0)),
    );

    const individualNodes = nodes.filter((node): node is KinshipGraphIndividualNode => node.kind === 'individual');
    const individualIndexByNodeId = new Map(individualNodes.map((node, index) => [node.id, index] as const));
    const adjacency = Array.from({ length: individualNodes.length }, () => [] as number[]);
    const indegree = Array.from({ length: individualNodes.length }, () => 0);
    familyById.forEach((family) => {
      family.partners.forEach((partnerId) => {
        const parentIndex = individualIndexByNodeId.get(partnerId);
        if (parentIndex === undefined) return;
        family.children.forEach((childId) => {
          const childIndex = individualIndexByNodeId.get(childId);
          if (childIndex === undefined) return;
          adjacency[parentIndex]?.push(childIndex);
          indegree[childIndex] = (indegree[childIndex] ?? 0) + 1;
        });
      });
    });
    const queue = indegree.reduce<number[]>((result, degree, index) => {
      if (degree === 0) result.push(index);
      return result;
    }, []);
    let queueIndex = 0;
    let visited = 0;
    while (queueIndex < queue.length) {
      const current = queue[queueIndex];
      queueIndex += 1;
      if (current === undefined) continue;
      visited += 1;
      adjacency[current]?.forEach((next) => {
        indegree[next] = (indegree[next] ?? 0) - 1;
        if (indegree[next] === 0) queue.push(next);
      });
    }
    if (visited !== individualNodes.length) {
      throw new KinshipGraphError('INVALID_GRAPH', 'The graph contains a biological parentage cycle.');
    }
    components.forEach((component) => {
      const hasBiologicalRoot = component.nodeIds.some((nodeId) => {
        const node = nodeById.get(nodeId);
        return node?.kind === 'individual' && !incomingChildNodeIds.has(nodeId);
      });
      if (!hasBiologicalRoot) {
        throw new KinshipGraphError('INVALID_COMPONENT', `Component ${component.id} has no biological root.`, {
          componentId: component.id,
        });
      }
    });

    familyById.forEach((family) => {
      const roles = partnerRolesByFamilyId.get(family.node.id) ?? new Set<'male' | 'female'>();
      const hasMale = roles.has('male');
      const hasFemale = roles.has('female');
      const hasPairIds = family.node.pairIds.length > 0;
      const hasChildren = family.children.length > 0;
      const originMatchesTopology =
        (family.node.origin === 'parentage' && !hasPairIds && hasChildren) ||
        (family.node.origin === 'pair' && hasPairIds && !hasChildren) ||
        (family.node.origin === 'both' && hasPairIds && hasChildren);
      const completeFamily =
        family.partners.length === 2 &&
        hasMale &&
        hasFemale &&
        family.node.missingParentRoles.length === 0 &&
        (family.node.origin !== 'pair' || family.children.length === 0);
      const singleParentFamily =
        family.node.origin === 'parentage' &&
        family.partners.length === 1 &&
        family.children.length === 1 &&
        ((hasMale &&
          !hasFemale &&
          family.node.missingParentRoles.length === 1 &&
          family.node.missingParentRoles[0] === 'mother') ||
          (hasFemale &&
            !hasMale &&
            family.node.missingParentRoles.length === 1 &&
            family.node.missingParentRoles[0] === 'father'));

      if (!originMatchesTopology || (!completeFamily && !singleParentFamily)) {
        throw new KinshipGraphError(
          'INVALID_GRAPH',
          `Family node ${family.node.id} metadata does not match its topology.`,
          {
            nodeId: family.node.id,
          },
        );
      }

      const expectedLineageDepth = family.partners.reduce((maximum, partnerId) => {
        const partner = nodeById.get(partnerId);
        return partner?.kind === 'individual' ? Math.max(maximum, partner.lineageDepth) : maximum;
      }, 0);
      if (family.node.lineageDepth !== expectedLineageDepth) {
        throw new KinshipGraphError(
          'INVALID_GRAPH',
          `Family node ${family.node.id} has an inconsistent lineageDepth.`,
          {
            nodeId: family.node.id,
          },
        );
      }
    });

    individualNodes.forEach((individual) => {
      const parentFamilyId = parentFamilyByChildNodeId.get(individual.id);
      const parentFamily = parentFamilyId === undefined ? undefined : familyById.get(parentFamilyId);
      const expectedLineageDepth = parentFamily ? parentFamily.node.lineageDepth + 1 : 0;
      if (individual.lineageDepth !== expectedLineageDepth) {
        throw new KinshipGraphError(
          'INVALID_GRAPH',
          `Individual node ${individual.id} has an inconsistent lineageDepth.`,
          {
            nodeId: individual.id,
          },
        );
      }
    });

    const immutableFamilyById = new Map<GraphNodeId, KinshipGraphFamilyRelations>();
    familyById.forEach((family, familyId) => {
      immutableFamilyById.set(familyId, {
        node: family.node,
        partners: family.partners.slice(),
        children: family.children.slice(),
      });
    });

    return {
      nodes,
      edges,
      components,
      nodeById,
      individualByIndividualId,
      familyById: immutableFamilyById,
      componentByNodeId,
      parentFamiliesByChildId,
      childFamiliesByPartnerId,
    };
  }

  #project(validated: KinshipGraphValidatedData, input: KinshipGraphRenderInput<TIndividual>): KinshipGraphProjection {
    const focusId = input.focusId;
    if (focusId === undefined) {
      const depth = input.depth;
      if (depth !== undefined) {
        throw new KinshipGraphError('DEPTH_REQUIRES_FOCUS_ID', 'depth can only be used with focusId.');
      }
      const includePartners = input.includePartners;
      if (includePartners !== undefined) {
        throw new KinshipGraphError(
          'FOCUS_OPTIONS_REQUIRE_FOCUS_ID',
          'includePartners and includeSiblings can only be used with focusId.',
        );
      }
      const includeSiblings = input.includeSiblings;
      if (includeSiblings !== undefined) {
        throw new KinshipGraphError(
          'FOCUS_OPTIONS_REQUIRE_FOCUS_ID',
          'includePartners and includeSiblings can only be used with focusId.',
        );
      }

      return {
        selectedNodeIds: new Set(validated.nodes.map((node) => node.id)),
        relations: new Map(
          validated.nodes
            .filter((node): node is KinshipGraphIndividualNode => node.kind === 'individual')
            .map((node) => [node.id, 'relative'] as const),
        ),
        generationOffsets: new Map(),
        focusNodeId: null,
        normalizeToFocusGeneration: false,
      };
    }

    if (typeof focusId !== 'string' || focusId.length === 0 || focusId.trim() !== focusId) {
      throw new KinshipGraphError('FOCUS_NOT_FOUND', 'focusId must identify an individual in the graph.', {
        individualId: typeof focusId === 'object' || typeof focusId === 'function' ? typeof focusId : String(focusId),
      });
    }

    const focusNode = validated.individualByIndividualId.get(focusId);
    if (!focusNode) {
      throw new KinshipGraphError('FOCUS_NOT_FOUND', `No individual matches focusId ${focusId}.`, {
        individualId: focusId,
      });
    }

    const sourceComponent = validated.componentByNodeId.get(focusNode.id);
    if (!sourceComponent) {
      throw new KinshipGraphError('INVALID_COMPONENT', 'The focused individual has no source component.', {
        individualId: focusId,
      });
    }

    const includePartnersOption = input.includePartners;
    const includeSiblingsOption = input.includeSiblings;
    [
      ['includePartners', includePartnersOption],
      ['includeSiblings', includeSiblingsOption],
    ].forEach(([name, value]) => {
      if (value !== undefined && typeof value !== 'boolean') {
        throw new KinshipGraphError('INVALID_OPTIONS', `${String(name)} must be a boolean when supplied.`, {
          option: String(name),
        });
      }
    });
    const includePartners = includePartnersOption ?? true;
    const includeSiblings = includeSiblingsOption ?? true;

    const depth = input.depth;
    if (depth === undefined && (includePartnersOption !== undefined || includeSiblingsOption !== undefined)) {
      throw new KinshipGraphError(
        'INVALID_OPTIONS',
        'includePartners and includeSiblings can only be used with a depth-limited focus view.',
      );
    }
    if (depth === undefined) {
      return {
        selectedNodeIds: new Set(sourceComponent.nodeIds),
        relations: new Map(
          sourceComponent.nodeIds.reduce<Array<readonly [GraphNodeId, KinshipGraphRelation]>>((entries, nodeId) => {
            const node = validated.nodeById.get(nodeId);
            if (node?.kind === 'individual') {
              entries.push([nodeId, nodeId === focusNode.id ? 'focus' : 'relative']);
            }
            return entries;
          }, []),
        ),
        generationOffsets: new Map([[focusNode.id, 0]]),
        focusNodeId: focusNode.id,
        normalizeToFocusGeneration: false,
      };
    }

    if (!Number.isSafeInteger(depth) || depth < 0) {
      throw new KinshipGraphError('INVALID_DEPTH', 'depth must be a non-negative safe integer.', {
        depth: typeof depth === 'object' || typeof depth === 'function' ? typeof depth : String(depth),
      });
    }

    const selectedNodeIds = new Set<GraphNodeId>([focusNode.id]);
    const relations = new Map<GraphNodeId, KinshipGraphRelation>([[focusNode.id, 'focus']]);
    const generationOffsets = new Map<GraphNodeId, number>([[focusNode.id, 0]]);
    const ancestorDistance = new Map<GraphNodeId, number>([[focusNode.id, 0]]);
    const descendantDistance = new Map<GraphNodeId, number>([[focusNode.id, 0]]);
    const ancestorQueue: GraphNodeId[] = [focusNode.id];
    const descendantQueue: GraphNodeId[] = [focusNode.id];
    let ancestorQueueIndex = 0;
    let descendantQueueIndex = 0;

    while (ancestorQueueIndex < ancestorQueue.length) {
      const currentId = ancestorQueue[ancestorQueueIndex];
      ancestorQueueIndex += 1;
      if (currentId === undefined) continue;
      const currentDistance = ancestorDistance.get(currentId) ?? 0;
      if (currentDistance >= depth) continue;
      (validated.parentFamiliesByChildId.get(currentId) ?? []).forEach((familyId) => {
        const family = validated.familyById.get(familyId);
        if (!family) return;
        selectedNodeIds.add(familyId);
        family.partners.forEach((parentId) => {
          const nextDistance = currentDistance + 1;
          const existing = ancestorDistance.get(parentId);
          if (existing === undefined || nextDistance < existing) {
            ancestorDistance.set(parentId, nextDistance);
            ancestorQueue.push(parentId);
            if (parentId !== focusNode.id) {
              relations.set(parentId, 'ancestor');
              generationOffsets.set(parentId, -nextDistance);
            }
          }
          selectedNodeIds.add(parentId);
        });
      });
    }

    while (descendantQueueIndex < descendantQueue.length) {
      const currentId = descendantQueue[descendantQueueIndex];
      descendantQueueIndex += 1;
      if (currentId === undefined) continue;
      const currentDistance = descendantDistance.get(currentId) ?? 0;
      if (currentDistance >= depth) continue;
      (validated.childFamiliesByPartnerId.get(currentId) ?? []).forEach((familyId) => {
        const family = validated.familyById.get(familyId);
        if (!family || family.children.length === 0) return;
        selectedNodeIds.add(familyId);
        family.children.forEach((childId) => {
          const nextDistance = currentDistance + 1;
          const existing = descendantDistance.get(childId);
          if (existing === undefined || nextDistance < existing) {
            descendantDistance.set(childId, nextDistance);
            descendantQueue.push(childId);
            if (childId !== focusNode.id && relations.get(childId) !== 'ancestor') {
              relations.set(childId, 'descendant');
              generationOffsets.set(childId, nextDistance);
            }
          }
          selectedNodeIds.add(childId);
        });
      });
    }

    const siblingConnectorParentIds = new Set<GraphNodeId>();
    if (includeSiblings) {
      const focusParentFamilyIds = new Set(validated.parentFamiliesByChildId.get(focusNode.id) ?? []);
      const parentIds = Array.from(focusParentFamilyIds).reduce<GraphNodeId[]>((result, familyId) => {
        const family = validated.familyById.get(familyId);
        family?.partners.forEach((parentId) => {
          if (!result.includes(parentId)) result.push(parentId);
        });
        return result;
      }, []);
      const hasSibling = parentIds.some((parentId) =>
        (validated.childFamiliesByPartnerId.get(parentId) ?? []).some(
          (familyId) =>
            validated.familyById.get(familyId)?.children.some((childId) => childId !== focusNode.id) ?? false,
        ),
      );
      if (hasSibling) {
        parentIds
          .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
          .forEach((parentId) => {
            (validated.childFamiliesByPartnerId.get(parentId) ?? []).forEach((familyId) => {
              const family = validated.familyById.get(familyId);
              if (!family || family.children.length === 0) return;
              selectedNodeIds.add(familyId);
              if (!focusParentFamilyIds.has(familyId) && !relations.has(parentId)) {
                selectedNodeIds.add(parentId);
                relations.set(parentId, 'ancestor');
                generationOffsets.set(parentId, -1);
                siblingConnectorParentIds.add(parentId);
              }
              family.children.forEach((siblingId) => {
                selectedNodeIds.add(siblingId);
                if (!relations.has(siblingId)) {
                  relations.set(siblingId, 'sibling');
                  generationOffsets.set(siblingId, 0);
                }
              });
            });
          });
      }
    }

    if (includePartners) {
      const contextualIndividuals = Array.from(relations.keys())
        .filter((nodeId) => !siblingConnectorParentIds.has(nodeId))
        .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
      contextualIndividuals.forEach((individualNodeId) => {
        (validated.childFamiliesByPartnerId.get(individualNodeId) ?? []).forEach((familyId) => {
          const family = validated.familyById.get(familyId);
          if (!family || !family.partners.some((partnerId) => partnerId !== individualNodeId)) return;
          selectedNodeIds.add(familyId);
          family.partners.forEach((partnerId) => {
            selectedNodeIds.add(partnerId);
            if (!relations.has(partnerId)) {
              relations.set(partnerId, 'partner');
              generationOffsets.set(partnerId, generationOffsets.get(individualNodeId) ?? 0);
            }
          });
        });
      });
    }

    return {
      selectedNodeIds,
      relations,
      generationOffsets,
      focusNodeId: focusNode.id,
      normalizeToFocusGeneration: true,
    };
  }

  #layoutComponent(
    validated: KinshipGraphValidatedData,
    projection: KinshipGraphProjection,
    component: KinshipGraphComponent,
    selectedEdges: readonly KinshipGraphEdge[],
  ): KinshipGraphComponentDraft {
    type Occurrence = {
      readonly occurrenceId: string;
      readonly nodeId: GraphNodeId;
      readonly canonical: boolean;
      readonly rank: number;
    };
    type PartnerNeighbor = {
      readonly occurrenceId: string;
      readonly familyId: GraphNodeId;
    };
    type Unit = {
      readonly id: string;
      readonly rank: number;
      readonly occurrenceIds: readonly string[];
      readonly familyIds: readonly GraphNodeId[];
      readonly width: number;
    };

    const selectedIndividualIds = component.nodeIds
      .filter((nodeId) => projection.selectedNodeIds.has(nodeId))
      .filter((nodeId) => validated.nodeById.get(nodeId)?.kind === 'individual')
      .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
    const selectedIndividualIdSet = new Set(selectedIndividualIds);
    const selectedFamilyRelations = component.nodeIds
      .filter((nodeId) => projection.selectedNodeIds.has(nodeId))
      .reduce<KinshipGraphFamilyRelations[]>((result, nodeId) => {
        const family = validated.familyById.get(nodeId);
        if (family) result.push(family);
        return result;
      }, [])
      .sort((left, right) => (left.node.id < right.node.id ? -1 : left.node.id > right.node.id ? 1 : 0));
    const componentEdges = selectedEdges
      .slice()
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
    const partnerEdgeByRelationship = new Map(
      componentEdges.reduce<Array<readonly [string, KinshipGraphEdge]>>((result, edge) => {
        if (edge.kind === 'partner') {
          result.push([JSON.stringify([edge.sourceNodeId, edge.targetNodeId]), edge]);
        }
        return result;
      }, []),
    );
    const visiblePartnersByFamilyId = new Map(
      selectedFamilyRelations.map((family) => [
        family.node.id,
        family.partners
          .filter((partnerId) => selectedIndividualIdSet.has(partnerId))
          .sort((left, right) => {
            const leftEdge = partnerEdgeByRelationship.get(JSON.stringify([left, family.node.id]));
            const rightEdge = partnerEdgeByRelationship.get(JSON.stringify([right, family.node.id]));
            const leftRole = leftEdge?.kind === 'partner' ? leftEdge.role : 'female';
            const rightRole = rightEdge?.kind === 'partner' ? rightEdge.role : 'female';
            return (
              (leftRole === rightRole ? 0 : leftRole === 'male' ? -1 : 1) || (left < right ? -1 : left > right ? 1 : 0)
            );
          }),
      ]),
    );
    const projectedRankByNodeId = new Map(
      selectedIndividualIds.map((nodeId) => {
        const node = validated.nodeById.get(nodeId);
        return [
          nodeId,
          projection.normalizeToFocusGeneration
            ? (projection.generationOffsets.get(nodeId) ?? 0)
            : node?.kind === 'individual'
              ? node.lineageDepth
              : 0,
        ] as const;
      }),
    );
    const activeRankByFamilyId = new Map(
      selectedFamilyRelations.map((family) => {
        const visiblePartnerIds = visiblePartnersByFamilyId.get(family.node.id) ?? [];
        if (projection.normalizeToFocusGeneration) {
          const visibleChildId = family.children.find((childId) => selectedIndividualIdSet.has(childId));
          return [
            family.node.id,
            visibleChildId === undefined
              ? (projectedRankByNodeId.get(visiblePartnerIds[0] ?? '') ?? 0)
              : (projectedRankByNodeId.get(visibleChildId) ?? 1) - 1,
          ] as const;
        }
        return [
          family.node.id,
          family.children.length > 0
            ? family.node.lineageDepth
            : visiblePartnerIds.reduce(
                (rank, partnerId, _index, partnerIds) => {
                  const partner = validated.nodeById.get(partnerId);
                  if (partner?.kind !== 'individual') return rank;
                  const includesBiologicalRoot = partnerIds.some(
                    (candidateId) => !validated.parentFamiliesByChildId.has(candidateId),
                  );
                  return includesBiologicalRoot
                    ? Math.max(rank, partner.lineageDepth)
                    : Math.min(rank, partner.lineageDepth);
                },
                visiblePartnerIds.some((partnerId) => !validated.parentFamiliesByChildId.has(partnerId))
                  ? 0
                  : family.node.lineageDepth,
              ),
        ] as const;
      }),
    );
    const visiblePartnerFamiliesByNodeId = new Map(
      selectedIndividualIds.map((nodeId) => [
        nodeId,
        selectedFamilyRelations
          .filter((family) => visiblePartnersByFamilyId.get(family.node.id)?.includes(nodeId))
          .sort(
            (left, right) =>
              Number(right.children.length > 0) - Number(left.children.length > 0) ||
              (activeRankByFamilyId.get(right.node.id) ?? 0) - (activeRankByFamilyId.get(left.node.id) ?? 0) ||
              (left.node.id < right.node.id ? -1 : left.node.id > right.node.id ? 1 : 0),
          ),
      ]),
    );
    const visibleChildNodeIds = new Set(
      componentEdges.reduce<GraphNodeId[]>((result, edge) => {
        if (edge.kind === 'child') result.push(edge.targetNodeId);
        return result;
      }, []),
    );
    const canonicalRankByNodeId = new Map<GraphNodeId, number>(
      selectedIndividualIds.map((nodeId) => {
        const node = validated.nodeById.get(nodeId);
        const preferredFamily = visiblePartnerFamiliesByNodeId.get(nodeId)?.[0];
        return [
          nodeId,
          node?.kind !== 'individual'
            ? 0
            : projection.normalizeToFocusGeneration
              ? (projectedRankByNodeId.get(nodeId) ?? 0)
              : visibleChildNodeIds.has(nodeId) || preferredFamily === undefined
                ? node.lineageDepth
                : (activeRankByFamilyId.get(preferredFamily.node.id) ?? node.lineageDepth),
        ] as const;
      }),
    );
    const primaryOccurrenceIdByNodeId = new Map(
      selectedIndividualIds.map((nodeId) => [nodeId, `occurrence:${JSON.stringify(['individual', nodeId])}`] as const),
    );
    const occurrenceById = new Map<string, Occurrence>(
      selectedIndividualIds.map((nodeId) => {
        const occurrenceId = primaryOccurrenceIdByNodeId.get(nodeId) as string;
        return [
          occurrenceId,
          {
            occurrenceId,
            nodeId,
            canonical: true,
            rank: canonicalRankByNodeId.get(nodeId) ?? 0,
          },
        ];
      }),
    );
    const primaryDegreeByNodeId = new Map<GraphNodeId, number>(selectedIndividualIds.map((nodeId) => [nodeId, 0]));
    const individualIndexByNodeId = new Map(selectedIndividualIds.map((nodeId, index) => [nodeId, index] as const));
    const primaryPaths = new KinshipGraphDisjointSet(selectedIndividualIds.length);
    const partnerNeighborsByOccurrenceId = new Map<string, PartnerNeighbor[]>(
      Array.from(occurrenceById.keys()).map((occurrenceId) => [occurrenceId, []]),
    );
    const partnerOccurrenceIdsByFamilyId = new Map<GraphNodeId, readonly string[]>();
    const singleFamilyIdByOccurrenceId = new Map<string, GraphNodeId>();

    selectedFamilyRelations
      .slice()
      .sort((left, right) => {
        const visiblePartnerDifference =
          (visiblePartnersByFamilyId.get(right.node.id)?.length ?? 0) -
          (visiblePartnersByFamilyId.get(left.node.id)?.length ?? 0);
        const biologicalFamilyDifference = Number(right.children.length > 0) - Number(left.children.length > 0);
        return (
          visiblePartnerDifference ||
          biologicalFamilyDifference ||
          (left.node.id < right.node.id ? -1 : left.node.id > right.node.id ? 1 : 0)
        );
      })
      .forEach((family) => {
        const partnerIds = visiblePartnersByFamilyId.get(family.node.id) ?? [];
        if (partnerIds.length === 0) {
          partnerOccurrenceIdsByFamilyId.set(family.node.id, []);
          return;
        }

        if (partnerIds.length === 1) {
          const nodeId = partnerIds[0] as GraphNodeId;
          const activeRank = activeRankByFamilyId.get(family.node.id) ?? family.node.lineageDepth;
          const canUsePrimary =
            canonicalRankByNodeId.get(nodeId) === activeRank && (primaryDegreeByNodeId.get(nodeId) ?? 0) === 0;
          const occurrenceId = canUsePrimary
            ? (primaryOccurrenceIdByNodeId.get(nodeId) as string)
            : `occurrence:${JSON.stringify(['individual', nodeId, 'partner', family.node.id])}`;
          if (!canUsePrimary) {
            occurrenceById.set(occurrenceId, {
              occurrenceId,
              nodeId,
              canonical: false,
              rank: activeRank,
            });
            partnerNeighborsByOccurrenceId.set(occurrenceId, []);
          } else {
            primaryDegreeByNodeId.set(nodeId, 1);
          }
          partnerOccurrenceIdsByFamilyId.set(family.node.id, [occurrenceId]);
          singleFamilyIdByOccurrenceId.set(occurrenceId, family.node.id);
          return;
        }

        const leftNodeId = partnerIds[0] as GraphNodeId;
        const rightNodeId = partnerIds[1] as GraphNodeId;
        const activeRank = activeRankByFamilyId.get(family.node.id) ?? family.node.lineageDepth;
        const leftIndex = individualIndexByNodeId.get(leftNodeId);
        const rightIndex = individualIndexByNodeId.get(rightNodeId);
        let useLeftPrimary =
          canonicalRankByNodeId.get(leftNodeId) === activeRank && (primaryDegreeByNodeId.get(leftNodeId) ?? 0) < 2;
        let useRightPrimary =
          canonicalRankByNodeId.get(rightNodeId) === activeRank && (primaryDegreeByNodeId.get(rightNodeId) ?? 0) < 2;
        if (
          useLeftPrimary &&
          useRightPrimary &&
          leftIndex !== undefined &&
          rightIndex !== undefined &&
          primaryPaths.find(leftIndex) === primaryPaths.find(rightIndex)
        ) {
          useRightPrimary = false;
        }
        const leftOccurrenceId = useLeftPrimary
          ? (primaryOccurrenceIdByNodeId.get(leftNodeId) as string)
          : `occurrence:${JSON.stringify(['individual', leftNodeId, 'partner', family.node.id])}`;
        const rightOccurrenceId = useRightPrimary
          ? (primaryOccurrenceIdByNodeId.get(rightNodeId) as string)
          : `occurrence:${JSON.stringify(['individual', rightNodeId, 'partner', family.node.id])}`;
        [
          { occurrenceId: leftOccurrenceId, nodeId: leftNodeId, canonical: useLeftPrimary },
          { occurrenceId: rightOccurrenceId, nodeId: rightNodeId, canonical: useRightPrimary },
        ].forEach((occurrence) => {
          if (occurrence.canonical) {
            primaryDegreeByNodeId.set(occurrence.nodeId, (primaryDegreeByNodeId.get(occurrence.nodeId) ?? 0) + 1);
            return;
          }
          occurrenceById.set(occurrence.occurrenceId, {
            ...occurrence,
            rank: activeRank,
          });
          partnerNeighborsByOccurrenceId.set(occurrence.occurrenceId, []);
        });
        if (useLeftPrimary && useRightPrimary && leftIndex !== undefined && rightIndex !== undefined) {
          primaryPaths.union(leftIndex, rightIndex);
        }
        partnerNeighborsByOccurrenceId.get(leftOccurrenceId)?.push({
          occurrenceId: rightOccurrenceId,
          familyId: family.node.id,
        });
        partnerNeighborsByOccurrenceId.get(rightOccurrenceId)?.push({
          occurrenceId: leftOccurrenceId,
          familyId: family.node.id,
        });
        partnerOccurrenceIdsByFamilyId.set(family.node.id, [leftOccurrenceId, rightOccurrenceId]);
      });

    const childOccurrenceIdByFamilyId = new Map<GraphNodeId, Map<GraphNodeId, string>>();
    selectedFamilyRelations.forEach((family) => {
      const childOccurrenceIdByNodeId = new Map<GraphNodeId, string>();
      const childRank = (activeRankByFamilyId.get(family.node.id) ?? family.node.lineageDepth) + 1;
      family.children
        .filter((childId) => selectedIndividualIdSet.has(childId))
        .forEach((childId) => {
          const existingOccurrence = Array.from(occurrenceById.values())
            .filter((occurrence) => occurrence.nodeId === childId && occurrence.rank === childRank)
            .sort(
              (left, right) =>
                Number(right.canonical) - Number(left.canonical) ||
                (left.occurrenceId < right.occurrenceId ? -1 : left.occurrenceId > right.occurrenceId ? 1 : 0),
            )[0];
          const occurrenceId =
            existingOccurrence?.occurrenceId ??
            `occurrence:${JSON.stringify(['individual', childId, 'child', family.node.id])}`;
          if (!existingOccurrence) {
            occurrenceById.set(occurrenceId, {
              occurrenceId,
              nodeId: childId,
              canonical: false,
              rank: childRank,
            });
            partnerNeighborsByOccurrenceId.set(occurrenceId, []);
          }
          childOccurrenceIdByNodeId.set(childId, occurrenceId);
        });
      childOccurrenceIdByFamilyId.set(family.node.id, childOccurrenceIdByNodeId);
    });

    const units: Unit[] = [];
    const unitIdByOccurrenceId = new Map<string, string>();
    const unitIdByFamilyId = new Map<GraphNodeId, string>();
    const localXByOccurrenceId = new Map<string, number>();
    const localXByFamilyId = new Map<GraphNodeId, number>();
    const visitedOccurrenceIds = new Set<string>();
    Array.from(occurrenceById.keys())
      .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
      .forEach((candidateOccurrenceId) => {
        if (visitedOccurrenceIds.has(candidateOccurrenceId)) return;
        const neighbors = partnerNeighborsByOccurrenceId.get(candidateOccurrenceId) ?? [];
        let occurrenceIds: string[];
        let familyIds: GraphNodeId[];
        if (neighbors.length === 0) {
          occurrenceIds = [candidateOccurrenceId];
          const singleFamilyId = singleFamilyIdByOccurrenceId.get(candidateOccurrenceId);
          familyIds = singleFamilyId === undefined ? [] : [singleFamilyId];
        } else {
          const componentOccurrenceIds: string[] = [];
          const queue = [candidateOccurrenceId];
          let queueIndex = 0;
          while (queueIndex < queue.length) {
            const occurrenceId = queue[queueIndex];
            queueIndex += 1;
            if (occurrenceId === undefined || componentOccurrenceIds.includes(occurrenceId)) continue;
            componentOccurrenceIds.push(occurrenceId);
            (partnerNeighborsByOccurrenceId.get(occurrenceId) ?? []).forEach((neighbor) => {
              if (!componentOccurrenceIds.includes(neighbor.occurrenceId)) queue.push(neighbor.occurrenceId);
            });
          }
          const endpoint = componentOccurrenceIds
            .filter((occurrenceId) => (partnerNeighborsByOccurrenceId.get(occurrenceId)?.length ?? 0) === 1)
            .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))[0];
          if (endpoint === undefined) {
            throw new KinshipGraphError('INVALID_GRAPH', 'Partner occurrences must form an acyclic path.', {
              componentId: component.id,
              reason: 'PARTNER_OCCURRENCE_CYCLE',
            });
          }
          occurrenceIds = [endpoint];
          familyIds = [];
          while (occurrenceIds.length < componentOccurrenceIds.length) {
            const current = occurrenceIds[occurrenceIds.length - 1] as string;
            const previous = occurrenceIds[occurrenceIds.length - 2];
            const next = (partnerNeighborsByOccurrenceId.get(current) ?? []).find(
              (neighbor) => neighbor.occurrenceId !== previous,
            );
            if (!next) break;
            familyIds.push(next.familyId);
            occurrenceIds.push(next.occurrenceId);
          }
        }
        occurrenceIds.forEach((occurrenceId) => visitedOccurrenceIds.add(occurrenceId));
        const firstOccurrence = occurrenceById.get(occurrenceIds[0] as string);
        const rank = firstOccurrence?.rank ?? 0;
        if (occurrenceIds.some((occurrenceId) => occurrenceById.get(occurrenceId)?.rank !== rank)) {
          throw new KinshipGraphError('INVALID_GRAPH', 'Partner occurrences span incompatible visual generations.', {
            componentId: component.id,
            reason: 'PARTNER_RANK_CONFLICT',
          });
        }
        const hasSingleFamily = familyIds.length === 1 && occurrenceIds.length === 1;
        const width =
          occurrenceIds.length * this.#settings.nodeWidth +
          Math.max(0, occurrenceIds.length - 1) * this.#settings.horizontalGap;
        const unitId = `unit:${JSON.stringify(occurrenceIds.slice().sort())}`;
        units.push({ id: unitId, rank, occurrenceIds, familyIds, width });
        const firstCenterX = -width / 2 + this.#settings.nodeWidth / 2;
        occurrenceIds.forEach((occurrenceId, index) => {
          unitIdByOccurrenceId.set(occurrenceId, unitId);
          localXByOccurrenceId.set(
            occurrenceId,
            firstCenterX + index * (this.#settings.nodeWidth + this.#settings.horizontalGap),
          );
        });
        if (hasSingleFamily) {
          const familyId = familyIds[0] as GraphNodeId;
          unitIdByFamilyId.set(familyId, unitId);
          localXByFamilyId.set(familyId, localXByOccurrenceId.get(occurrenceIds[0] as string) ?? 0);
        } else {
          familyIds.forEach((familyId, index) => {
            const leftX = localXByOccurrenceId.get(occurrenceIds[index] as string) ?? 0;
            const rightX = localXByOccurrenceId.get(occurrenceIds[index + 1] as string) ?? leftX;
            unitIdByFamilyId.set(familyId, unitId);
            localXByFamilyId.set(familyId, (leftX + rightX) / 2);
          });
        }
      });
    selectedFamilyRelations
      .filter((family) => (partnerOccurrenceIdsByFamilyId.get(family.node.id)?.length ?? 0) === 0)
      .forEach((family) => {
        const unitId = `unit:${JSON.stringify(['family', family.node.id])}`;
        units.push({
          id: unitId,
          rank: activeRankByFamilyId.get(family.node.id) ?? family.node.lineageDepth,
          occurrenceIds: [],
          familyIds: [family.node.id],
          width: 8,
        });
        unitIdByFamilyId.set(family.node.id, unitId);
        localXByFamilyId.set(family.node.id, 0);
      });

    const unitById = new Map(units.map((unit) => [unit.id, unit] as const));
    const neighborUnitIds = new Map(units.map((unit) => [unit.id, new Set<string>()] as const));
    selectedFamilyRelations.forEach((family) => {
      const parentUnitId = unitIdByFamilyId.get(family.node.id);
      if (parentUnitId === undefined) return;
      family.children.forEach((childId) => {
        const childOccurrenceId = childOccurrenceIdByFamilyId.get(family.node.id)?.get(childId);
        const childUnitId = childOccurrenceId === undefined ? undefined : unitIdByOccurrenceId.get(childOccurrenceId);
        if (childUnitId === undefined || childUnitId === parentUnitId) return;
        neighborUnitIds.get(parentUnitId)?.add(childUnitId);
        neighborUnitIds.get(childUnitId)?.add(parentUnitId);
      });
    });
    const rows = units.reduce<Map<number, string[]>>((result, unit) => {
      const row = result.get(unit.rank) ?? [];
      row.push(unit.id);
      result.set(unit.rank, row);
      return result;
    }, new Map());
    rows.forEach((row) => row.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0)));
    const ranks = Array.from(rows.keys()).sort((left, right) => left - right);
    let orderingSweep = 0;
    while (orderingSweep < 4) {
      let orderByUnitId = new Map<string, number>();
      ranks.forEach((rank) => rows.get(rank)?.forEach((unitId, index) => orderByUnitId.set(unitId, index)));
      ranks.forEach((rank) => {
        const row = rows.get(rank);
        if (!row) return;
        const scoreByUnitId = new Map(
          row.map((unitId) => {
            const neighbors = Array.from(neighborUnitIds.get(unitId) ?? []).filter(
              (neighborId) => (unitById.get(neighborId)?.rank ?? rank) < rank,
            );
            return [
              unitId,
              neighbors.length === 0
                ? (orderByUnitId.get(unitId) ?? 0)
                : neighbors.reduce((sum, neighborId) => sum + (orderByUnitId.get(neighborId) ?? 0), 0) /
                  neighbors.length,
            ] as const;
          }),
        );
        row.sort(
          (left, right) =>
            (scoreByUnitId.get(left) ?? 0) - (scoreByUnitId.get(right) ?? 0) ||
            (orderByUnitId.get(left) ?? 0) - (orderByUnitId.get(right) ?? 0) ||
            (left < right ? -1 : left > right ? 1 : 0),
        );
      });
      orderByUnitId = new Map<string, number>();
      ranks.forEach((rank) => rows.get(rank)?.forEach((unitId, index) => orderByUnitId.set(unitId, index)));
      ranks
        .slice()
        .reverse()
        .forEach((rank) => {
          const row = rows.get(rank);
          if (!row) return;
          const scoreByUnitId = new Map(
            row.map((unitId) => {
              const neighbors = Array.from(neighborUnitIds.get(unitId) ?? []).filter(
                (neighborId) => (unitById.get(neighborId)?.rank ?? rank) > rank,
              );
              return [
                unitId,
                neighbors.length === 0
                  ? (orderByUnitId.get(unitId) ?? 0)
                  : neighbors.reduce((sum, neighborId) => sum + (orderByUnitId.get(neighborId) ?? 0), 0) /
                    neighbors.length,
              ] as const;
            }),
          );
          row.sort(
            (left, right) =>
              (scoreByUnitId.get(left) ?? 0) - (scoreByUnitId.get(right) ?? 0) ||
              (orderByUnitId.get(left) ?? 0) - (orderByUnitId.get(right) ?? 0) ||
              (left < right ? -1 : left > right ? 1 : 0),
          );
        });
      orderingSweep += 1;
    }

    const unitCenterXById = new Map<string, number>();
    const interUnitGap = this.#settings.horizontalGap * 2;
    rows.forEach((row) => {
      const rowWidth =
        row.reduce((sum, unitId) => sum + (unitById.get(unitId)?.width ?? 0), 0) +
        Math.max(0, row.length - 1) * interUnitGap;
      let cursor = -rowWidth / 2;
      row.forEach((unitId) => {
        const width = unitById.get(unitId)?.width ?? 0;
        unitCenterXById.set(unitId, cursor + width / 2);
        cursor += width + interUnitGap;
      });
    });
    let alignmentSweep = 0;
    while (alignmentSweep < 4) {
      selectedFamilyRelations.forEach((family) => {
        const parentUnitId = unitIdByFamilyId.get(family.node.id);
        if (parentUnitId === undefined) return;
        const childCenters = family.children.reduce<number[]>((result, childId) => {
          const occurrenceId = childOccurrenceIdByFamilyId.get(family.node.id)?.get(childId);
          const unitId = occurrenceId === undefined ? undefined : unitIdByOccurrenceId.get(occurrenceId);
          if (occurrenceId !== undefined && unitId !== undefined) {
            result.push((unitCenterXById.get(unitId) ?? 0) + (localXByOccurrenceId.get(occurrenceId) ?? 0));
          }
          return result;
        }, []);
        if (childCenters.length === 0) return;
        const childCenter = childCenters.reduce((sum, x) => sum + x, 0) / childCenters.length;
        unitCenterXById.set(parentUnitId, childCenter - (localXByFamilyId.get(family.node.id) ?? 0));
      });
      rows.forEach((row) => {
        row.forEach((unitId, index) => {
          const previousId = row[index - 1];
          if (previousId === undefined) return;
          const minimumCenter =
            (unitCenterXById.get(previousId) ?? 0) +
            (unitById.get(previousId)?.width ?? 0) / 2 +
            interUnitGap +
            (unitById.get(unitId)?.width ?? 0) / 2;
          if ((unitCenterXById.get(unitId) ?? 0) < minimumCenter) {
            unitCenterXById.set(unitId, minimumCenter);
          }
        });
        row
          .slice(0, -1)
          .reverse()
          .forEach((unitId, reverseIndex) => {
            const index = row.length - reverseIndex - 2;
            const nextId = row[index + 1];
            if (nextId === undefined) return;
            const maximumCenter =
              (unitCenterXById.get(nextId) ?? 0) -
              (unitById.get(nextId)?.width ?? 0) / 2 -
              interUnitGap -
              (unitById.get(unitId)?.width ?? 0) / 2;
            if ((unitCenterXById.get(unitId) ?? 0) > maximumCenter) {
              unitCenterXById.set(unitId, maximumCenter);
            }
          });
      });
      alignmentSweep += 1;
    }

    const absoluteXByOccurrenceId = new Map(
      Array.from(occurrenceById.keys()).map((occurrenceId) => [
        occurrenceId,
        (unitCenterXById.get(unitIdByOccurrenceId.get(occurrenceId) ?? '') ?? 0) +
          (localXByOccurrenceId.get(occurrenceId) ?? 0),
      ]),
    );
    const absoluteXByFamilyId = new Map(
      selectedFamilyRelations.map((family) => [
        family.node.id,
        (unitCenterXById.get(unitIdByFamilyId.get(family.node.id) ?? '') ?? 0) +
          (localXByFamilyId.get(family.node.id) ?? 0),
      ]),
    );
    const childIntervalsByRank = new Map<
      number,
      Array<{ readonly familyId: GraphNodeId; readonly minimumX: number; readonly maximumX: number }>
    >();
    selectedFamilyRelations.forEach((family) => {
      const familyX = absoluteXByFamilyId.get(family.node.id);
      if (familyX === undefined) return;
      const childXs = family.children.reduce<number[]>((result, childId) => {
        const occurrenceId = childOccurrenceIdByFamilyId.get(family.node.id)?.get(childId);
        const x = occurrenceId === undefined ? undefined : absoluteXByOccurrenceId.get(occurrenceId);
        if (x !== undefined) result.push(x);
        return result;
      }, []);
      if (childXs.length === 0) return;
      const childRank = family.children.reduce<number | undefined>((result, childId) => {
        const occurrenceId = childOccurrenceIdByFamilyId.get(family.node.id)?.get(childId);
        return result ?? (occurrenceId === undefined ? undefined : occurrenceById.get(occurrenceId)?.rank);
      }, undefined);
      if (childRank === undefined) return;
      const intervalBounds = childXs.reduce(
        (bounds, x) => ({ minimum: Math.min(bounds.minimum, x), maximum: Math.max(bounds.maximum, x) }),
        { minimum: familyX, maximum: familyX },
      );
      const intervals = childIntervalsByRank.get(childRank) ?? [];
      intervals.push({
        familyId: family.node.id,
        minimumX: intervalBounds.minimum,
        maximumX: intervalBounds.maximum,
      });
      childIntervalsByRank.set(childRank, intervals);
    });
    const childLaneByFamilyId = new Map<GraphNodeId, number>();
    const childLaneCountByRank = new Map<number, number>();
    childIntervalsByRank.forEach((intervals, rank) => {
      const maximumXByLane: number[] = [];
      intervals
        .sort(
          (left, right) =>
            left.minimumX - right.minimumX ||
            left.maximumX - right.maximumX ||
            (left.familyId < right.familyId ? -1 : left.familyId > right.familyId ? 1 : 0),
        )
        .forEach((interval) => {
          const reusableLane = maximumXByLane.findIndex((maximumX) => maximumX + 8 < interval.minimumX);
          const lane = reusableLane === -1 ? maximumXByLane.length : reusableLane;
          maximumXByLane[lane] = interval.maximumX;
          childLaneByFamilyId.set(interval.familyId, lane);
        });
      childLaneCountByRank.set(rank, maximumXByLane.length);
    });
    const rowCenterYByRank = new Map<number, number>();
    let rowCenterY = this.#settings.padding + this.#settings.nodeHeight / 2;
    ranks.forEach((rank, index) => {
      const previousRank = ranks[index - 1];
      if (previousRank !== undefined) {
        let step = previousRank + 1;
        while (step <= rank) {
          const laneCount = step === rank ? (childLaneCountByRank.get(rank) ?? 0) : 0;
          rowCenterY +=
            this.#settings.nodeHeight + Math.max(this.#settings.generationGap, 20 + Math.max(0, laneCount - 1) * 10);
          step += 1;
        }
      }
      rowCenterYByRank.set(rank, rowCenterY);
    });
    const childBusYByFamilyId = new Map<GraphNodeId, number>();
    selectedFamilyRelations.forEach((family) => {
      const targetRank = family.children.reduce<number | undefined>((result, childId) => {
        const occurrenceId = childOccurrenceIdByFamilyId.get(family.node.id)?.get(childId);
        return result ?? (occurrenceId === undefined ? undefined : occurrenceById.get(occurrenceId)?.rank);
      }, undefined);
      if (targetRank === undefined) return;
      const familyRank = activeRankByFamilyId.get(family.node.id) ?? family.node.lineageDepth;
      const familyRowY = rowCenterYByRank.get(familyRank);
      const targetRowY = rowCenterYByRank.get(targetRank);
      if (familyRowY === undefined || targetRowY === undefined) return;
      const lane = childLaneByFamilyId.get(family.node.id) ?? 0;
      const laneCount = Math.max(1, childLaneCountByRank.get(targetRank) ?? 1);
      const gapStartY = familyRowY + this.#settings.nodeHeight / 2;
      const gapEndY = targetRowY - this.#settings.nodeHeight / 2;
      childBusYByFamilyId.set(family.node.id, gapStartY + ((gapEndY - gapStartY) * (lane + 1)) / (laneCount + 1));
    });

    const draftIndividuals = Array.from(occurrenceById.values()).map((occurrence) => ({
      occurrenceId: occurrence.occurrenceId,
      nodeId: occurrence.nodeId,
      canonical: occurrence.canonical,
      rank: occurrence.rank,
      x: absoluteXByOccurrenceId.get(occurrence.occurrenceId) ?? 0,
      y: rowCenterYByRank.get(occurrence.rank) ?? rowCenterY,
    }));
    const individualPositionByOccurrenceId = new Map(
      draftIndividuals.map((occurrence) => [occurrence.occurrenceId, occurrence] as const),
    );
    const familyOccurrenceIdByNodeId = new Map(
      selectedFamilyRelations.map(
        (family) => [family.node.id, `occurrence:${JSON.stringify(['family', family.node.id])}`] as const,
      ),
    );
    const draftFamilies = selectedFamilyRelations.map((family) => {
      const partnerOccurrenceIds = partnerOccurrenceIdsByFamilyId.get(family.node.id) ?? [];
      const childOccurrenceIds = family.children.reduce<string[]>((result, childId) => {
        const occurrenceId = childOccurrenceIdByFamilyId.get(family.node.id)?.get(childId);
        if (occurrenceId !== undefined && individualPositionByOccurrenceId.has(occurrenceId)) result.push(occurrenceId);
        return result;
      }, []);
      const rowY =
        rowCenterYByRank.get(activeRankByFamilyId.get(family.node.id) ?? family.node.lineageDepth) ?? rowCenterY;
      return {
        occurrenceId: familyOccurrenceIdByNodeId.get(family.node.id) as string,
        nodeId: family.node.id,
        partnerOccurrenceIds,
        childOccurrenceIds,
        x: absoluteXByFamilyId.get(family.node.id) ?? 0,
        y:
          partnerOccurrenceIds.length === 0 && childOccurrenceIds.length > 0
            ? (childBusYByFamilyId.get(family.node.id) ?? rowY)
            : rowY,
      };
    });
    const familyPositionByNodeId = new Map(draftFamilies.map((family) => [family.nodeId, family] as const));
    const draftEdges = componentEdges.map((edge) => {
      const occurrenceId = `occurrence:${JSON.stringify(['edge', edge.id])}`;
      if (edge.kind === 'partner') {
        const family = familyPositionByNodeId.get(edge.targetNodeId);
        const partnerOccurrenceIds = partnerOccurrenceIdsByFamilyId.get(edge.targetNodeId) ?? [];
        const sourceOccurrenceId = partnerOccurrenceIds.find(
          (candidateOccurrenceId) => occurrenceById.get(candidateOccurrenceId)?.nodeId === edge.sourceNodeId,
        );
        const source =
          sourceOccurrenceId === undefined ? undefined : individualPositionByOccurrenceId.get(sourceOccurrenceId);
        if (!family || !sourceOccurrenceId || !source) {
          throw new KinshipGraphError('INVALID_EDGE', 'A partner edge has no visible occurrence.', {
            edgeId: edge.id,
          });
        }
        return {
          occurrenceId,
          edge,
          sourceOccurrenceId,
          targetOccurrenceId: family.occurrenceId,
          points: [
            { x: source.x, y: source.y },
            { x: family.x, y: family.y },
          ],
        };
      }
      const family = familyPositionByNodeId.get(edge.sourceNodeId);
      const targetOccurrenceId = childOccurrenceIdByFamilyId.get(edge.sourceNodeId)?.get(edge.targetNodeId);
      const target =
        targetOccurrenceId === undefined ? undefined : individualPositionByOccurrenceId.get(targetOccurrenceId);
      if (!family || !targetOccurrenceId || !target) {
        throw new KinshipGraphError('INVALID_EDGE', 'A child edge has no visible occurrence.', {
          edgeId: edge.id,
        });
      }
      const busY = childBusYByFamilyId.get(edge.sourceNodeId) ?? family.y;
      return {
        occurrenceId,
        edge,
        sourceOccurrenceId: family.occurrenceId,
        targetOccurrenceId,
        points: [
          { x: family.x, y: family.y },
          { x: family.x, y: busY },
          { x: target.x, y: busY },
          { x: target.x, y: target.y },
        ],
      };
    });

    let minimumVisualX = Number.POSITIVE_INFINITY;
    let maximumVisualX = Number.NEGATIVE_INFINITY;
    let minimumVisualY = Number.POSITIVE_INFINITY;
    let maximumVisualY = Number.NEGATIVE_INFINITY;
    draftIndividuals.forEach((position) => {
      minimumVisualX = Math.min(minimumVisualX, position.x - this.#settings.nodeWidth / 2 - 2);
      maximumVisualX = Math.max(maximumVisualX, position.x + this.#settings.nodeWidth / 2 + 2);
      minimumVisualY = Math.min(minimumVisualY, position.y - this.#settings.nodeHeight / 2 - 2);
      maximumVisualY = Math.max(maximumVisualY, position.y + this.#settings.nodeHeight / 2 + 2);
    });
    draftFamilies.forEach((position) => {
      minimumVisualX = Math.min(minimumVisualX, position.x - 4);
      maximumVisualX = Math.max(maximumVisualX, position.x + 4);
      minimumVisualY = Math.min(minimumVisualY, position.y - 4);
      maximumVisualY = Math.max(maximumVisualY, position.y + 4);
    });
    draftEdges.forEach((edge) =>
      edge.points.forEach((point) => {
        minimumVisualX = Math.min(minimumVisualX, point.x - 4);
        maximumVisualX = Math.max(maximumVisualX, point.x + 4);
        minimumVisualY = Math.min(minimumVisualY, point.y - 4);
        maximumVisualY = Math.max(maximumVisualY, point.y + 4);
      }),
    );
    if (![minimumVisualX, maximumVisualX, minimumVisualY, maximumVisualY].every(Number.isFinite)) {
      minimumVisualX = 0;
      maximumVisualX = 0;
      minimumVisualY = 0;
      maximumVisualY = 0;
    }
    const horizontalShift = this.#settings.padding - minimumVisualX;
    const verticalShift = this.#settings.padding - minimumVisualY;
    const normalizedIndividuals = draftIndividuals.map((occurrence) => ({
      ...occurrence,
      x: occurrence.x + horizontalShift,
      y: occurrence.y + verticalShift,
    }));
    const normalizedFamilies = draftFamilies.map((family) => ({
      ...family,
      x: family.x + horizontalShift,
      y: family.y + verticalShift,
    }));
    const normalizedEdges = draftEdges.map((edge) => ({
      ...edge,
      points: edge.points.map((point) => ({
        x: point.x + horizontalShift,
        y: point.y + verticalShift,
      })),
    }));
    const normalizedWidth = maximumVisualX - minimumVisualX + this.#settings.padding * 2;
    const normalizedHeight = maximumVisualY - minimumVisualY + this.#settings.padding * 2;
    if (
      ![horizontalShift, verticalShift, normalizedWidth, normalizedHeight].every(Number.isFinite) ||
      !normalizedIndividuals.every(({ x, y }) => [x, y].every(Number.isFinite)) ||
      !normalizedFamilies.every(({ x, y }) => [x, y].every(Number.isFinite)) ||
      !normalizedEdges.every((edge) => edge.points.every(({ x, y }) => [x, y].every(Number.isFinite)))
    ) {
      throw new KinshipGraphError('INVALID_OPTIONS', 'The configured geometry produces non-finite layout coordinates.');
    }
    return {
      component,
      width: normalizedWidth,
      height: normalizedHeight,
      individuals: normalizedIndividuals,
      families: normalizedFamilies,
      edges: normalizedEdges,
    };
  }
}

export { KinshipGraphError };
export type {
  ComponentId,
  GraphEdgeId,
  GraphNodeId,
  IndividualId,
  PairId,
  KinshipFamilyOrigin,
  KinshipGraphChildEdge,
  KinshipGraphComponent,
  KinshipGraphData,
  KinshipGraphEdge,
  KinshipGraphErrorCode,
  KinshipGraphErrorDetails,
  KinshipGraphFamilyNode,
  KinshipGraphFounderGroup,
  KinshipGraphIndividual,
  KinshipGraphIndividualNode,
  KinshipGraphLayout,
  KinshipGraphLayoutComponent,
  KinshipGraphLayoutEdge,
  KinshipGraphLayoutFamily,
  KinshipGraphLayoutFounderGroup,
  KinshipGraphLayoutGenerationRow,
  KinshipGraphLayoutIndividual,
  KinshipGraphLayoutOptions,
  KinshipGraphNode,
  KinshipGraphPartnerEdge,
  KinshipGraphPoint,
  KinshipGraphRelation,
  KinshipGraphRenderInput,
  KinshipIndividualResolution,
  KinshipParentRole,
  KinshipPartnerRole,
} from './model.js';
