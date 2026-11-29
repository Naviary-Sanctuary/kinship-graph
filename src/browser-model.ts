import type {
  KinshipGraphIndividual,
  KinshipGraphIndividualNode,
  KinshipGraphLayoutEdge,
  KinshipGraphLayoutFamily,
  KinshipGraphLayoutIndividual,
  KinshipGraphLayoutOptions,
} from './model.js';

export interface KinshipGraphNodeRenderContext<TIndividual extends KinshipGraphIndividual> {
  readonly element: SVGGElement;
  readonly layoutNode: KinshipGraphLayoutIndividual;
  readonly individual: TIndividual | undefined;
}

export interface KinshipGraphFamilyRenderContext {
  readonly element: SVGGElement;
  readonly layoutFamily: KinshipGraphLayoutFamily;
}

export interface KinshipGraphEdgeRenderContext {
  readonly element: SVGPathElement;
  readonly layoutEdge: KinshipGraphLayoutEdge;
}

export interface KinshipGraphNodeInteractionContext<TIndividual extends KinshipGraphIndividual> {
  readonly event: MouseEvent | KeyboardEvent | FocusEvent;
  readonly layoutNode: KinshipGraphLayoutIndividual;
  readonly individual: TIndividual | undefined;
}

export interface KinshipGraphOptions<
  TIndividual extends KinshipGraphIndividual = KinshipGraphIndividual,
> extends KinshipGraphLayoutOptions {
  readonly height?: number;
  readonly minZoom?: number;
  readonly maxZoom?: number;
  readonly zoom?: boolean;
  readonly scroll?: boolean;
  readonly initialFit?: boolean;
  readonly ariaLabel?: string;
  readonly defaultImage?: string | null;
  readonly getLabel?: (individual: TIndividual | undefined, node: KinshipGraphIndividualNode) => string;
  readonly getDescription?: (
    individual: TIndividual | undefined,
    node: KinshipGraphIndividualNode,
  ) => string | null | undefined;
  readonly getImage?: (
    individual: TIndividual | undefined,
    node: KinshipGraphIndividualNode,
  ) => string | null | undefined;
  readonly getAriaLabel?: (individual: TIndividual | undefined, node: KinshipGraphLayoutIndividual) => string;
  readonly getGenerationLabel?: (generation: number) => string;
  readonly renderNode?: (context: KinshipGraphNodeRenderContext<TIndividual>) => void;
  readonly renderFamily?: (context: KinshipGraphFamilyRenderContext) => void;
  readonly renderEdge?: (context: KinshipGraphEdgeRenderContext) => void;
  readonly onNodeActivate?: (context: KinshipGraphNodeInteractionContext<TIndividual>) => void;
  readonly onNodeFocus?: (context: KinshipGraphNodeInteractionContext<TIndividual>) => void;
}
