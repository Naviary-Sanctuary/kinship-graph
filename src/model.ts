export type IndividualId = string;
export type PairId = string;
export type GraphNodeId = string;
export type GraphEdgeId = string;
export type ComponentId = string;

export type KinshipParentRole = 'father' | 'mother';
export type KinshipPartnerRole = 'male' | 'female';
export type KinshipFamilyOrigin = 'parentage' | 'pair' | 'both';
export type KinshipIndividualResolution = 'resolved' | 'unresolved';

export interface KinshipGraphIndividualNode {
  readonly id: GraphNodeId;
  readonly kind: 'individual';
  readonly individualId: IndividualId;
  readonly resolution: KinshipIndividualResolution;
  readonly gender: 'male' | 'female' | 'unknown';
  readonly lineageDepth: number;
}

export interface KinshipGraphFamilyNode {
  readonly id: GraphNodeId;
  readonly kind: 'family';
  readonly pairIds: readonly PairId[];
  readonly origin: KinshipFamilyOrigin;
  readonly missingParentRoles: readonly KinshipParentRole[];
  readonly lineageDepth: number;
}

export type KinshipGraphNode = KinshipGraphIndividualNode | KinshipGraphFamilyNode;

export interface KinshipGraphPartnerEdge {
  readonly id: GraphEdgeId;
  readonly kind: 'partner';
  readonly sourceNodeId: GraphNodeId;
  readonly targetNodeId: GraphNodeId;
  readonly role: KinshipPartnerRole;
}

export interface KinshipGraphChildEdge {
  readonly id: GraphEdgeId;
  readonly kind: 'child';
  readonly sourceNodeId: GraphNodeId;
  readonly targetNodeId: GraphNodeId;
}

export type KinshipGraphEdge = KinshipGraphPartnerEdge | KinshipGraphChildEdge;

export interface KinshipGraphComponent {
  readonly id: ComponentId;
  readonly nodeIds: readonly GraphNodeId[];
  readonly rootNodeIds: readonly GraphNodeId[];
  readonly minLineageDepth: number;
  readonly maxLineageDepth: number;
}

/**
 * Structural mirror of `@naviary-sanctuary/kinship` schema version 1.
 * Opaque graph IDs are never parsed; presentation data joins by individualId.
 */
export interface KinshipGraphData {
  readonly schemaVersion: 1;
  readonly nodes: readonly KinshipGraphNode[];
  readonly edges: readonly KinshipGraphEdge[];
  readonly components: readonly KinshipGraphComponent[];
}

export interface KinshipGraphIndividual {
  readonly id: IndividualId;
  readonly name?: string;
  readonly description?: string | null;
  readonly image?: string | null;
}

/** Presentation-only origins for resolved individuals without biological parents. */
export interface KinshipGraphFounderGroup {
  readonly id: string;
  readonly label: string;
  readonly individualIds: readonly IndividualId[];
}

export interface KinshipGraphRenderInput<TIndividual extends KinshipGraphIndividual = KinshipGraphIndividual> {
  readonly graph: KinshipGraphData;
  readonly individuals?: readonly TIndividual[];
  readonly founderGroups?: readonly KinshipGraphFounderGroup[];
  /**
   * Stable domain ID (`individualId`), never the opaque graph node ID.
   */
  readonly focusId?: IndividualId;
  /**
   * Maximum biological parent/child hops from focus. A family junction does
   * not consume an extra hop. Requires focusId.
   */
  readonly depth?: number;
  /**
   * Includes direct partners as same-generation visual context without
   * expanding through their other relatives. Defaults to true in a
   * depth-limited focus view and requires depth.
   */
  readonly includePartners?: boolean;
  /**
   * Includes the focus individual's known siblings as same-generation visual
   * context without recursively expanding their descendants. Defaults to true
   * in a depth-limited focus view and requires depth.
   */
  readonly includeSiblings?: boolean;
}

export type KinshipGraphRelation = 'focus' | 'ancestor' | 'descendant' | 'partner' | 'sibling' | 'relative';

