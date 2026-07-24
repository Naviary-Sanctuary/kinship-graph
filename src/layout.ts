import { KinshipGraphError } from './error.js';
import type {
  ComponentId,
  GraphNodeId,
  KinshipGraphComponent,
  KinshipGraphData,
  KinshipGraphEdge,
  KinshipGraphFamilyNode,
  KinshipGraphIndividual,
  KinshipGraphIndividualNode,
  KinshipGraphLayout,
  KinshipGraphLayoutComponent,
  KinshipGraphLayoutEdge,
  KinshipGraphLayoutFamily,
  KinshipGraphLayoutIndividual,
  KinshipGraphLayoutOptions,
  KinshipGraphRelation,
  KinshipGraphRenderInput,
} from './model.js';

interface KinshipGraphLayoutSettings {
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
}

interface KinshipGraphComponentDraft {
  readonly component: KinshipGraphComponent;
  readonly width: number;
  readonly height: number;
  readonly individualPositions: ReadonlyMap<GraphNodeId, { readonly x: number; readonly y: number }>;
  readonly familyPositions: ReadonlyMap<GraphNodeId, { readonly x: number; readonly y: number }>;
  readonly edges: readonly KinshipGraphEdge[];
  readonly edgePointsById: ReadonlyMap<string, readonly { readonly x: number; readonly y: number }[]>;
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
    const nodeWidth = options.nodeWidth ?? 144;
    const nodeHeight = options.nodeHeight ?? 148;
    const horizontalGap = options.horizontalGap ?? 48;
    const generationGap = options.generationGap ?? 104;
    const componentGap = options.componentGap ?? 120;
    const padding = options.padding ?? 56;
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
    const width = componentDrafts.reduce(
      (maximum, component) => Math.max(maximum, component.width),
      this.#settings.padding * 2,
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
      const finalIndividualById = new Map<GraphNodeId, KinshipGraphLayoutIndividual>();
      const finalFamilyById = new Map<GraphNodeId, KinshipGraphLayoutFamily>();

      Array.from(draft.individualPositions.entries())
        .sort(([leftId], [rightId]) => (leftId < rightId ? -1 : leftId > rightId ? 1 : 0))
        .forEach(([nodeId, position]) => {
          const sourceNode = validated.nodeById.get(nodeId);
          if (!sourceNode || sourceNode.kind !== 'individual') {
            throw new KinshipGraphError('INVALID_GRAPH', 'An internal individual layout reference is invalid.', {
              nodeId,
            });
          }

          const occurrenceId = `occurrence:${JSON.stringify(['individual', nodeId])}`;
          const layoutNode: KinshipGraphLayoutIndividual = {
            occurrenceId,
            node: sourceNode,
            sourceComponentId: draft.component.id,
            relation: projection.relations.get(nodeId) ?? 'relative',
            generationOffset: projection.generationOffsets.get(nodeId) ?? null,
            focused: projection.focusNodeId === nodeId,
            x: position.x + horizontalOffset,
            y: position.y + verticalOffset,
            width: this.#settings.nodeWidth,
            height: this.#settings.nodeHeight,
          };
          individuals.push(layoutNode);
          individualOccurrenceIds.push(occurrenceId);
          finalIndividualById.set(nodeId, layoutNode);
        });

      Array.from(draft.familyPositions.entries())
        .sort(([leftId], [rightId]) => (leftId < rightId ? -1 : leftId > rightId ? 1 : 0))
        .forEach(([nodeId, position]) => {
          const relations = validated.familyById.get(nodeId);
          if (!relations) {
            throw new KinshipGraphError('INVALID_GRAPH', 'An internal family layout reference is invalid.', {
              nodeId,
            });
          }

          const occurrenceId = `occurrence:${JSON.stringify(['family', nodeId])}`;
          const layoutFamily: KinshipGraphLayoutFamily = {
            occurrenceId,
            node: relations.node,
            sourceComponentId: draft.component.id,
            partnerNodeIds: relations.partners.filter((id) => finalIndividualById.has(id)),
            childNodeIds: relations.children.filter((id) => finalIndividualById.has(id)),
            x: position.x + horizontalOffset,
            y: position.y + verticalOffset,
          };
          families.push(layoutFamily);
          familyOccurrenceIds.push(occurrenceId);
          finalFamilyById.set(nodeId, layoutFamily);
        });

      draft.edges.forEach((edge) => {
        const sourceIndividual = finalIndividualById.get(edge.sourceNodeId);
        const targetIndividual = finalIndividualById.get(edge.targetNodeId);
        const sourceFamily = finalFamilyById.get(edge.sourceNodeId);
        const targetFamily = finalFamilyById.get(edge.targetNodeId);
        const occurrenceId = `occurrence:${JSON.stringify(['edge', edge.id])}`;
        const localPoints = draft.edgePointsById.get(edge.id);
        const points = localPoints?.map((point) => ({
          x: point.x + horizontalOffset,
          y: point.y + verticalOffset,
        }));

        if (
          !points ||
          (edge.kind === 'partner' && (!sourceIndividual || !targetFamily)) ||
          (edge.kind === 'child' && (!sourceFamily || !targetIndividual))
        ) {
          throw new KinshipGraphError('INVALID_EDGE', 'A projected edge has incompatible layout endpoints.', {
            edgeId: edge.id,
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
          occurrenceId,
          edge,
          sourceOccurrenceId:
            edge.kind === 'partner' ? (sourceIndividual?.occurrenceId ?? '') : (sourceFamily?.occurrenceId ?? ''),
          targetOccurrenceId:
            edge.kind === 'partner' ? (targetFamily?.occurrenceId ?? '') : (targetIndividual?.occurrenceId ?? ''),
          points: normalizedPoints,
          path,
        };
        edges.push(layoutEdge);
        edgeOccurrenceIds.push(occurrenceId);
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
    const height = lastComponent === undefined ? this.#settings.padding * 2 : lastComponent.y + lastComponent.height;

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
    };
  }

  #layoutComponent(
    validated: KinshipGraphValidatedData,
    projection: KinshipGraphProjection,
    component: KinshipGraphComponent,
    selectedEdges: readonly KinshipGraphEdge[],
  ): KinshipGraphComponentDraft {
    const selectedIndividualIds = component.nodeIds
      .filter((nodeId) => projection.selectedNodeIds.has(nodeId))
      .filter((nodeId) => validated.nodeById.get(nodeId)?.kind === 'individual')
      .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
    const selectedFamilyRelations = component.nodeIds
      .filter((nodeId) => projection.selectedNodeIds.has(nodeId))
      .reduce<KinshipGraphFamilyRelations[]>((result, nodeId) => {
        const family = validated.familyById.get(nodeId);
        if (family) result.push(family);
        return result;
      }, [])
      .sort((left, right) => (left.node.id < right.node.id ? -1 : left.node.id > right.node.id ? 1 : 0));
    const indexById = new Map(selectedIndividualIds.map((nodeId, index) => [nodeId, index] as const));
    const disjointSet = new KinshipGraphDisjointSet(selectedIndividualIds.length);

    selectedFamilyRelations.forEach((family) => {
      const partnerIds = family.partners.reduce<GraphNodeId[]>((result, partnerId) => {
        const index = indexById.get(partnerId);
        if (index !== undefined) result.push(partnerId);
        return result;
      }, []);
      const firstId = partnerIds[0];
      const first = firstId === undefined ? undefined : indexById.get(firstId);
      const firstNode = firstId === undefined ? undefined : validated.nodeById.get(firstId);
      if (firstId === undefined || first === undefined || firstNode?.kind !== 'individual') return;
      const firstOffset = projection.generationOffsets.get(firstId);
      partnerIds.slice(1).forEach((partnerId) => {
        const index = indexById.get(partnerId);
        const partnerNode = validated.nodeById.get(partnerId);
        const partnerOffset = projection.generationOffsets.get(partnerId);
        if (
          index !== undefined &&
          partnerNode?.kind === 'individual' &&
          firstNode.lineageDepth === partnerNode.lineageDepth &&
          (firstOffset === undefined || partnerOffset === undefined || firstOffset === partnerOffset)
        ) {
          disjointSet.union(first, index);
        }
      });
    });

    const groupMembers = new Map<number, GraphNodeId[]>();
    selectedIndividualIds.forEach((nodeId, index) => {
      const root = disjointSet.find(index);
      const members = groupMembers.get(root) ?? [];
      members.push(nodeId);
      groupMembers.set(root, members);
    });
    groupMembers.forEach((members) => members.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0)));

    const groupRoots = Array.from(groupMembers.keys()).sort((left, right) => {
      const leftId = groupMembers.get(left)?.[0] ?? '';
      const rightId = groupMembers.get(right)?.[0] ?? '';
      return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
    });
    const groupIndexByRoot = new Map(groupRoots.map((root, index) => [root, index] as const));
    const groupRootByNodeId = new Map<GraphNodeId, number>();
    selectedIndividualIds.forEach((nodeId, index) => groupRootByNodeId.set(nodeId, disjointSet.find(index)));
    const groupAdjacency = Array.from({ length: groupRoots.length }, () => new Set<number>());
    const groupIndegree = Array.from({ length: groupRoots.length }, () => 0);
    let partnerCompressionConflict = false;

    selectedFamilyRelations.forEach((family) => {
      family.partners.forEach((partnerId) => {
        const parentRoot = groupRootByNodeId.get(partnerId);
        const parentGroupIndex = parentRoot === undefined ? undefined : groupIndexByRoot.get(parentRoot);
        if (parentGroupIndex === undefined) return;
        family.children.forEach((childId) => {
          const childRoot = groupRootByNodeId.get(childId);
          const childGroupIndex = childRoot === undefined ? undefined : groupIndexByRoot.get(childRoot);
          if (childGroupIndex === undefined) return;
          if (parentGroupIndex === childGroupIndex) {
            partnerCompressionConflict = true;
            return;
          }
          const targets = groupAdjacency[parentGroupIndex];
          if (targets && !targets.has(childGroupIndex)) {
            targets.add(childGroupIndex);
            groupIndegree[childGroupIndex] = (groupIndegree[childGroupIndex] ?? 0) + 1;
          }
        });
      });
    });

    const ranksByNodeId = new Map<GraphNodeId, number>();
    if (!partnerCompressionConflict) {
      const queue = groupIndegree.reduce<number[]>((result, degree, index) => {
        if (degree === 0) result.push(index);
        return result;
      }, []);
      const groupRanks = Array.from({ length: groupRoots.length }, () => 0);
      let queueIndex = 0;
      let processed = 0;
      while (queueIndex < queue.length) {
        const groupIndex = queue[queueIndex];
        queueIndex += 1;
        if (groupIndex === undefined) continue;
        processed += 1;
        groupAdjacency[groupIndex]?.forEach((target) => {
          groupRanks[target] = Math.max(groupRanks[target] ?? 0, (groupRanks[groupIndex] ?? 0) + 1);
          groupIndegree[target] = (groupIndegree[target] ?? 0) - 1;
          if (groupIndegree[target] === 0) queue.push(target);
        });
      }
      if (processed !== groupRoots.length) partnerCompressionConflict = true;
      if (!partnerCompressionConflict) {
        groupRoots.forEach((root, groupIndex) => {
          groupMembers.get(root)?.forEach((nodeId) => ranksByNodeId.set(nodeId, groupRanks[groupIndex] ?? 0));
        });
      }
    }

    if (!partnerCompressionConflict) {
      partnerCompressionConflict = selectedFamilyRelations.some((family) => {
        const partnerRanks = family.partners.reduce<number[]>((result, partnerId) => {
          const rank = ranksByNodeId.get(partnerId);
          if (rank !== undefined) result.push(rank);
          return result;
        }, []);
        if (partnerRanks.length === 0) return false;
        const expectedChildRank = Math.max(...partnerRanks) + 1;
        return family.children.some((childId) => {
          const rank = ranksByNodeId.get(childId);
          return rank !== undefined && rank !== expectedChildRank;
        });
      });
    }

    if (partnerCompressionConflict) {
      ranksByNodeId.clear();
      const adjacency = Array.from({ length: selectedIndividualIds.length }, () => new Set<number>());
      const indegree = Array.from({ length: selectedIndividualIds.length }, () => 0);
      selectedFamilyRelations.forEach((family) => {
        family.partners.forEach((partnerId) => {
          const parentIndex = indexById.get(partnerId);
          if (parentIndex === undefined) return;
          family.children.forEach((childId) => {
            const childIndex = indexById.get(childId);
            if (childIndex === undefined) return;
            const targets = adjacency[parentIndex];
            if (targets && !targets.has(childIndex)) {
              targets.add(childIndex);
              indegree[childIndex] = (indegree[childIndex] ?? 0) + 1;
            }
          });
        });
      });
      const queue = indegree.reduce<number[]>((result, degree, index) => {
        if (degree === 0) result.push(index);
        return result;
      }, []);
      const ranks = Array.from({ length: selectedIndividualIds.length }, () => 0);
      let queueIndex = 0;
      while (queueIndex < queue.length) {
        const current = queue[queueIndex];
        queueIndex += 1;
        if (current === undefined) continue;
        adjacency[current]?.forEach((target) => {
          ranks[target] = Math.max(ranks[target] ?? 0, (ranks[current] ?? 0) + 1);
          indegree[target] = (indegree[target] ?? 0) - 1;
          if (indegree[target] === 0) queue.push(target);
        });
      }
      selectedIndividualIds.forEach((nodeId, index) => ranksByNodeId.set(nodeId, ranks[index] ?? 0));
    }

    const rows = new Map<number, GraphNodeId[]>();
    selectedIndividualIds.forEach((nodeId) => {
      const rank = ranksByNodeId.get(nodeId) ?? 0;
      const row = rows.get(rank) ?? [];
      row.push(nodeId);
      rows.set(rank, row);
    });
    rows.forEach((row) => row.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0)));
    const ranks = Array.from(rows.keys()).sort((left, right) => left - right);
    const neighborIdsByNodeId = new Map<GraphNodeId, Set<GraphNodeId>>(
      selectedIndividualIds.map((nodeId) => [nodeId, new Set<GraphNodeId>()] as const),
    );
    const partnerDegreeByNodeId = new Map<GraphNodeId, number>(
      selectedIndividualIds.map((nodeId) => [nodeId, 0] as const),
    );
    const partnerNeighborIdsByNodeId = new Map<GraphNodeId, Set<GraphNodeId>>(
      selectedIndividualIds.map((nodeId) => [nodeId, new Set<GraphNodeId>()] as const),
    );
    selectedFamilyRelations.forEach((family) => {
      const partners = family.partners.filter((nodeId) => ranksByNodeId.has(nodeId));
      const children = family.children.filter((nodeId) => ranksByNodeId.has(nodeId));
      partners.forEach((partnerId, index) => {
        partners.slice(index + 1).forEach((otherPartnerId) => {
          neighborIdsByNodeId.get(partnerId)?.add(otherPartnerId);
          neighborIdsByNodeId.get(otherPartnerId)?.add(partnerId);
          partnerNeighborIdsByNodeId.get(partnerId)?.add(otherPartnerId);
          partnerNeighborIdsByNodeId.get(otherPartnerId)?.add(partnerId);
          partnerDegreeByNodeId.set(partnerId, (partnerDegreeByNodeId.get(partnerId) ?? 0) + 1);
          partnerDegreeByNodeId.set(otherPartnerId, (partnerDegreeByNodeId.get(otherPartnerId) ?? 0) + 1);
        });
        children.forEach((childId) => {
          neighborIdsByNodeId.get(partnerId)?.add(childId);
          neighborIdsByNodeId.get(childId)?.add(partnerId);
        });
      });
    });

    let sweep = 0;
    while (sweep < 4) {
      const currentOrder = new Map<GraphNodeId, number>();
      ranks.forEach((rank) => rows.get(rank)?.forEach((nodeId, index) => currentOrder.set(nodeId, index)));
      ranks.forEach((rank) => {
        const row = rows.get(rank);
        const scoreByNodeId = new Map(
          row?.map((nodeId) => {
            const neighbors = Array.from(neighborIdsByNodeId.get(nodeId) ?? []).filter(
              (neighborId) => (ranksByNodeId.get(neighborId) ?? rank) <= rank,
            );
            return [
              nodeId,
              neighbors.length === 0
                ? (currentOrder.get(nodeId) ?? 0)
                : neighbors.reduce((sum, neighborId) => sum + (currentOrder.get(neighborId) ?? 0), 0) /
                  neighbors.length,
            ] as const;
          }) ?? [],
        );
        row?.sort((left, right) => {
          return (
            (scoreByNodeId.get(left) ?? 0) - (scoreByNodeId.get(right) ?? 0) ||
            (currentOrder.get(left) ?? 0) - (currentOrder.get(right) ?? 0) ||
            (left < right ? -1 : left > right ? 1 : 0)
          );
        });
      });

      currentOrder.clear();
      ranks.forEach((rank) => rows.get(rank)?.forEach((nodeId, index) => currentOrder.set(nodeId, index)));
      ranks
        .slice()
        .reverse()
        .forEach((rank) => {
          const row = rows.get(rank);
          const scoreByNodeId = new Map(
            row?.map((nodeId) => {
              const neighbors = Array.from(neighborIdsByNodeId.get(nodeId) ?? []).filter(
                (neighborId) => (ranksByNodeId.get(neighborId) ?? rank) >= rank,
              );
              return [
                nodeId,
                neighbors.length === 0
                  ? (currentOrder.get(nodeId) ?? 0)
                  : neighbors.reduce((sum, neighborId) => sum + (currentOrder.get(neighborId) ?? 0), 0) /
                    neighbors.length,
              ] as const;
            }) ?? [],
          );
          row?.sort((left, right) => {
            return (
              (scoreByNodeId.get(left) ?? 0) - (scoreByNodeId.get(right) ?? 0) ||
              (currentOrder.get(left) ?? 0) - (currentOrder.get(right) ?? 0) ||
              (left < right ? -1 : left > right ? 1 : 0)
            );
          });
        });

      sweep += 1;
    }

    const orderingGroupsByRank = new Map<number, GraphNodeId[][]>();
    selectedFamilyRelations.forEach((family) => {
      const selectedPartners = family.partners.filter((nodeId) => ranksByNodeId.has(nodeId));
      const orderedMembers = selectedPartners.length === 0 ? family.children : selectedPartners;
      const membersByRank = orderedMembers.reduce<Map<number, GraphNodeId[]>>((result, nodeId) => {
        const rank = ranksByNodeId.get(nodeId);
        if (rank === undefined) return result;
        const members = result.get(rank) ?? [];
        members.push(nodeId);
        result.set(rank, members);
        return result;
      }, new Map());
      membersByRank.forEach((members, rank) => {
        if (members.length < 2) return;
        const groups = orderingGroupsByRank.get(rank) ?? [];
        groups.push(members);
        orderingGroupsByRank.set(rank, groups);
      });
    });
    ranks.forEach((rank) => {
      const row = rows.get(rank);
      if (!row) return;
      const indexByNodeId = new Map(row.map((nodeId, index) => [nodeId, index] as const));
      const rowGroups = new KinshipGraphDisjointSet(row.length);
      (orderingGroupsByRank.get(rank) ?? []).forEach((members) => {
        const firstIndex = indexByNodeId.get(members[0] ?? '');
        if (firstIndex === undefined) return;
        members.slice(1).forEach((nodeId) => {
          const memberIndex = indexByNodeId.get(nodeId);
          if (memberIndex !== undefined) rowGroups.union(firstIndex, memberIndex);
        });
      });
      const membersByRoot = row.reduce<Map<number, GraphNodeId[]>>((result, nodeId, index) => {
        const root = rowGroups.find(index);
        const members = result.get(root) ?? [];
        members.push(nodeId);
        result.set(root, members);
        return result;
      }, new Map());
      rows.set(
        rank,
        Array.from(membersByRoot.values())
          .map((members) => ({
            members,
            minimumIndex: members.reduce(
              (minimum, nodeId) => Math.min(minimum, indexByNodeId.get(nodeId) ?? Number.POSITIVE_INFINITY),
              Number.POSITIVE_INFINITY,
            ),
          }))
          .sort(
            (left, right) =>
              left.minimumIndex - right.minimumIndex ||
              ((left.members[0] ?? '') < (right.members[0] ?? '')
                ? -1
                : (left.members[0] ?? '') > (right.members[0] ?? '')
                  ? 1
                  : 0),
          )
          .flatMap(({ members }) => {
            const memberIds = new Set(members);
            const partnerNeighborIdsByMemberId = new Map(
              members.map((nodeId) => [
                nodeId,
                new Set(
                  Array.from(partnerNeighborIdsByNodeId.get(nodeId) ?? []).filter((neighborId) =>
                    memberIds.has(neighborId),
                  ),
                ),
              ]),
            );
            const pathEndpoints = members
              .filter((nodeId) => partnerNeighborIdsByMemberId.get(nodeId)?.size === 1)
              .sort(
                (left, right) =>
                  (indexByNodeId.get(left) ?? 0) - (indexByNodeId.get(right) ?? 0) ||
                  (left < right ? -1 : left > right ? 1 : 0),
              );
            const partnerEdgeCount =
              Array.from(partnerNeighborIdsByMemberId.values()).reduce(
                (count, neighborIds) => count + neighborIds.size,
                0,
              ) / 2;
            if (
              members.length > 1 &&
              pathEndpoints.length === 2 &&
              partnerEdgeCount === members.length - 1 &&
              members.every((nodeId) => {
                const degree = partnerNeighborIdsByMemberId.get(nodeId)?.size ?? 0;
                return degree === 1 || degree === 2;
              })
            ) {
              const pathMembers = [pathEndpoints[0] as GraphNodeId];
              const visitedPathMemberIds = new Set(pathMembers);
              members.slice(1).forEach(() => {
                const current = pathMembers[pathMembers.length - 1];
                if (current === undefined) return;
                const next = Array.from(partnerNeighborIdsByMemberId.get(current) ?? [])
                  .filter((nodeId) => !visitedPathMemberIds.has(nodeId))
                  .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))[0];
                if (next === undefined) return;
                pathMembers.push(next);
                visitedPathMemberIds.add(next);
              });
              if (pathMembers.length === members.length) return pathMembers;
            }

            const orderedMembers = members.sort(
              (left, right) =>
                (indexByNodeId.get(left) ?? 0) - (indexByNodeId.get(right) ?? 0) ||
                (left < right ? -1 : left > right ? 1 : 0),
            );
            const seed = orderedMembers.reduce<GraphNodeId | undefined>((current, nodeId) => {
              if (current === undefined) return nodeId;
              const degreeDifference =
                (partnerDegreeByNodeId.get(nodeId) ?? 0) - (partnerDegreeByNodeId.get(current) ?? 0);
              return degreeDifference > 0 ||
                (degreeDifference === 0 && (indexByNodeId.get(nodeId) ?? 0) < (indexByNodeId.get(current) ?? 0))
                ? nodeId
                : current;
            }, undefined);
            if (seed === undefined || (partnerDegreeByNodeId.get(seed) ?? 0) < 2) return orderedMembers;
            const otherMembers = orderedMembers.filter((nodeId) => nodeId !== seed);
            const middle = Math.floor(otherMembers.length / 2);
            return [...otherMembers.slice(0, middle), seed, ...otherMembers.slice(middle)];
          }),
      );
    });

    const minRank = ranks[0] ?? 0;
    const maxRank = ranks[ranks.length - 1] ?? minRank;
    const maximumRowLength = ranks.reduce((maximum, rank) => Math.max(maximum, rows.get(rank)?.length ?? 0), 0);
    const contentWidth =
      maximumRowLength === 0
        ? 0
        : maximumRowLength * this.#settings.nodeWidth + (maximumRowLength - 1) * this.#settings.horizontalGap;
    const width = contentWidth + this.#settings.padding * 2;
    const rankSpan = maxRank - minRank;
    const height =
      (rankSpan + 1) * this.#settings.nodeHeight + rankSpan * this.#settings.generationGap + this.#settings.padding * 2;
    if (![contentWidth, width, height].every(Number.isFinite)) {
      throw new KinshipGraphError('INVALID_OPTIONS', 'The configured geometry produces non-finite layout bounds.');
    }
    const individualPositions = new Map<GraphNodeId, { readonly x: number; readonly y: number }>();

    ranks.forEach((rank) => {
      const row = rows.get(rank) ?? [];
      const rowWidth =
        row.length * this.#settings.nodeWidth + Math.max(0, row.length - 1) * this.#settings.horizontalGap;
      const startX = this.#settings.padding + (contentWidth - rowWidth) / 2 + this.#settings.nodeWidth / 2;
      const y =
        this.#settings.padding +
        (rank - minRank) * (this.#settings.nodeHeight + this.#settings.generationGap) +
        this.#settings.nodeHeight / 2;
      row.forEach((nodeId, index) => {
        individualPositions.set(nodeId, {
          x: startX + index * (this.#settings.nodeWidth + this.#settings.horizontalGap),
          y,
        });
      });
    });
    const rowIndexByNodeId = new Map<GraphNodeId, number>();
    rows.forEach((row) => row.forEach((nodeId, index) => rowIndexByNodeId.set(nodeId, index)));

    const componentEdges = selectedEdges
      .slice()
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
    const partnerEdgeByFamilyAndIndividualId = componentEdges.reduce<Map<string, KinshipGraphEdge>>((result, edge) => {
      if (edge.kind === 'partner') {
        result.set(JSON.stringify([edge.targetNodeId, edge.sourceNodeId]), edge);
      }
      return result;
    }, new Map());
    const familyKindById = new Map<GraphNodeId, 'hidden' | 'single' | 'simple' | 'external'>();
    const externalSideByFamilyId = new Map<GraphNodeId, 'left' | 'right'>();
    const individualLeft = Array.from(individualPositions.values()).reduce(
      (minimum, position) => Math.min(minimum, position.x - this.#settings.nodeWidth / 2),
      Number.POSITIVE_INFINITY,
    );
    const individualRight = Array.from(individualPositions.values()).reduce(
      (maximum, position) => Math.max(maximum, position.x + this.#settings.nodeWidth / 2),
      Number.NEGATIVE_INFINITY,
    );

    selectedFamilyRelations.forEach((family) => {
      const selectedPartnerIds = family.partners.filter((nodeId) => individualPositions.has(nodeId));
      if (selectedPartnerIds.length === 0) {
        familyKindById.set(family.node.id, 'hidden');
        return;
      }
      if (selectedPartnerIds.length === 1) {
        const partnerId = selectedPartnerIds[0] as GraphNodeId;
        const edge = partnerEdgeByFamilyAndIndividualId.get(JSON.stringify([family.node.id, partnerId]));
        familyKindById.set(family.node.id, 'single');
        externalSideByFamilyId.set(
          family.node.id,
          edge?.kind === 'partner' && edge.role === 'female' ? 'left' : 'right',
        );
        return;
      }
      const positions = selectedPartnerIds
        .map((nodeId) => individualPositions.get(nodeId))
        .filter((position): position is { readonly x: number; readonly y: number } => position !== undefined);
      const sameRow = positions.every((position) => position.y === positions[0]?.y);
      const partnerIndices = selectedPartnerIds
        .map((nodeId) => rowIndexByNodeId.get(nodeId))
        .filter((index): index is number => index !== undefined);
      const hasInterveningCard =
        partnerIndices.length !== selectedPartnerIds.length ||
        Math.max(...partnerIndices) - Math.min(...partnerIndices) + 1 !== partnerIndices.length;
      if (sameRow && !hasInterveningCard) {
        familyKindById.set(family.node.id, 'simple');
        return;
      }
      familyKindById.set(family.node.id, 'external');
      const leftDistance = positions.reduce(
        (average, position, index) => average + (position.x - individualLeft - average) / (index + 1),
        0,
      );
      const rightDistance = positions.reduce(
        (average, position, index) => average + (individualRight - position.x - average) / (index + 1),
        0,
      );
      externalSideByFamilyId.set(family.node.id, leftDistance <= rightDistance ? 'left' : 'right');
    });

    const externalRouteCountBySourceAndSide = new Map<string, number>();
    selectedFamilyRelations
      .filter((family) => externalSideByFamilyId.has(family.node.id))
      .forEach((family) => {
        const side = externalSideByFamilyId.get(family.node.id);
        if (side === undefined) return;
        family.partners
          .filter((partnerId) => individualPositions.has(partnerId))
          .forEach((partnerId) => {
            const key = JSON.stringify([partnerId, side]);
            externalRouteCountBySourceAndSide.set(key, (externalRouteCountBySourceAndSide.get(key) ?? 0) + 1);
          });
      });

    const externalXByFamilyId = new Map<GraphNodeId, number>();
    const externalRankSpanByFamilyId = new Map<GraphNodeId, number>();
    selectedFamilyRelations
      .filter((family) => externalSideByFamilyId.has(family.node.id))
      .forEach((family) => {
        const partnerRanks = family.partners.reduce<number[]>((result, partnerId) => {
          const rank = ranksByNodeId.get(partnerId);
          if (rank !== undefined && individualPositions.has(partnerId)) result.push(rank);
          return result;
        }, []);
        externalRankSpanByFamilyId.set(
          family.node.id,
          partnerRanks.length === 0 ? 0 : Math.max(...partnerRanks) - Math.min(...partnerRanks),
        );
      });
    (['left', 'right'] as const).forEach((side) => {
      selectedFamilyRelations
        .filter((family) => externalSideByFamilyId.get(family.node.id) === side)
        .sort(
          (left, right) =>
            (externalRankSpanByFamilyId.get(left.node.id) ?? 0) -
              (externalRankSpanByFamilyId.get(right.node.id) ?? 0) ||
            (left.node.id < right.node.id ? -1 : left.node.id > right.node.id ? 1 : 0),
        )
        .forEach((family, index) => {
          const distance = Math.max(4, this.#settings.horizontalGap) + index * 48;
          externalXByFamilyId.set(
            family.node.id,
            side === 'left' ? individualLeft - distance : individualRight + distance,
          );
        });
    });
    const baselineChildRouteIntervalsByRank = new Map<
      number,
      Array<{
        readonly familyId: GraphNodeId;
        readonly sourceX: number;
        readonly minimumX: number;
        readonly maximumX: number;
      }>
    >();
    selectedFamilyRelations.forEach((family) => {
      const childPositions = family.children.reduce<Array<{ readonly x: number; readonly rank: number }>>(
        (result, childId) => {
          const position = individualPositions.get(childId);
          const rank = ranksByNodeId.get(childId);
          if (position !== undefined && rank !== undefined) result.push({ x: position.x, rank });
          return result;
        },
        [],
      );
      const childRank = childPositions[0]?.rank;
      if (childRank === undefined) return;
      const partnerXs = family.partners.reduce<number[]>((result, partnerId) => {
        const position = individualPositions.get(partnerId);
        if (position !== undefined) result.push(position.x);
        return result;
      }, []);
      const childXs = childPositions.map(({ x }) => x);
      const kind = familyKindById.get(family.node.id) ?? 'hidden';
      const sourceX =
        kind === 'hidden'
          ? childXs.reduce((average, x, index) => average + (x - average) / (index + 1), 0)
          : kind === 'simple'
            ? partnerXs.reduce((average, x, index) => average + (x - average) / (index + 1), 0)
            : (externalXByFamilyId.get(family.node.id) ?? width / 2);
      const routeXs = [sourceX, ...childXs];
      const intervals = baselineChildRouteIntervalsByRank.get(childRank) ?? [];
      intervals.push({
        familyId: family.node.id,
        sourceX,
        minimumX: routeXs.reduce((minimum, x) => Math.min(minimum, x), Number.POSITIVE_INFINITY),
        maximumX: routeXs.reduce((maximum, x) => Math.max(maximum, x), Number.NEGATIVE_INFINITY),
      });
      baselineChildRouteIntervalsByRank.set(childRank, intervals);
    });
    const localSingleFamilyIds = new Set<GraphNodeId>();
    const occupiedLocalSingleSlotKeys = new Set<string>();
    selectedFamilyRelations
      .filter((family) => familyKindById.get(family.node.id) === 'single')
      .slice()
      .sort((left, right) => (left.node.id < right.node.id ? -1 : left.node.id > right.node.id ? 1 : 0))
      .forEach((family) => {
        const selectedPartnerIds = family.partners.filter((partnerId) => individualPositions.has(partnerId));
        const partnerId = selectedPartnerIds.length === 1 ? selectedPartnerIds[0] : undefined;
        const side = externalSideByFamilyId.get(family.node.id);
        if (
          partnerId === undefined ||
          side === undefined ||
          (externalRouteCountBySourceAndSide.get(JSON.stringify([partnerId, side])) ?? 0) !== 1
        ) {
          return;
        }
        const source = individualPositions.get(partnerId);
        const rank = ranksByNodeId.get(partnerId);
        const sourceIndex = rowIndexByNodeId.get(partnerId);
        const sourceRow = rank === undefined ? undefined : rows.get(rank);
        if (source === undefined || rank === undefined || sourceIndex === undefined || sourceRow === undefined) return;
        const direction = side === 'left' ? -1 : 1;
        const hasPartnerInDirection = Array.from(partnerNeighborIdsByNodeId.get(partnerId) ?? []).some((nodeId) => {
          const position = individualPositions.get(nodeId);
          return position !== undefined && (direction < 0 ? position.x < source.x : position.x > source.x);
        });
        if (hasPartnerInDirection) return;
        const candidateX = source.x + direction * (this.#settings.nodeWidth / 2 + 6);
        const minimumX = candidateX - (family.node.missingParentRoles.includes('father') ? 40 : 4);
        const maximumX = candidateX + (family.node.missingParentRoles.includes('mother') ? 40 : 4);
        const sourceMinimumX = source.x - this.#settings.nodeWidth / 2;
        const sourceMaximumX = source.x + this.#settings.nodeWidth / 2;
        const clearsSource = side === 'left' ? maximumX + 2 <= sourceMinimumX : minimumX >= sourceMaximumX + 2;
        const neighborId = sourceRow[sourceIndex + direction];
        const neighbor = neighborId === undefined ? undefined : individualPositions.get(neighborId);
        const collidesWithCard =
          neighbor !== undefined &&
          !(
            maximumX + 2 <= neighbor.x - this.#settings.nodeWidth / 2 ||
            neighbor.x + this.#settings.nodeWidth / 2 + 2 <= minimumX
          );
        const childPositions = family.children.reduce<Array<{ readonly x: number; readonly rank: number }>>(
          (result, childId) => {
            const position = individualPositions.get(childId);
            const childRank = ranksByNodeId.get(childId);
            if (position !== undefined && childRank !== undefined) result.push({ x: position.x, rank: childRank });
            return result;
          },
          [],
        );
        const childRank = childPositions[0]?.rank;
        const candidateRouteXs = [candidateX, ...childPositions.map(({ x }) => x)];
        const candidateMinimumX = candidateRouteXs.reduce(
          (minimum, x) => Math.min(minimum, x),
          Number.POSITIVE_INFINITY,
        );
        const candidateMaximumX = candidateRouteXs.reduce(
          (maximum, x) => Math.max(maximum, x),
          Number.NEGATIVE_INFINITY,
        );
        const overlapsAnotherChildRoute =
          childRank !== undefined &&
          (baselineChildRouteIntervalsByRank.get(childRank) ?? []).some(
            (interval) =>
              interval.familyId !== family.node.id &&
              (Math.max(candidateMinimumX, interval.minimumX) < Math.min(candidateMaximumX, interval.maximumX) ||
                (candidateX > interval.minimumX && candidateX < interval.maximumX) ||
                (interval.sourceX > candidateMinimumX && interval.sourceX < candidateMaximumX)),
          );
        const slotKey = JSON.stringify([rank, Math.min(sourceIndex, sourceIndex + direction)]);
        if (
          !Number.isFinite(candidateX) ||
          !clearsSource ||
          collidesWithCard ||
          overlapsAnotherChildRoute ||
          occupiedLocalSingleSlotKeys.has(slotKey)
        ) {
          return;
        }
        externalXByFamilyId.set(family.node.id, candidateX);
        localSingleFamilyIds.add(family.node.id);
        occupiedLocalSingleSlotKeys.add(slotKey);
      });
    (['left', 'right'] as const).forEach((side) => {
      selectedFamilyRelations
        .filter(
          (family) => externalSideByFamilyId.get(family.node.id) === side && !localSingleFamilyIds.has(family.node.id),
        )
        .sort(
          (left, right) =>
            (externalRankSpanByFamilyId.get(left.node.id) ?? 0) -
              (externalRankSpanByFamilyId.get(right.node.id) ?? 0) ||
            (left.node.id < right.node.id ? -1 : left.node.id > right.node.id ? 1 : 0),
        )
        .forEach((family, index) => {
          const distance = Math.max(4, this.#settings.horizontalGap) + index * 48;
          externalXByFamilyId.set(
            family.node.id,
            side === 'left' ? individualLeft - distance : individualRight + distance,
          );
        });
    });

    const externalFamilyIdsByRank = new Map<number, GraphNodeId[]>();
    selectedFamilyRelations
      .filter((family) => externalSideByFamilyId.has(family.node.id) && !localSingleFamilyIds.has(family.node.id))
      .forEach((family) => {
        const partnerRanks = new Set(
          family.partners.reduce<number[]>((result, partnerId) => {
            if (!individualPositions.has(partnerId)) return result;
            const rank = ranksByNodeId.get(partnerId);
            if (rank !== undefined) result.push(rank);
            return result;
          }, []),
        );
        partnerRanks.forEach((rank) => {
          const familyIds = externalFamilyIdsByRank.get(rank) ?? [];
          familyIds.push(family.node.id);
          externalFamilyIdsByRank.set(rank, familyIds);
        });
      });
    const externalRouteLaneByFamilyAndRank = new Map<string, number>();
    externalFamilyIdsByRank.forEach((familyIds, rank) => {
      familyIds
        .sort((left, right) => {
          const leftX = externalXByFamilyId.get(left) ?? 0;
          const rightX = externalXByFamilyId.get(right) ?? 0;
          const leftDistance = Math.min(Math.abs(leftX - individualLeft), Math.abs(leftX - individualRight));
          const rightDistance = Math.min(Math.abs(rightX - individualLeft), Math.abs(rightX - individualRight));
          return leftDistance - rightDistance || (left < right ? -1 : left > right ? 1 : 0);
        })
        .forEach((familyId, lane) => externalRouteLaneByFamilyAndRank.set(JSON.stringify([familyId, rank]), lane));
    });

    const memberIdsByFamilyId = new Map(
      selectedFamilyRelations.map((family) => [
        family.node.id,
        new Set([...family.partners, ...family.children].filter((nodeId) => individualPositions.has(nodeId))),
      ]),
    );
    const childRouteIntervalsByRank = new Map<
      number,
      Array<{
        readonly familyId: GraphNodeId;
        readonly sourceX: number;
        readonly targets: readonly {
          readonly childId: GraphNodeId;
          readonly x: number;
        }[];
        readonly minimumX: number;
        readonly maximumX: number;
      }>
    >();
    selectedFamilyRelations.forEach((family) => {
      const childPositions = family.children.reduce<Array<{ readonly x: number; readonly rank: number }>>(
        (result, childId) => {
          const position = individualPositions.get(childId);
          const rank = ranksByNodeId.get(childId);
          if (position && rank !== undefined) result.push({ x: position.x, rank });
          return result;
        },
        [],
      );
      if (childPositions.length === 0) return;
      const childRank = childPositions[0]?.rank;
      if (childRank === undefined) return;
      const partnerXs = family.partners.reduce<number[]>((result, partnerId) => {
        const position = individualPositions.get(partnerId);
        if (position) result.push(position.x);
        return result;
      }, []);
      const targets = family.children.reduce<Array<{ readonly childId: GraphNodeId; readonly x: number }>>(
        (result, childId) => {
          const position = individualPositions.get(childId);
          if (position) result.push({ childId, x: position.x });
          return result;
        },
        [],
      );
      const childXs = targets.map(({ x }) => x);
      const kind = familyKindById.get(family.node.id) ?? 'hidden';
      const junctionX =
        kind === 'hidden'
          ? childXs.reduce((average, x, index) => average + (x - average) / (index + 1), 0)
          : kind === 'simple'
            ? partnerXs.reduce((average, x, index) => average + (x - average) / (index + 1), 0)
            : (externalXByFamilyId.get(family.node.id) ?? width / 2);
      const routeXs = [junctionX, ...childXs];
      const intervals = childRouteIntervalsByRank.get(childRank) ?? [];
      intervals.push({
        familyId: family.node.id,
        sourceX: junctionX,
        targets,
        minimumX: routeXs.reduce((minimum, x) => Math.min(minimum, x), Number.POSITIVE_INFINITY),
        maximumX: routeXs.reduce((maximum, x) => Math.max(maximum, x), Number.NEGATIVE_INFINITY),
      });
      childRouteIntervalsByRank.set(childRank, intervals);
    });
    const childRouteLaneByFamilyId = new Map<GraphNodeId, number>();
    const childRouteLaneCountByRank = new Map<number, number>();
    const childRouteDetourTargetKeys = new Set<string>();
    const childRouteDetourXByFamilyAndChildId = new Map<string, number>();
    childRouteIntervalsByRank.forEach((intervals, rank) => {
      const outgoingHigherFamilyIdsByFamilyId = new Map<GraphNodeId, Set<GraphNodeId>>(
        intervals.map(({ familyId }) => [familyId, new Set<GraphNodeId>()]),
      );
      const lowerFamilyIdsByFamilyId = new Map<GraphNodeId, Set<GraphNodeId>>(
        intervals.map(({ familyId }) => [familyId, new Set<GraphNodeId>()]),
      );
      const detourTargetKeys = new Set<string>();
      const collinearPrecedenceCandidates = intervals.flatMap((sourceRoute) =>
        intervals.flatMap((targetRoute) => {
          const sourceMemberIds = memberIdsByFamilyId.get(sourceRoute.familyId) ?? new Set();
          const targetMemberIds = memberIdsByFamilyId.get(targetRoute.familyId) ?? new Set();
          const related = Array.from(sourceMemberIds).some((nodeId) => targetMemberIds.has(nodeId));
          return sourceRoute.familyId === targetRoute.familyId || related
            ? []
            : targetRoute.targets
                .filter(
                  ({ x }) =>
                    Math.abs(x - sourceRoute.sourceX) <=
                    Number.EPSILON * Math.max(1, Math.abs(x), Math.abs(sourceRoute.sourceX)) * 8,
                )
                .map(({ childId }) => ({
                  higherFamilyId: sourceRoute.familyId,
                  lowerFamilyId: targetRoute.familyId,
                  targetChildId: childId,
                }));
        }),
      );
      collinearPrecedenceCandidates
        .sort(
          (left, right) =>
            (left.lowerFamilyId < right.lowerFamilyId ? -1 : left.lowerFamilyId > right.lowerFamilyId ? 1 : 0) ||
            (left.higherFamilyId < right.higherFamilyId ? -1 : left.higherFamilyId > right.higherFamilyId ? 1 : 0) ||
            (left.targetChildId < right.targetChildId ? -1 : left.targetChildId > right.targetChildId ? 1 : 0),
        )
        .forEach(({ higherFamilyId, lowerFamilyId, targetChildId }) => {
          const targetKey = JSON.stringify([lowerFamilyId, targetChildId]);
          if (detourTargetKeys.has(targetKey)) return;
          const pendingFamilyIds = [higherFamilyId];
          const visitedFamilyIds = new Set<GraphNodeId>();
          let createsCycle = false;
          while (pendingFamilyIds.length > 0 && !createsCycle) {
            const currentFamilyId = pendingFamilyIds.pop();
            if (currentFamilyId === undefined || visitedFamilyIds.has(currentFamilyId)) continue;
            if (currentFamilyId === lowerFamilyId) {
              createsCycle = true;
              continue;
            }
            visitedFamilyIds.add(currentFamilyId);
            Array.from(outgoingHigherFamilyIdsByFamilyId.get(currentFamilyId) ?? [])
              .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
              .forEach((familyId) => pendingFamilyIds.push(familyId));
          }
          if (createsCycle) {
            detourTargetKeys.add(targetKey);
            return;
          }
          outgoingHigherFamilyIdsByFamilyId.get(lowerFamilyId)?.add(higherFamilyId);
          lowerFamilyIdsByFamilyId.get(higherFamilyId)?.add(lowerFamilyId);
        });

      detourTargetKeys.forEach((targetKey) => childRouteDetourTargetKeys.add(targetKey));
      const routedIntervals = intervals.map((interval) => {
        const routeXs = [
          interval.sourceX,
          ...interval.targets.flatMap(({ childId, x }) => {
            const targetKey = JSON.stringify([interval.familyId, childId]);
            const aligned =
              Math.abs(interval.sourceX - x) <=
              Number.EPSILON * Math.max(1, Math.abs(interval.sourceX), Math.abs(x)) * 8;
            if (!detourTargetKeys.has(targetKey) || !aligned) return [x];
            const direction = interval.familyId < childId ? -1 : 1;
            return [x, x + direction * Math.min(this.#settings.nodeWidth / 2, 4)];
          }),
        ];
        return {
          ...interval,
          minimumX: routeXs.reduce((minimum, x) => Math.min(minimum, x), Number.POSITIVE_INFINITY),
          maximumX: routeXs.reduce((maximum, x) => Math.max(maximum, x), Number.NEGATIVE_INFINITY),
        };
      });
      const intervalByFamilyId = new Map(routedIntervals.map((interval) => [interval.familyId, interval] as const));
      const indegreeByFamilyId = new Map(
        routedIntervals.map(({ familyId }) => [familyId, lowerFamilyIdsByFamilyId.get(familyId)?.size ?? 0] as const),
      );
      const availableIntervals = routedIntervals
        .filter(({ familyId }) => (indegreeByFamilyId.get(familyId) ?? 0) === 0)
        .sort(
          (left, right) =>
            right.minimumX - left.minimumX ||
            right.maximumX - left.maximumX ||
            (left.familyId < right.familyId ? -1 : left.familyId > right.familyId ? 1 : 0),
        );
      const orderedIntervals: typeof intervals = [];
      while (availableIntervals.length > 0) {
        const interval = availableIntervals.shift();
        if (!interval) continue;
        orderedIntervals.push(interval);
        Array.from(outgoingHigherFamilyIdsByFamilyId.get(interval.familyId) ?? [])
          .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
          .forEach((familyId) => {
            const indegree = (indegreeByFamilyId.get(familyId) ?? 0) - 1;
            indegreeByFamilyId.set(familyId, indegree);
            if (indegree !== 0) return;
            const available = intervalByFamilyId.get(familyId);
            if (!available) return;
            availableIntervals.push(available);
            availableIntervals.sort(
              (left, right) =>
                right.minimumX - left.minimumX ||
                right.maximumX - left.maximumX ||
                (left.familyId < right.familyId ? -1 : left.familyId > right.familyId ? 1 : 0),
            );
          });
      }

      const intervalsByLane: (typeof intervals)[] = [];
      orderedIntervals.forEach((interval) => {
        const minimumLane = Array.from(lowerFamilyIdsByFamilyId.get(interval.familyId) ?? []).reduce(
          (minimum, familyId) => Math.max(minimum, (childRouteLaneByFamilyId.get(familyId) ?? -1) + 1),
          0,
        );
        let lane = minimumLane;
        while (
          (intervalsByLane[lane] ?? []).some(
            (assigned) => !(assigned.maximumX + 8 < interval.minimumX || interval.maximumX + 8 < assigned.minimumX),
          )
        ) {
          lane += 1;
        }
        const laneIntervals = intervalsByLane[lane] ?? [];
        laneIntervals.push(interval);
        intervalsByLane[lane] = laneIntervals;
        childRouteLaneByFamilyId.set(interval.familyId, lane);
      });
      childRouteLaneCountByRank.set(rank, intervalsByLane.length);
    });

    let accumulatedVerticalClearance = 0;
    ranks.forEach((rank, index) => {
      if (index > 0) {
        const laneCount = (externalFamilyIdsByRank.get(rank)?.length ?? 0) + (childRouteLaneCountByRank.get(rank) ?? 0);
        const requiredClearance = laneCount === 0 ? 0 : 24 + (laneCount - 1) * 12;
        accumulatedVerticalClearance += Math.max(0, requiredClearance - this.#settings.generationGap);
      }
      if (accumulatedVerticalClearance === 0) return;
      (rows.get(rank) ?? []).forEach((nodeId) => {
        const position = individualPositions.get(nodeId);
        if (position) {
          individualPositions.set(nodeId, {
            x: position.x,
            y: position.y + accumulatedVerticalClearance,
          });
        }
      });
    });

    const childBusYByFamilyId = new Map<GraphNodeId, number>();
    const familyPositions = new Map<GraphNodeId, { readonly x: number; readonly y: number }>();
    selectedFamilyRelations.forEach((family) => {
      const partnerPositions = family.partners.reduce<Array<{ readonly x: number; readonly y: number }>>(
        (result, partnerId) => {
          const position = individualPositions.get(partnerId);
          if (position) result.push(position);
          return result;
        },
        [],
      );
      const childPositions = family.children.reduce<Array<{ readonly x: number; readonly y: number }>>(
        (result, childId) => {
          const position = individualPositions.get(childId);
          if (position) result.push(position);
          return result;
        },
        [],
      );
      const kind = familyKindById.get(family.node.id) ?? 'hidden';
      const childRank = family.children.reduce<number | undefined>((result, childId) => {
        if (result !== undefined || !individualPositions.has(childId)) return result;
        return ranksByNodeId.get(childId);
      }, undefined);
      if (childPositions.length > 0 && childRank !== undefined) {
        const lane =
          (externalFamilyIdsByRank.get(childRank)?.length ?? 0) + (childRouteLaneByFamilyId.get(family.node.id) ?? 0);
        const minimumChildY = childPositions.reduce(
          (minimum, position) => Math.min(minimum, position.y),
          Number.POSITIVE_INFINITY,
        );
        childBusYByFamilyId.set(family.node.id, minimumChildY - this.#settings.nodeHeight / 2 - 12 - lane * 12);
      }
      if (kind === 'hidden') {
        const busY = childBusYByFamilyId.get(family.node.id) ?? 0;
        const x =
          childPositions.length > 0
            ? childPositions.reduce((average, position, index) => average + (position.x - average) / (index + 1), 0)
            : width / 2;
        familyPositions.set(family.node.id, { x, y: busY - 16 });
        return;
      }
      const x =
        kind === 'simple'
          ? partnerPositions.reduce((average, position, index) => average + (position.x - average) / (index + 1), 0)
          : (externalXByFamilyId.get(family.node.id) ?? width / 2);
      const y = partnerPositions.reduce((maximum, position) => Math.max(maximum, position.y), 0);
      familyPositions.set(family.node.id, { x, y });
    });

    const childRoutes = selectedFamilyRelations.flatMap((family) => {
      const source = familyPositions.get(family.node.id);
      const busY = childBusYByFamilyId.get(family.node.id);
      if (!source || busY === undefined) return [];
      return family.children.reduce<
        Array<{
          readonly familyId: GraphNodeId;
          readonly childId: GraphNodeId;
          readonly sourceX: number;
          readonly sourceY: number;
          readonly busY: number;
          readonly targetX: number;
          readonly targetY: number;
        }>
      >((result, childId) => {
        const target = individualPositions.get(childId);
        if (!target) return result;
        result.push({
          familyId: family.node.id,
          childId,
          sourceX: source.x,
          sourceY: source.y,
          busY,
          targetX: target.x,
          targetY: target.y,
        });
        return result;
      }, []);
    });
    const childRouteByKey = new Map(
      childRoutes.map((route) => [JSON.stringify([route.familyId, route.childId]), route] as const),
    );
    const childSourceRoutes = Array.from(
      childRoutes
        .reduce<Map<GraphNodeId, (typeof childRoutes)[number]>>((result, route) => {
          if (!result.has(route.familyId)) result.set(route.familyId, route);
          return result;
        }, new Map())
        .values(),
    );
    const verticalChildRouteLegs: Array<{
      readonly kind: 'source' | 'target';
      readonly familyId: GraphNodeId;
      readonly targetKey: string;
      readonly x: number;
      readonly minimumY: number;
      readonly maximumY: number;
    }> = [];
    childSourceRoutes.forEach((route) => {
      const minimumY = Math.min(route.sourceY, route.busY);
      const maximumY = Math.max(route.sourceY, route.busY);
      if (minimumY >= maximumY) return;
      verticalChildRouteLegs.push({
        kind: 'source',
        familyId: route.familyId,
        targetKey: '',
        x: route.sourceX,
        minimumY,
        maximumY,
      });
    });
    childRoutes.forEach((route) => {
      const targetKey = JSON.stringify([route.familyId, route.childId]);
      const targetVisibleY = route.targetY - this.#settings.nodeHeight / 2;
      const minimumY = Math.min(route.busY, targetVisibleY);
      const maximumY = Math.max(route.busY, targetVisibleY);
      if (minimumY >= maximumY) return;
      verticalChildRouteLegs.push({
        kind: 'target',
        familyId: route.familyId,
        targetKey,
        x: route.targetX,
        minimumY,
        maximumY,
      });
    });

    const detourTargetKeys = new Set(childRouteDetourTargetKeys);
    const detourSourceFamilyIds = new Set<GraphNodeId>();
    const verticalChildRouteLegGroups = verticalChildRouteLegs
      .sort(
        (left, right) =>
          left.x - right.x ||
          left.minimumY - right.minimumY ||
          left.maximumY - right.maximumY ||
          (left.kind < right.kind ? -1 : left.kind > right.kind ? 1 : 0) ||
          (left.familyId < right.familyId ? -1 : left.familyId > right.familyId ? 1 : 0) ||
          (left.targetKey < right.targetKey ? -1 : left.targetKey > right.targetKey ? 1 : 0),
      )
      .reduce<Array<typeof verticalChildRouteLegs>>((groups, leg) => {
        const group = groups[groups.length - 1];
        const previousX = group?.[group.length - 1]?.x;
        const tolerance =
          previousX === undefined ? 0 : Number.EPSILON * Math.max(1, Math.abs(previousX), Math.abs(leg.x)) * 8;
        if (!group || previousX === undefined || Math.abs(leg.x - previousX) > tolerance) {
          groups.push([leg]);
        } else {
          group.push(leg);
        }
        return groups;
      }, []);
    verticalChildRouteLegGroups.forEach((legs) => {
      const activeLegs: typeof legs = [];
      legs
        .sort(
          (left, right) =>
            left.minimumY - right.minimumY ||
            left.maximumY - right.maximumY ||
            (left.kind < right.kind ? -1 : left.kind > right.kind ? 1 : 0) ||
            (left.familyId < right.familyId ? -1 : left.familyId > right.familyId ? 1 : 0) ||
            (left.targetKey < right.targetKey ? -1 : left.targetKey > right.targetKey ? 1 : 0),
        )
        .forEach((leg) => {
          const retainedLegs = activeLegs.filter((active) => active.maximumY > leg.minimumY);
          activeLegs.splice(0, activeLegs.length, ...retainedLegs);
          retainedLegs.forEach((active) => {
            if (active.familyId === leg.familyId) return;
            const activeMemberIds = memberIdsByFamilyId.get(active.familyId) ?? new Set();
            const memberIds = memberIdsByFamilyId.get(leg.familyId) ?? new Set();
            if (Array.from(activeMemberIds).some((nodeId) => memberIds.has(nodeId))) return;
            if (active.kind === 'target' && leg.kind === 'target') {
              detourTargetKeys.add(active.targetKey < leg.targetKey ? leg.targetKey : active.targetKey);
              return;
            }
            if (active.kind === 'target' || leg.kind === 'target') {
              detourTargetKeys.add(active.kind === 'target' ? active.targetKey : leg.targetKey);
              return;
            }
            detourSourceFamilyIds.add(active.familyId < leg.familyId ? leg.familyId : active.familyId);
          });
          activeLegs.push(leg);
        });
    });

    const occupiedChildRouteXs = [
      ...childSourceRoutes.map(({ sourceX }) => sourceX),
      ...childRoutes.map(({ targetX }) => targetX),
    ];
    const childRouteSourceDetourXByFamilyId = new Map<GraphNodeId, number>();
    const childSourceRouteByFamilyId = new Map(childSourceRoutes.map((route) => [route.familyId, route] as const));
    Array.from(detourSourceFamilyIds)
      .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
      .forEach((familyId) => {
        const route = childSourceRouteByFamilyId.get(familyId);
        if (!route) return;
        const direction = route.familyId < route.childId ? -1 : 1;
        const candidateCount = occupiedChildRouteXs.length + 2;
        let attempt = 0;
        let detourX: number | undefined;
        while (attempt < candidateCount && detourX === undefined) {
          const candidate = route.sourceX + direction * 3 * ((candidateCount - attempt) / (candidateCount + 1));
          if (
            Number.isFinite(candidate) &&
            !occupiedChildRouteXs.some(
              (x) => Math.abs(x - candidate) <= Number.EPSILON * Math.max(1, Math.abs(x), Math.abs(candidate)) * 8,
            )
          ) {
            detourX = candidate;
          }
          attempt += 1;
        }
        if (detourX === undefined) {
          throw new KinshipGraphError(
            'INVALID_OPTIONS',
            'The configured geometry cannot represent a collision-free child route.',
          );
        }
        childRouteSourceDetourXByFamilyId.set(familyId, detourX);
        occupiedChildRouteXs.push(detourX);
      });
    Array.from(detourTargetKeys)
      .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
      .forEach((targetKey) => {
        const route = childRouteByKey.get(targetKey);
        if (!route) return;
        const aligned =
          Math.abs(route.sourceX - route.targetX) <=
          Number.EPSILON * Math.max(1, Math.abs(route.sourceX), Math.abs(route.targetX)) * 8;
        const direction = aligned ? (route.familyId < route.childId ? -1 : 1) : route.sourceX < route.targetX ? -1 : 1;
        const maximumOffset = aligned
          ? Math.min(this.#settings.nodeWidth / 2, 4)
          : Math.min(this.#settings.nodeWidth / 2, Math.abs(route.sourceX - route.targetX));
        const candidateCount = occupiedChildRouteXs.length + 2;
        let attempt = 0;
        let detourX: number | undefined;
        while (attempt < candidateCount && detourX === undefined) {
          const candidate =
            route.targetX + direction * maximumOffset * ((candidateCount - attempt) / (candidateCount + 1));
          if (
            Number.isFinite(candidate) &&
            !occupiedChildRouteXs.some(
              (x) => Math.abs(x - candidate) <= Number.EPSILON * Math.max(1, Math.abs(x), Math.abs(candidate)) * 8,
            )
          ) {
            detourX = candidate;
          }
          attempt += 1;
        }
        if (detourX === undefined) {
          throw new KinshipGraphError(
            'INVALID_OPTIONS',
            'The configured geometry cannot represent a collision-free child route.',
          );
        }
        childRouteDetourXByFamilyAndChildId.set(targetKey, detourX);
        occupiedChildRouteXs.push(detourX);
      });

    const edgePointsById = new Map<string, readonly { readonly x: number; readonly y: number }[]>();
    const familyPositionsByY = new Map<number, Array<{ readonly familyId: GraphNodeId; readonly x: number }>>();
    familyPositions.forEach((position, familyId) => {
      const positions = familyPositionsByY.get(position.y) ?? [];
      positions.push({ familyId, x: position.x });
      familyPositionsByY.set(position.y, positions);
    });
    componentEdges.forEach((edge) => {
      if (edge.kind === 'partner') {
        const source = individualPositions.get(edge.sourceNodeId);
        const target = familyPositions.get(edge.targetNodeId);
        if (!source || !target) return;
        const kind = familyKindById.get(edge.targetNodeId);
        const sourceRank = ranksByNodeId.get(edge.sourceNodeId);
        const lane =
          sourceRank === undefined
            ? 0
            : (externalRouteLaneByFamilyAndRank.get(JSON.stringify([edge.targetNodeId, sourceRank])) ?? 0);
        const corridorY = source.y - this.#settings.nodeHeight / 2 - 12 - lane * 12;
        const side = externalSideByFamilyId.get(edge.targetNodeId);
        const sourceIndex = rowIndexByNodeId.get(edge.sourceNodeId);
        const sourceRow = sourceRank === undefined ? undefined : rows.get(sourceRank);
        const hasInterveningFamily = (familyPositionsByY.get(source.y) ?? []).some(
          ({ familyId, x }) =>
            familyId !== edge.targetNodeId && x > Math.min(source.x, target.x) && x < Math.max(source.x, target.x),
        );
        const isSafeSingle =
          kind === 'single' &&
          !hasInterveningFamily &&
          (localSingleFamilyIds.has(edge.targetNodeId) ||
            (side !== undefined &&
              sourceIndex !== undefined &&
              sourceRow !== undefined &&
              (externalRouteCountBySourceAndSide.get(JSON.stringify([edge.sourceNodeId, side])) ?? 0) === 1 &&
              (side === 'left' ? sourceIndex === 0 : sourceIndex === sourceRow.length - 1)));
        const points =
          kind === 'simple' || isSafeSingle
            ? [
                { x: source.x, y: source.y },
                { x: target.x, y: target.y },
              ]
            : [
                { x: source.x, y: source.y },
                { x: source.x, y: corridorY },
                { x: target.x, y: corridorY },
                { x: target.x, y: target.y },
              ];
        edgePointsById.set(edge.id, points);
        return;
      }
      const source = familyPositions.get(edge.sourceNodeId);
      const target = individualPositions.get(edge.targetNodeId);
      if (!source || !target) return;
      const childBusY = childBusYByFamilyId.get(edge.sourceNodeId) ?? target.y - this.#settings.nodeHeight / 2 - 12;
      const sourceX = childRouteSourceDetourXByFamilyId.get(edge.sourceNodeId) ?? source.x;
      const targetX =
        childRouteDetourXByFamilyAndChildId.get(JSON.stringify([edge.sourceNodeId, edge.targetNodeId])) ?? target.x;
      edgePointsById.set(edge.id, [
        { x: source.x, y: source.y },
        { x: sourceX, y: source.y },
        { x: sourceX, y: childBusY },
        { x: targetX, y: childBusY },
        { x: targetX, y: target.y },
        { x: target.x, y: target.y },
      ]);
    });

    let minimumVisualX = Number.POSITIVE_INFINITY;
    let maximumVisualX = Number.NEGATIVE_INFINITY;
    let minimumVisualY = Number.POSITIVE_INFINITY;
    let maximumVisualY = Number.NEGATIVE_INFINITY;
    individualPositions.forEach((position) => {
      minimumVisualX = Math.min(minimumVisualX, position.x - this.#settings.nodeWidth / 2 - 2);
      maximumVisualX = Math.max(maximumVisualX, position.x + this.#settings.nodeWidth / 2 + 2);
      minimumVisualY = Math.min(minimumVisualY, position.y - this.#settings.nodeHeight / 2 - 2);
      maximumVisualY = Math.max(maximumVisualY, position.y + this.#settings.nodeHeight / 2 + 2);
    });
    selectedFamilyRelations.forEach((family) => {
      const position = familyPositions.get(family.node.id);
      if (!position) return;
      minimumVisualX = Math.min(
        minimumVisualX,
        position.x - (family.node.missingParentRoles.includes('father') ? 40 : 4),
      );
      maximumVisualX = Math.max(
        maximumVisualX,
        position.x + (family.node.missingParentRoles.includes('mother') ? 40 : 4),
      );
      minimumVisualY = Math.min(minimumVisualY, position.y - 4);
      maximumVisualY = Math.max(maximumVisualY, position.y + 4);
    });
    edgePointsById.forEach((points) =>
      points.forEach((point) => {
        minimumVisualX = Math.min(minimumVisualX, point.x - 4);
        maximumVisualX = Math.max(maximumVisualX, point.x + 4);
        minimumVisualY = Math.min(minimumVisualY, point.y - 4);
        maximumVisualY = Math.max(maximumVisualY, point.y + 4);
      }),
    );
    const horizontalShift = this.#settings.padding - minimumVisualX;
    const verticalShift = this.#settings.padding - minimumVisualY;
    const normalizedIndividualPositions = new Map(
      Array.from(individualPositions.entries()).map(([nodeId, position]) => [
        nodeId,
        { x: position.x + horizontalShift, y: position.y + verticalShift },
      ]),
    );
    const normalizedFamilyPositions = new Map(
      Array.from(familyPositions.entries()).map(([nodeId, position]) => [
        nodeId,
        { x: position.x + horizontalShift, y: position.y + verticalShift },
      ]),
    );
    const normalizedEdgePointsById = new Map(
      Array.from(edgePointsById.entries()).map(([edgeId, points]) => [
        edgeId,
        points.map((point) => ({ x: point.x + horizontalShift, y: point.y + verticalShift })),
      ]),
    );
    const normalizedWidth = maximumVisualX - minimumVisualX + this.#settings.padding * 2;
    const normalizedHeight = maximumVisualY - minimumVisualY + this.#settings.padding * 2;
    const individualCoordinatesAreFinite = Array.from(normalizedIndividualPositions.values()).every(({ x, y }) =>
      [x, y].every(Number.isFinite),
    );
    const familyCoordinatesAreFinite = Array.from(normalizedFamilyPositions.values()).every(({ x, y }) =>
      [x, y].every(Number.isFinite),
    );
    const edgeCoordinatesAreFinite = Array.from(normalizedEdgePointsById.values()).every((points) =>
      points.every(({ x, y }) => [x, y].every(Number.isFinite)),
    );
    if (
      ![horizontalShift, verticalShift, normalizedWidth, normalizedHeight].every(Number.isFinite) ||
      !individualCoordinatesAreFinite ||
      !familyCoordinatesAreFinite ||
      !edgeCoordinatesAreFinite
    ) {
      throw new KinshipGraphError('INVALID_OPTIONS', 'The configured geometry produces non-finite layout coordinates.');
    }

    return {
      component,
      width: normalizedWidth,
      height: normalizedHeight,
      individualPositions: normalizedIndividualPositions,
      familyPositions: normalizedFamilyPositions,
      edges: componentEdges,
      edgePointsById: normalizedEdgePointsById,
    };
  }
}

export { KinshipGraphError };
export type {
  ComponentId,
  GraphEdgeId,
  GraphNodeId,
  IndividualId,
  KinshipFamilyOrigin,
  KinshipGraphChildEdge,
  KinshipGraphComponent,
  KinshipGraphData,
  KinshipGraphEdge,
  KinshipGraphErrorCode,
  KinshipGraphErrorDetails,
  KinshipGraphFamilyNode,
  KinshipGraphIndividual,
  KinshipGraphIndividualNode,
  KinshipGraphLayout,
  KinshipGraphLayoutComponent,
  KinshipGraphLayoutEdge,
  KinshipGraphLayoutFamily,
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