export interface KinshipGraphPoint {
  readonly x: number;
  readonly y: number;
}

export interface KinshipGraphLayoutIndividual {
  readonly occurrenceId: string;
  readonly node: KinshipGraphIndividualNode;
  readonly sourceComponentId: ComponentId;
  readonly relation: KinshipGraphRelation;
  /**
   * Visual generation relative to focus. This is occurrence-specific when one
   * biological individual must appear in more than one generation.
   */
  readonly generationOffset: number | null;
  readonly focused: boolean;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface KinshipGraphLayoutFamily {
  readonly occurrenceId: string;
  readonly node: KinshipGraphFamilyNode;
  readonly sourceComponentId: ComponentId;
  readonly partnerNodeIds: readonly GraphNodeId[];
  readonly childNodeIds: readonly GraphNodeId[];
  readonly x: number;
  readonly y: number;
}

export interface KinshipGraphLayoutEdge {
  readonly occurrenceId: string;
  readonly edge: KinshipGraphEdge;
  readonly sourceOccurrenceId: string;
  readonly targetOccurrenceId: string;
  readonly points: readonly KinshipGraphPoint[];
  readonly path: string;
}

export interface KinshipGraphLayoutComponent {
  readonly id: string;
  readonly sourceComponentId: ComponentId;
  readonly individualOccurrenceIds: readonly string[];
  readonly familyOccurrenceIds: readonly string[];
  readonly edgeOccurrenceIds: readonly string[];
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface KinshipGraphLayoutFounderGroup {
  readonly id: string;
  readonly label: string;
  readonly individualOccurrenceIds: readonly string[];
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly connectors: readonly {
    readonly targetOccurrenceId: string;
    readonly points: readonly KinshipGraphPoint[];
    readonly path: string;
  }[];
}

export interface KinshipGraphLayoutGenerationRow {
  /** Absolute biological generation, starting at one for founders. */
  readonly generation: number;
  readonly y: number;
}

export interface KinshipGraphLayout {
  readonly width: number;
  readonly height: number;
  readonly individuals: readonly KinshipGraphLayoutIndividual[];
  readonly families: readonly KinshipGraphLayoutFamily[];
  readonly edges: readonly KinshipGraphLayoutEdge[];
  readonly components: readonly KinshipGraphLayoutComponent[];
  readonly founderGroups?: readonly KinshipGraphLayoutFounderGroup[];
  readonly generationRows?: readonly KinshipGraphLayoutGenerationRow[];
}

export interface KinshipGraphLayoutOptions {
  readonly layoutMode?: 'pedigree' | 'generations';
  readonly nodeWidth?: number;
  readonly nodeHeight?: number;
  readonly horizontalGap?: number;
  readonly generationGap?: number;
  readonly componentGap?: number;
  readonly padding?: number;
  readonly maxVisibleNodes?: number;
  readonly maxVisibleEdges?: number;
}

export type KinshipGraphErrorCode =
  | 'INVALID_CONTAINER'
  | 'UNSUPPORTED_SCHEMA_VERSION'
  | 'INVALID_GRAPH'
  | 'DUPLICATE_NODE_ID'
  | 'DUPLICATE_EDGE_ID'
  | 'DUPLICATE_COMPONENT_ID'
  | 'DUPLICATE_INDIVIDUAL_ID'
  | 'INVALID_EDGE'
  | 'MISSING_EDGE_NODE'
  | 'INVALID_COMPONENT'
  | 'INVALID_INDIVIDUAL_DATA'
  | 'DEPTH_REQUIRES_FOCUS_ID'
  | 'FOCUS_OPTIONS_REQUIRE_FOCUS_ID'
  | 'INVALID_DEPTH'
  | 'FOCUS_NOT_FOUND'
  | 'VIEW_LIMIT_EXCEEDED'
  | 'INVALID_OPTIONS'
  | 'RENDER_IN_PROGRESS'
  | 'DESTROYED';

export type KinshipGraphErrorDetails = Readonly<Record<string, string | number | boolean>>;
