import { select, zoom, zoomIdentity, type Selection, type ZoomBehavior, type ZoomTransform } from 'd3';
import type { KinshipGraphOptions } from './browser-model.js';
import { KinshipGraphError } from './error.js';
import { KinshipGraphLayoutEngine } from './layout.js';
import type {
  KinshipGraphIndividual,
  KinshipGraphLayout,
  KinshipGraphLayoutComponent,
  KinshipGraphLayoutEdge,
  KinshipGraphLayoutFamily,
  KinshipGraphLayoutIndividual,
  KinshipGraphLayoutFounderGroup,
  KinshipGraphLayoutGenerationRow,
  KinshipGraphLayoutOptions,
  KinshipGraphRenderInput,
} from './model.js';

interface KinshipGraphRenderedIndividual<TIndividual extends KinshipGraphIndividual> {
  readonly layoutNode: KinshipGraphLayoutIndividual;
  readonly individual: TIndividual | undefined;
  readonly visualLabel: string;
  readonly description: string;
  readonly visualDescription: string;
  readonly avatarPlaceholder: string;
  readonly image: string | null;
  readonly ariaLabel: string;
  readonly clipId: string;
  readonly avatarRadius: number;
  readonly avatarY: number;
  readonly labelY: number;
  readonly descriptionY: number;
  readonly labelFontSize: number;
  readonly descriptionFontSize: number;
}

const KINSHIP_GRAPH_INSTANCE_COUNTER = Symbol.for('@naviary-sanctuary/kinship-graph/instance-counter');

export class KinshipGraph<TIndividual extends KinshipGraphIndividual = KinshipGraphIndividual> {
  static #filterZoomEvent(event: Event): boolean {
    if (event.type === 'wheel') {
      const wheelEvent = event as WheelEvent;
      return wheelEvent.ctrlKey || wheelEvent.metaKey;
    }
    if (event.type === 'mousedown') return (event as MouseEvent).button === 0;
    return true;
  }

  #container: HTMLElement | null;
  #options: Readonly<KinshipGraphOptions<TIndividual>> | null;
  readonly #height: number;
  readonly #minZoom: number;
  #fitMinScale: number;
  readonly #maxZoom: number;
  readonly #zoomEnabled: boolean;
  readonly #scrollEnabled: boolean;
  readonly #initialFit: boolean;
  readonly #instanceId: number;
  #svg: Selection<SVGSVGElement, unknown, null, undefined> | null;
  #scrollContainer: Selection<HTMLDivElement, unknown, null, undefined> | null = null;
  #scrollSurface: Selection<HTMLDivElement, unknown, null, undefined> | null = null;
  #transform: ZoomTransform = zoomIdentity;
  #viewport: Selection<SVGGElement, unknown, null, undefined> | null;
  #generationLayer: Selection<SVGGElement, unknown, null, undefined> | null;
  #originLayer: Selection<SVGGElement, unknown, null, undefined> | null;
  #edgeLayer: Selection<SVGGElement, unknown, null, undefined> | null;
  #familyLayer: Selection<SVGGElement, unknown, null, undefined> | null;
  #nodeLayer: Selection<SVGGElement, unknown, null, undefined> | null;
  #defs: Selection<SVGDefsElement, unknown, null, undefined> | null;
  #description: Selection<SVGDescElement, unknown, null, undefined> | null;
  #zoomBehavior: ZoomBehavior<SVGSVGElement, unknown> | null;
  #layout: KinshipGraphLayout | null = null;
  #renderedIndividuals: readonly KinshipGraphRenderedIndividual<TIndividual>[] = [];
  #resizeObserver: ResizeObserver | null = null;
  #rovingOccurrenceId: string | null = null;
  #viewportFitted = false;
  #rendering = false;
  #destroyed = false;

  static layout<TData extends KinshipGraphIndividual>(
    input: KinshipGraphRenderInput<TData>,
    options: KinshipGraphLayoutOptions = {},
  ): KinshipGraphLayout {
    return new KinshipGraphLayoutEngine<TData>(options).layout(input);
  }

  constructor(container: HTMLElement | string, options: KinshipGraphOptions<TIndividual> = {}) {
    if (typeof document === 'undefined') {
      throw new KinshipGraphError(
        'INVALID_CONTAINER',
        'KinshipGraph rendering requires a browser document. Use KinshipGraphLayoutEngine from the /layout entrypoint during SSR.',
      );
    }
    if (typeof options !== 'object' || options === null || Array.isArray(options)) {
      throw new KinshipGraphError('INVALID_OPTIONS', 'options must be an object when supplied.');
    }

    let resolvedContainer: HTMLElement | null;
    try {
      resolvedContainer = typeof container === 'string' ? document.querySelector<HTMLElement>(container) : container;
    } catch {
      throw new KinshipGraphError('INVALID_CONTAINER', 'The graph container selector is invalid.');
    }
    if (
      !resolvedContainer ||
      resolvedContainer.nodeType !== 1 ||
      resolvedContainer.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
      typeof resolvedContainer.getBoundingClientRect !== 'function'
    ) {
      throw new KinshipGraphError('INVALID_CONTAINER', 'The graph container must be an existing HTML element.');
    }

    const height = options.height ?? 640;
    const minZoom = options.minZoom ?? 0.2;
    const maxZoom = options.maxZoom ?? 4;
    const ariaLabel = options.ariaLabel ?? 'Kinship pedigree graph';
    if (
      ![height, minZoom, maxZoom].every((value) => Number.isFinite(value) && value > 0 && value <= 1_000_000) ||
      maxZoom < minZoom
    ) {
      throw new KinshipGraphError(
        'INVALID_OPTIONS',
        'height and zoom limits must be positive finite values at most 1,000,000, with maxZoom at least minZoom.',
      );
    }
    if (typeof ariaLabel !== 'string' || ariaLabel.trim().length === 0) {
      throw new KinshipGraphError('INVALID_OPTIONS', 'ariaLabel must be a non-empty string.', {
        option: 'ariaLabel',
      });
    }
    [
      ['zoom', options.zoom],
      ['scroll', options.scroll],
      ['initialFit', options.initialFit],
    ].forEach(([name, value]) => {
      if (value !== undefined && typeof value !== 'boolean') {
        throw new KinshipGraphError('INVALID_OPTIONS', `${String(name)} must be a boolean when supplied.`, {
          option: String(name),
        });
      }
    });
    if (
      options.defaultImage !== undefined &&
      options.defaultImage !== null &&
      (typeof options.defaultImage !== 'string' || options.defaultImage.trim().length === 0)
    ) {
      throw new KinshipGraphError('INVALID_OPTIONS', 'defaultImage must be a non-empty string or null when supplied.', {
        option: 'defaultImage',
      });
    }
    [
      ['getLabel', options.getLabel],
      ['getDescription', options.getDescription],
      ['getImage', options.getImage],
      ['getAriaLabel', options.getAriaLabel],
      ['getGenerationLabel', options.getGenerationLabel],
      ['renderNode', options.renderNode],
      ['renderFamily', options.renderFamily],
      ['renderEdge', options.renderEdge],
      ['onNodeActivate', options.onNodeActivate],
      ['onNodeFocus', options.onNodeFocus],
    ].forEach(([name, value]) => {
      if (value !== undefined && typeof value !== 'function') {
        throw new KinshipGraphError('INVALID_OPTIONS', `${String(name)} must be a function when supplied.`, {
          option: String(name),
        });
      }
    });
    const resolvedOptions = Object.freeze({ ...options });
    new KinshipGraphLayoutEngine<TIndividual>(resolvedOptions as KinshipGraphLayoutOptions);

    this.#container = resolvedContainer;
    this.#options = resolvedOptions;
    this.#height = height;
    this.#minZoom = minZoom;
    this.#fitMinScale = minZoom;
    this.#maxZoom = maxZoom;
    this.#zoomEnabled = options.zoom ?? true;
    this.#scrollEnabled = options.scroll ?? false;
    this.#initialFit = options.initialFit ?? true;
    const ownerDocument = resolvedContainer.ownerDocument as Document & { [key: symbol]: unknown };
    const previousInstanceId = ownerDocument[KINSHIP_GRAPH_INSTANCE_COUNTER];
    const instanceId =
      typeof previousInstanceId === 'number' && Number.isSafeInteger(previousInstanceId) && previousInstanceId > 0
        ? previousInstanceId + 1
        : 1;
    ownerDocument[KINSHIP_GRAPH_INSTANCE_COUNTER] = instanceId;
    this.#instanceId = instanceId;

    const descriptionId = `kinship-graph-${this.#instanceId}-description`;
    if (this.#scrollEnabled) {
      this.#scrollContainer = select(resolvedContainer)
        .append('div')
        .attr('class', 'kinship-graph__scroll-container')
        .attr('role', 'region')
        .attr('aria-label', ariaLabel)
        .attr('tabindex', 0)
        .style('width', '100%')
        .style('height', `${height}px`)
        .style('overflow', 'auto')
        .style('scrollbar-gutter', 'stable')
        .style('overscroll-behavior', 'contain')
        .on('scroll.kinship-graph', () => this.#handleScroll())
        .on(
          'wheel.kinship-graph',
          (event: WheelEvent) => {
            if (!event.shiftKey || event.ctrlKey || event.metaKey || event.deltaX !== 0) return;
            const element = this.#scrollContainer?.node();
            if (!element) return;
            event.preventDefault();
            const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientWidth : 1;
            element.scrollLeft += event.deltaY * unit;
          },
          { passive: false },
        );
      this.#scrollSurface = this.#scrollContainer
        .append('div')
        .attr('class', 'kinship-graph__scroll-surface')
        .style('position', 'relative');
    }
    const svg = select(this.#scrollSurface?.node() ?? resolvedContainer)
      .append('svg')
      .attr('id', `kinship-graph-${this.#instanceId}`)
      .attr('class', 'kinship-graph')
      .attr('data-kinship-graph-instance', String(this.#instanceId))
      .attr('width', '100%')
      .attr('height', height)
      .attr('role', 'group')
      .attr('aria-label', ariaLabel)
      .attr('aria-describedby', descriptionId)
      .attr('tabindex', -1)
      .style('display', 'block')
      .style('background', 'var(--kinship-graph-background, #eef7f3)')
      .style('touch-action', this.#zoomEnabled ? 'none' : 'auto');
    if (this.#scrollEnabled) svg.style('position', 'sticky').style('top', '0').style('left', '0');
    this.#description = svg
      .append<SVGDescElement>('desc')
      .attr('id', descriptionId)
      .text('No pedigree data has been rendered.');
    this.#defs = svg.append('defs');
    this.#viewport = svg.append('g').attr('class', 'kinship-graph__viewport');
    this.#generationLayer = this.#viewport.append('g').attr('class', 'kinship-graph__generations');
    this.#originLayer = this.#viewport.append('g').attr('class', 'kinship-graph__origins');
    this.#edgeLayer = this.#viewport.append('g').attr('class', 'kinship-graph__edges').attr('aria-hidden', 'true');
    this.#familyLayer = this.#viewport.append('g').attr('class', 'kinship-graph__families').attr('aria-hidden', 'true');
    this.#nodeLayer = this.#viewport.append('g').attr('class', 'kinship-graph__nodes');
    this.#svg = svg;

    const ownerWindow = resolvedContainer.ownerDocument.defaultView;
    const zoomBehavior = zoom<SVGSVGElement, unknown>()
      .scaleExtent([minZoom, maxZoom])
      .clickDistance(4)
      .duration(ownerWindow?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 180)
      .filter(KinshipGraph.#filterZoomEvent)
      .on('zoom.kinship-graph', (event: { readonly sourceEvent?: Event | null; readonly transform: ZoomTransform }) => {
        if (event.sourceEvent) this.#viewportFitted = false;
        this.#applyTransform(event.transform);
      });
    this.#zoomBehavior = zoomBehavior;
    if (this.#zoomEnabled) svg.call(zoomBehavior);
    this.#syncViewport();

    const ResizeObserverConstructor = ownerWindow?.ResizeObserver;
    if (ResizeObserverConstructor) {
      this.#resizeObserver = new ResizeObserverConstructor(() => {
        this.#syncViewport();
        if (this.#layout && this.#viewportFitted && !this.#rendering) this.#fitViewport();
      });
      this.#resizeObserver.observe(resolvedContainer);
    }
  }

  render(input: KinshipGraphRenderInput<TIndividual>): KinshipGraphLayout {
    this.#assertActive();
    if (this.#rendering) {
      throw new KinshipGraphError('RENDER_IN_PROGRESS', 'This KinshipGraph instance is already rendering.');
    }
    this.#rendering = true;

    try {
      const options = this.#options;
      const nodeLayer = this.#nodeLayer;
      const edgeLayer = this.#edgeLayer;
      const familyLayer = this.#familyLayer;
      if (!options || !nodeLayer || !edgeLayer || !familyLayer || !this.#description) {
        throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
      }

      const layout = KinshipGraph.layout(input, options as KinshipGraphLayoutOptions);
      this.#assertActive();
      const generationLabels = new Map(
        (layout.generationRows ?? []).map(({ generation }) => {
          const label = options.getGenerationLabel?.(generation) ?? `Generation ${generation}`;
          if (typeof label !== 'string') {
            throw new KinshipGraphError('INVALID_OPTIONS', 'getGenerationLabel must return a string.');
          }
          return [generation, label] as const;
        }),
      );
      this.#assertActive();
      const suppliedIndividuals = input.individuals;
      if (suppliedIndividuals !== undefined && !Array.isArray(suppliedIndividuals)) {
        throw new KinshipGraphError('INVALID_INDIVIDUAL_DATA', 'individuals must be an array when supplied.');
      }
      const individualById = new Map<string, TIndividual>();
      Array.from(suppliedIndividuals?.entries() ?? []).forEach(([index, individual]) => {
        const id = (individual as { readonly id?: unknown } | null)?.id;
        if (
          typeof individual !== 'object' ||
          individual === null ||
          typeof id !== 'string' ||
          id.length === 0 ||
          id.trim() !== id
        ) {
          throw new KinshipGraphError(
            'INVALID_INDIVIDUAL_DATA',
            'Every presentation individual must exist and have a non-empty, unpadded string ID.',
            { index },
          );
        }
        if (individualById.has(id)) {
          throw new KinshipGraphError('INVALID_INDIVIDUAL_DATA', `Duplicate presentation individual ID: ${id}.`, {
            individualId: id,
          });
        }
        individualById.set(id, individual);
      });

      const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
      const defaultImage =
        typeof options.defaultImage === 'string' && options.defaultImage.trim().length > 0
          ? options.defaultImage
          : null;
      const renderedIndividuals = layout.individuals
        .map((layoutNode, index) => {
          const individual = individualById.get(layoutNode.node.individualId);
          const customLabel = options.getLabel?.(individual, layoutNode.node);
          const labelCandidate =
            typeof customLabel === 'string' && customLabel.trim().length > 0
              ? customLabel
              : typeof individual?.name === 'string' && individual.name.trim().length > 0
                ? individual.name
                : layoutNode.node.individualId;
          const customDescription = options.getDescription?.(individual, layoutNode.node);
          const descriptionCandidate =
            customDescription === undefined
              ? (individual?.description ??
                (layoutNode.node.resolution === 'unresolved' ? 'Unresolved individual' : ''))
              : customDescription;
          const description =
            typeof descriptionCandidate === 'string' && descriptionCandidate.trim().length > 0
              ? descriptionCandidate
              : '';
          const customImage = options.getImage?.(individual, layoutNode.node);
          const imageCandidate = customImage === undefined ? individual?.image : customImage;
          const image =
            typeof imageCandidate === 'string' && imageCandidate.trim().length > 0 ? imageCandidate : defaultImage;
          const labelCharacters = Array.from(segmenter.segment(labelCandidate), ({ segment }) => segment);
          const descriptionCharacters = Array.from(segmenter.segment(description), ({ segment }) => segment);
          const maximumLabelCharacters = Math.max(3, Math.floor(layoutNode.width / 8));
          const maximumDescriptionCharacters = Math.max(3, Math.floor(layoutNode.width / 6.5));
          const avatarRadius = Math.max(0.1, Math.min(48, layoutNode.width * 0.32, layoutNode.height * 0.25));
          const avatarY = 0;
          const labelFontSize = Math.max(0.1, Math.min(15, layoutNode.width / 6, layoutNode.height / 8));
          const descriptionFontSize = Math.max(0.1, Math.min(12, layoutNode.width / 7.5, layoutNode.height / 10));
          const labelY = Math.min(layoutNode.height / 2 - descriptionFontSize - 4, avatarY + avatarRadius + 20);
          const descriptionY = Math.min(layoutNode.height / 2 - 3, labelY + descriptionFontSize + 5);
          const focusText =
            layoutNode.relation === 'relative'
              ? ''
              : `, ${layoutNode.relation}${
                  layoutNode.generationOffset === null ? '' : `, generation ${layoutNode.generationOffset}`
                }`;
          const defaultAriaLabel = `${labelCandidate}${description ? `, ${description}` : ''}${focusText}${
            layoutNode.node.resolution === 'unresolved' ? ', unresolved' : ''
          }`;
          const customAriaLabel = options.getAriaLabel?.(individual, layoutNode);
          return {
            layoutNode,
            individual,
            visualLabel:
              labelCharacters.length > maximumLabelCharacters
                ? `${labelCharacters.slice(0, maximumLabelCharacters - 1).join('')}…`
                : labelCandidate,
            description,
            visualDescription:
              descriptionCharacters.length > maximumDescriptionCharacters
                ? `${descriptionCharacters.slice(0, maximumDescriptionCharacters - 1).join('')}…`
                : description,
            avatarPlaceholder: labelCharacters[0]?.toUpperCase() ?? '•',
            image,
            ariaLabel:
              typeof customAriaLabel === 'string' && customAriaLabel.trim().length > 0
                ? customAriaLabel
                : defaultAriaLabel,
            clipId: `kinship-graph-${this.#instanceId}-avatar-${index + 1}`,
            avatarRadius,
            avatarY,
            labelY,
            descriptionY,
            labelFontSize,
            descriptionFontSize,
          };
        })
        .sort(
          (left, right) =>
            left.layoutNode.y - right.layoutNode.y ||
            left.layoutNode.x - right.layoutNode.x ||
            (left.layoutNode.node.id < right.layoutNode.node.id
              ? -1
              : left.layoutNode.node.id > right.layoutNode.node.id
                ? 1
                : 0),
        );
      this.#assertActive();

      const currentOccurrenceIds = new Set(renderedIndividuals.map(({ layoutNode }) => layoutNode.occurrenceId));
      const nextRovingOccurrenceId =
        renderedIndividuals.find(({ layoutNode }) => layoutNode.focused)?.layoutNode.occurrenceId ??
        (this.#rovingOccurrenceId && currentOccurrenceIds.has(this.#rovingOccurrenceId)
          ? this.#rovingOccurrenceId
          : null) ??
        renderedIndividuals[0]?.layoutNode.occurrenceId ??
        null;

      this.#layout = layout;
      this.#renderedIndividuals = renderedIndividuals;
      this.#rovingOccurrenceId = nextRovingOccurrenceId;
      const uniqueIndividualCount = new Set(layout.individuals.map(({ node }) => node.individualId)).size;
      this.#description.text(
        `${uniqueIndividualCount} individuals, ${layout.families.length} families, ${layout.components.length} components.`,
      );
      this.#renderStructure(layout, generationLabels);
      this.#renderEdges(layout.edges);
      this.#renderFamilies(layout.families);
      this.#renderNodes(renderedIndividuals);

      if (options.renderEdge) {
        edgeLayer
          .selectAll<SVGPathElement, KinshipGraphLayoutEdge>('path.kinship-graph__edge')
          .each((layoutEdge, index, nodes) => {
            const element = nodes[index];
            if (element) options.renderEdge?.({ element, layoutEdge });
          });
      }
      if (options.renderFamily) {
        familyLayer
          .selectAll<SVGGElement, KinshipGraphLayoutFamily>('g.kinship-graph__family')
          .each((layoutFamily, index, nodes) => {
            const element = nodes[index];
            if (element) options.renderFamily?.({ element, layoutFamily });
          });
      }
      if (options.renderNode) {
        nodeLayer
          .selectAll<SVGGElement, KinshipGraphRenderedIndividual<TIndividual>>('g.kinship-graph__node')
          .each((rendered, index, nodes) => {
            const element = nodes[index];
            if (element) {
              options.renderNode?.({
                element,
                layoutNode: rendered.layoutNode,
                individual: rendered.individual,
              });
            }
          });
      }

      this.#assertActive();
      this.#syncViewport();
      if (this.#initialFit) {
        this.#fitViewport();
      } else {
        this.#viewportFitted = false;
      }
      return layout;
    } finally {
      this.#rendering = false;
    }
  }

  getLayout(): KinshipGraphLayout | null {
    return this.#layout;
  }

  fit(options: { readonly minScale?: number } = {}): void {
    this.#assertActive();
    if (this.#rendering) {
      throw new KinshipGraphError('RENDER_IN_PROGRESS', 'This KinshipGraph instance is already rendering.');
    }
    if (typeof options !== 'object' || options === null || Array.isArray(options)) {
      throw new KinshipGraphError('INVALID_OPTIONS', 'fit options must be an object when supplied.');
    }
    const minScale = options.minScale === undefined ? this.#minZoom : options.minScale;
    if (!Number.isFinite(minScale) || minScale < this.#minZoom || minScale > this.#maxZoom) {
      throw new KinshipGraphError('INVALID_OPTIONS', 'fit minScale must be a finite number within the zoom limits.', {
        option: 'minScale',
      });
    }
    this.#fitMinScale = minScale;
    this.#syncViewport();
    this.#fitViewport();
  }

  zoomBy(factor: number): void {
    this.#assertActive();
    if (this.#rendering) {
      throw new KinshipGraphError('RENDER_IN_PROGRESS', 'This KinshipGraph instance is already rendering.');
    }
    if (!Number.isFinite(factor) || factor <= 0) {
      throw new KinshipGraphError('INVALID_OPTIONS', 'zoomBy factor must be a finite number greater than zero.');
    }
    if (!this.#zoomEnabled) return;
    const svg = this.#svg;
    const zoomBehavior = this.#zoomBehavior;
    if (!svg || !zoomBehavior) {
      throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
    }
    svg.call(zoomBehavior.scaleBy, factor);
    this.#viewportFitted = false;
  }

  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    this.#zoomBehavior?.on('.kinship-graph', null);
    this.#svg?.interrupt().on('.zoom', null).on('.kinship-graph', null);
    this.#svg?.selectAll<SVGElement, unknown>('*').interrupt().on('.kinship-graph', null).datum(null);
    this.#svg?.datum(null).remove();
    this.#scrollContainer?.on('.kinship-graph', null).remove();
    this.#layout = null;
    this.#renderedIndividuals = [];
    this.#rovingOccurrenceId = null;
    this.#container = null;
    this.#options = null;
    this.#svg = null;
    this.#scrollContainer = null;
    this.#scrollSurface = null;
    this.#viewport = null;
    this.#generationLayer = null;
    this.#originLayer = null;
    this.#edgeLayer = null;
    this.#familyLayer = null;
    this.#nodeLayer = null;
    this.#defs = null;
    this.#description = null;
    this.#zoomBehavior = null;
  }

  #renderStructure(layout: KinshipGraphLayout, generationLabels: ReadonlyMap<number, string>): void {
    const generationLayer = this.#generationLayer;
    const originLayer = this.#originLayer;
    if (!generationLayer || !originLayer) {
      throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
    }
    generationLayer
      .selectAll<SVGRectElement, KinshipGraphLayoutComponent>('rect.kinship-graph__component')
      .data(this.#options?.layoutMode === 'generations' ? layout.components : [], ({ id }) => id)
      .join('rect')
      .attr('class', 'kinship-graph__component')
      .attr('data-component-id', ({ sourceComponentId }) => sourceComponentId)
      .attr('x', ({ x }) => x)
      .attr('y', ({ y }) => y)
      .attr('width', ({ width }) => width)
      .attr('height', ({ height }) => height)
      .attr('rx', 16)
      .attr('fill', 'var(--kinship-graph-component-fill, #f8fbf9)')
      .attr('stroke', 'var(--kinship-graph-component-stroke, #dce6e2)')
      .attr('stroke-width', 1)
      .attr('vector-effect', 'non-scaling-stroke')
      .attr('aria-hidden', 'true')
      .attr('pointer-events', 'none')
      .lower();
    const rows = generationLayer
      .selectAll<SVGGElement, KinshipGraphLayoutGenerationRow>('g.kinship-graph__generation')
      .data(layout.generationRows ?? [], ({ generation }) => generation)
      .join((enter) => {
        const row = enter.append('g').attr('class', 'kinship-graph__generation');
        row.append('line').attr('aria-hidden', 'true');
        row.append('text');
        return row;
      })
      .attr('data-generation', ({ generation }) => generation)
      .attr('transform', ({ y }) => `translate(0 ${y})`)
      .attr('pointer-events', 'none')
      .order();
    rows
      .select('line')
      .attr('x1', 96)
      .attr('x2', Math.max(96, layout.width - 24))
      .attr('stroke', 'var(--kinship-graph-generation-line, #dce6e2)')
      .attr('stroke-width', 1)
      .attr('stroke-dasharray', '2 6')
      .attr('vector-effect', 'non-scaling-stroke');
    rows
      .select('text')
      .attr('x', 24)
      .attr('dominant-baseline', 'middle')
      .attr('font-family', 'var(--kinship-graph-font, ui-sans-serif, system-ui, sans-serif)')
      .attr('font-size', 13)
      .attr('font-weight', 600)
      .attr('fill', 'var(--kinship-graph-muted-text, #65756f)')
      .text(({ generation }) => generationLabels.get(generation) ?? '');

    const groups = originLayer
      .selectAll<SVGGElement, KinshipGraphLayoutFounderGroup>('g.kinship-graph__origin')
      .data(layout.founderGroups ?? [], ({ id }) => id)
      .join((enter) => {
        const group = enter.append('g').attr('class', 'kinship-graph__origin');
        group.append('g').attr('class', 'kinship-graph__origin-connectors').attr('aria-hidden', 'true');
        group.append('rect').attr('aria-hidden', 'true');
        group.append('text').attr('aria-hidden', 'true');
        group.append('title');
        return group;
      })
      .attr('data-origin-id', ({ id }) => id)
      .attr('role', 'group')
      .attr('aria-label', ({ label, individualOccurrenceIds }) => `${label} (${individualOccurrenceIds.length})`)
      .attr('pointer-events', 'none')
      .order();
    groups.select('title').text(({ label }) => label);
    groups
      .select('rect')
      .attr('x', ({ x, width }) => x - width / 2)
      .attr('y', ({ y, height }) => y - height / 2)
      .attr('width', ({ width }) => width)
      .attr('height', ({ height }) => height)
      .attr('rx', 20)
      .attr('fill', 'var(--kinship-graph-origin-fill, #eaf4ef)')
      .attr('stroke', 'var(--kinship-graph-origin-stroke, #9fb9ad)')
      .attr('stroke-width', 1)
      .attr('vector-effect', 'non-scaling-stroke');
    groups
      .select('text')
      .attr('x', ({ x }) => x)
      .attr('y', ({ y }) => y)
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'middle')
      .attr('font-family', 'var(--kinship-graph-font, ui-sans-serif, system-ui, sans-serif)')
      .attr('font-size', 50)
      .attr('font-weight', 700)
      .attr('fill', 'var(--kinship-graph-origin-text, #245844)')
      .text(({ label, width }) => {
        const characters = Array.from(label);
        const maximum = Math.max(3, Math.floor((width - 48) / 50));
        return characters.length > maximum ? `${characters.slice(0, maximum - 1).join('')}…` : label;
      });
    groups
      .select<SVGGElement>('g.kinship-graph__origin-connectors')
      .selectAll<SVGPathElement, KinshipGraphLayoutFounderGroup['connectors'][number]>('path')
      .data(
        ({ connectors }) => connectors,
        ({ targetOccurrenceId }) => targetOccurrenceId,
      )
      .join('path')
      .attr('class', 'kinship-graph__origin-connector')
      .attr('d', ({ path }) => path)
      .attr('fill', 'none')
      .attr('stroke', 'var(--kinship-graph-origin-line, #9fb9ad)')
      .attr('stroke-dasharray', '5 5')
      .attr('stroke-linecap', 'round')
      .attr('stroke-width', 1.5)
      .attr('vector-effect', 'non-scaling-stroke');
  }

  #renderEdges(layoutEdges: readonly KinshipGraphLayoutEdge[]): void {
    const edgeLayer = this.#edgeLayer;
    if (!edgeLayer) throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
    edgeLayer
      .selectAll<SVGPathElement, KinshipGraphLayoutEdge>('path.kinship-graph__edge')
      .data(layoutEdges, ({ occurrenceId }) => occurrenceId)
      .join('path')
      .attr('class', ({ edge }) => `kinship-graph__edge kinship-graph__edge--${edge.kind}`)
      .attr('d', ({ path }) => path)
      .attr('fill', 'none')
      .attr('stroke', ({ edge }) =>
        edge.kind === 'partner'
          ? 'var(--kinship-graph-partner-line, var(--kinship-graph-line, #607970))'
          : 'var(--kinship-graph-child-line, var(--kinship-graph-line, #607970))',
      )
      .attr('stroke-width', 'var(--kinship-graph-line-width, 2.5)')
      .attr('stroke-linecap', 'round')
      .attr('stroke-linejoin', 'round')
      .attr('vector-effect', 'non-scaling-stroke')
      .attr('aria-hidden', 'true')
      .attr('style', null)
      .order();
  }

  #renderFamilies(layoutFamilies: readonly KinshipGraphLayoutFamily[]): void {
    const familyLayer = this.#familyLayer;
    if (!familyLayer) throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
    const families = familyLayer
      .selectAll<SVGGElement, KinshipGraphLayoutFamily>('g.kinship-graph__family')
      .data(layoutFamilies, ({ occurrenceId }) => occurrenceId)
      .join('g')
      .attr('class', 'kinship-graph__family')
      .attr('transform', ({ x, y }) => `translate(${x} ${y})`)
      .order();
    families
      .selectAll<SVGCircleElement, KinshipGraphLayoutFamily>('circle.kinship-graph__junction')
      .data((family) => (this.#options?.layoutMode === 'generations' ? [family] : []))
      .join('circle')
      .attr('class', 'kinship-graph__junction')
      .attr('r', 4)
      .attr('fill', 'var(--kinship-graph-line, #607970)')
      .attr('stroke', 'var(--kinship-graph-background, #eef7f3)')
      .attr('stroke-width', 1)
      .attr('vector-effect', 'non-scaling-stroke');
  }

  #renderNodes(renderedIndividuals: readonly KinshipGraphRenderedIndividual<TIndividual>[]): void {
    const defs = this.#defs;
    const nodeLayer = this.#nodeLayer;
    const options = this.#options;
    if (!defs || !nodeLayer || !options) {
      throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
    }
    const clips = defs
      .selectAll<SVGClipPathElement, KinshipGraphRenderedIndividual<TIndividual>>('clipPath.kinship-graph__image-clip')
      .data(renderedIndividuals, ({ layoutNode }) => layoutNode.occurrenceId)
      .join((enter) => {
        const clip = enter.append('clipPath').attr('class', 'kinship-graph__image-clip');
        clip.append('circle');
        return clip;
      })
      .attr('id', ({ clipId }) => clipId)
      .attr('clipPathUnits', 'userSpaceOnUse');
    clips
      .select('circle')
      .attr('cy', ({ avatarY }) => avatarY)
      .attr('r', ({ avatarRadius }) => avatarRadius);

    const selection = nodeLayer
      .selectAll<SVGGElement, KinshipGraphRenderedIndividual<TIndividual>>('g.kinship-graph__node')
      .data(renderedIndividuals, ({ layoutNode }) => layoutNode.occurrenceId)
      .join((enter) => {
        const group = enter.append('g').attr('class', 'kinship-graph__node');
        group.append('circle').attr('class', 'kinship-graph__focus-ring').attr('aria-hidden', 'true');
        group
          .append('circle')
          .attr('class', 'kinship-graph__node-card kinship-graph__portrait-frame')
          .attr('aria-hidden', 'true');
        group.append('circle').attr('class', 'kinship-graph__avatar-background').attr('aria-hidden', 'true');
        group.append('text').attr('class', 'kinship-graph__avatar-placeholder').attr('aria-hidden', 'true');
        group.append('image').attr('class', 'kinship-graph__avatar').attr('aria-hidden', 'true');
        group.append('text').attr('class', 'kinship-graph__node-label').attr('aria-hidden', 'true');
        group.append('text').attr('class', 'kinship-graph__node-description').attr('aria-hidden', 'true');
        return group;
      })
      .attr(
        'class',
        ({ layoutNode }) =>
          `kinship-graph__node kinship-graph__node--${layoutNode.node.resolution} kinship-graph__node--${layoutNode.relation}${
            layoutNode.focused ? ' kinship-graph__node--focused' : ''
          }`,
      )
      .attr('transform', ({ layoutNode }) => `translate(${layoutNode.x} ${layoutNode.y})`)
      .attr('data-individual-id', ({ layoutNode }) => layoutNode.node.individualId)
      .attr('data-occurrence-id', ({ layoutNode }) => layoutNode.occurrenceId)
      .attr('data-relation', ({ layoutNode }) => layoutNode.relation)
      .attr('role', options.onNodeActivate ? 'button' : 'group')
      .attr('aria-label', ({ ariaLabel }) => ariaLabel)
      .attr('tabindex', ({ layoutNode }) => (layoutNode.occurrenceId === this.#rovingOccurrenceId ? 0 : -1))
      .attr('font-family', 'var(--kinship-graph-font, ui-sans-serif, system-ui, sans-serif)')
      .attr('text-anchor', 'middle')
      .attr('style', null)
      .style('cursor', options.onNodeActivate ? 'pointer' : 'default')
      .on('click.kinship-graph', (event: MouseEvent, rendered) => {
        if (this.#rendering) return;
        this.#setRovingNode(rendered.layoutNode.occurrenceId);
        options.onNodeActivate?.({
          event,
          layoutNode: rendered.layoutNode,
          individual: rendered.individual,
        });
      })
      .on('keydown.kinship-graph', (event: KeyboardEvent, rendered) => this.#handleNodeKeydown(event, rendered))
      .on('focus.kinship-graph', (event: FocusEvent, rendered) => {
        this.#setRovingNode(rendered.layoutNode.occurrenceId);
        if (this.#scrollEnabled) this.#revealNode(rendered.layoutNode);
        select(event.currentTarget as SVGGElement)
          .select<SVGCircleElement>('circle.kinship-graph__focus-ring')
          .attr('opacity', 1)
          .attr('stroke-width', 4);
        if (!this.#rendering) {
          options.onNodeFocus?.({
            event,
            layoutNode: rendered.layoutNode,
            individual: rendered.individual,
          });
        }
      })
      .on('blur.kinship-graph', (event: FocusEvent, rendered) => {
        select(event.currentTarget as SVGGElement)
          .select<SVGCircleElement>('circle.kinship-graph__focus-ring')
          .attr('opacity', rendered.layoutNode.focused ? 1 : 0)
          .attr('stroke-width', rendered.layoutNode.focused ? 3 : 0);
      });

    selection
      .select<SVGCircleElement>('circle.kinship-graph__focus-ring')
      .attr('cy', ({ avatarY }) => avatarY)
      .attr('r', ({ avatarRadius }) => avatarRadius + 9)
      .attr('fill', 'none')
      .attr('stroke', 'var(--kinship-graph-focus, #d65b35)')
      .attr('stroke-width', ({ layoutNode }, index, nodes) =>
        nodes[index]?.parentElement?.matches(':focus') ? 4 : layoutNode.focused ? 3 : 0,
      )
      .attr('vector-effect', 'non-scaling-stroke')
      .attr('opacity', ({ layoutNode }, index, nodes) =>
        layoutNode.focused || nodes[index]?.parentElement?.matches(':focus') ? 1 : 0,
      );
    selection
      .select<SVGCircleElement>('circle.kinship-graph__portrait-frame')
      .attr('cy', ({ avatarY }) => avatarY)
      .attr('r', ({ avatarRadius }) => avatarRadius + 5)
      .attr('fill', 'var(--kinship-graph-node-fill, #ffffff)')
      .attr('stroke', 'var(--kinship-graph-node-stroke, #cbd9d4)')
      .attr('stroke-width', 1.5)
      .attr('vector-effect', 'non-scaling-stroke')
      .attr('stroke-dasharray', ({ layoutNode }) => (layoutNode.node.resolution === 'unresolved' ? '6 4' : null));
    selection
      .select<SVGCircleElement>('circle.kinship-graph__avatar-background')
      .attr('cy', ({ avatarY }) => avatarY)
      .attr('r', ({ avatarRadius }) => avatarRadius)
      .attr('fill', ({ layoutNode }) =>
        layoutNode.node.gender === 'male'
          ? 'var(--kinship-graph-male, #ddecf7)'
          : layoutNode.node.gender === 'female'
            ? 'var(--kinship-graph-female, #f2e1ee)'
            : 'var(--kinship-graph-unknown, #e6ece9)',
      );
    selection
      .select<SVGTextElement>('text.kinship-graph__avatar-placeholder')
      .attr('y', ({ avatarY, avatarRadius }) => avatarY + avatarRadius * 0.12)
      .attr('dominant-baseline', 'middle')
      .attr('font-size', ({ avatarRadius }) => avatarRadius * 0.72)
      .attr('font-weight', 700)
      .attr('fill', 'var(--kinship-graph-muted-text, #5a6c66)')
      .text(({ avatarPlaceholder }) => avatarPlaceholder);
    selection
      .select<SVGImageElement>('image.kinship-graph__avatar')
      .attr('x', ({ avatarRadius }) => -avatarRadius)
      .attr('y', ({ avatarY, avatarRadius }) => avatarY - avatarRadius)
      .attr('width', ({ avatarRadius }) => avatarRadius * 2)
      .attr('height', ({ avatarRadius }) => avatarRadius * 2)
      .attr('preserveAspectRatio', 'xMidYMid slice')
      .attr('clip-path', ({ clipId }) => `url(#${clipId})`)
      .attr('href', ({ image }) => image)
      .attr('display', ({ image }) => (image ? null : 'none'))
      .attr('data-fallback-attempted', 'false')
      .on('error.kinship-graph', (event: Event) => {
        const element = event.currentTarget as SVGImageElement;
        const fallback =
          typeof options.defaultImage === 'string' && options.defaultImage.trim().length > 0
            ? options.defaultImage
            : null;
        if (
          fallback &&
          element.getAttribute('data-fallback-attempted') !== 'true' &&
          element.getAttribute('href') !== fallback
        ) {
          element.setAttribute('data-fallback-attempted', 'true');
          element.setAttribute('href', fallback);
          return;
        }
        element.setAttribute('display', 'none');
      });
    selection
      .select<SVGTextElement>('text.kinship-graph__node-label')
      .attr('y', ({ labelY }) => labelY)
      .attr('font-size', ({ labelFontSize }) => labelFontSize)
      .attr('font-weight', 700)
      .attr('fill', 'var(--kinship-graph-text, #18302a)')
      .text(({ visualLabel }) => visualLabel);
    selection
      .select<SVGTextElement>('text.kinship-graph__node-description')
      .attr('y', ({ descriptionY }) => descriptionY)
      .attr('font-size', ({ descriptionFontSize }) => descriptionFontSize)
      .attr('fill', 'var(--kinship-graph-muted-text, #65756f)')
      .text(({ visualDescription }) => visualDescription);
    selection.order();
  }

  #handleNodeKeydown(event: KeyboardEvent, rendered: KinshipGraphRenderedIndividual<TIndividual>): void {
    if (this.#rendering) return;
    if (event.key === 'Enter' || event.key === ' ') {
      const onNodeActivate = this.#options?.onNodeActivate;
      if (!onNodeActivate) return;
      event.preventDefault();
      onNodeActivate({
        event,
        layoutNode: rendered.layoutNode,
        individual: rendered.individual,
      });
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;

    event.preventDefault();
    const ordered = this.#renderedIndividuals;
    let next =
      event.key === 'Home'
        ? ordered[0]
        : event.key === 'End'
          ? ordered[ordered.length - 1]
          : ordered
              .filter((candidate) => {
                const x = candidate.layoutNode.x - rendered.layoutNode.x;
                const y = candidate.layoutNode.y - rendered.layoutNode.y;
                return (
                  (event.key === 'ArrowLeft' && x < 0) ||
                  (event.key === 'ArrowRight' && x > 0) ||
                  (event.key === 'ArrowUp' && y < 0) ||
                  (event.key === 'ArrowDown' && y > 0)
                );
              })
              .sort((left, right) => {
                const leftX = Math.abs(left.layoutNode.x - rendered.layoutNode.x);
                const leftY = Math.abs(left.layoutNode.y - rendered.layoutNode.y);
                const rightX = Math.abs(right.layoutNode.x - rendered.layoutNode.x);
                const rightY = Math.abs(right.layoutNode.y - rendered.layoutNode.y);
                return event.key === 'ArrowLeft' || event.key === 'ArrowRight'
                  ? leftX + leftY * 2 - (rightX + rightY * 2)
                  : leftY + leftX * 2 - (rightY + rightX * 2);
              })[0];
    if (!next) next = rendered;
    this.#setRovingNode(next.layoutNode.occurrenceId);
    const target = this.#nodeLayer
      ?.selectAll<SVGGElement, KinshipGraphRenderedIndividual<TIndividual>>('g.kinship-graph__node')
      .nodes()
      .find((element) => element.getAttribute('data-occurrence-id') === next?.layoutNode.occurrenceId);
    target?.focus();
  }

  #setRovingNode(occurrenceId: string): void {
    this.#rovingOccurrenceId = occurrenceId;
    this.#nodeLayer
      ?.selectAll<SVGGElement, KinshipGraphRenderedIndividual<TIndividual>>('g.kinship-graph__node')
      .attr('tabindex', ({ layoutNode }) => (layoutNode.occurrenceId === occurrenceId ? 0 : -1));
  }

  #fitViewport(): void {
    if (!this.#layout) return;
    const svg = this.#svg;
    const viewportElement = this.#viewport;
    if (!svg || !viewportElement) {
      throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
    }
    const viewport = this.#viewportSize();
    const usableWidth = Math.max(1, viewport.width - 24);
    const usableHeight = Math.max(1, viewport.height - 24);
    const scale = Math.min(
      this.#maxZoom,
      Math.max(
        this.#fitMinScale,
        Math.min(usableWidth / Math.max(1, this.#layout.width), usableHeight / Math.max(1, this.#layout.height)),
      ),
    );
    const focused = this.#scrollEnabled ? this.#layout.individuals.find(({ focused }) => focused) : undefined;
    const centeredX = (viewport.width - this.#layout.width * scale) / 2;
    const centeredY = (viewport.height - this.#layout.height * scale) / 2;
    const transform = zoomIdentity
      .translate(
        this.#scrollEnabled && centeredX < 0 ? (focused ? viewport.width / 2 - focused.x * scale : 0) : centeredX,
        this.#scrollEnabled && centeredY < 0 ? (focused ? viewport.height / 2 - focused.y * scale : 0) : centeredY,
      )
      .scale(scale);
    if (this.#zoomEnabled && this.#zoomBehavior) {
      svg.call(this.#zoomBehavior.transform, transform);
    } else {
      this.#applyTransform(transform);
    }
    this.#viewportFitted = true;
  }

  #syncViewport(): void {
    if (this.#destroyed || !this.#svg) return;
    const viewport = this.#viewportSize();
    this.#svg.attr('viewBox', `0 0 ${viewport.width} ${viewport.height}`).attr('height', viewport.height);
    if (this.#scrollEnabled) this.#applyTransform(this.#transform);
  }

  #applyTransform(transform: ZoomTransform): void {
    const scrollContainer = this.#scrollContainer?.node();
    const surface = this.#scrollSurface;
    if (!scrollContainer || !surface) {
      this.#transform = transform;
      this.#viewport?.attr('transform', transform.toString());
      return;
    }

    let viewport = this.#viewportSize();
    const scaledWidth = (this.#layout?.width ?? 0) * transform.k;
    const scaledHeight = (this.#layout?.height ?? 0) * transform.k;
    surface
      .style('width', `${Math.max(viewport.width, scaledWidth)}px`)
      .style('height', `${Math.max(viewport.height, scaledHeight)}px`);
    // Native scrollbars can reduce the usable viewport on platforms without overlay scrollbars.
    viewport = this.#viewportSize();
    surface
      .style('width', `${Math.max(viewport.width, scaledWidth)}px`)
      .style('height', `${Math.max(viewport.height, scaledHeight)}px`);
    this.#svg
      ?.attr('width', viewport.width)
      .attr('height', viewport.height)
      .attr('viewBox', `0 0 ${viewport.width} ${viewport.height}`);
    const offsetX = Math.max(0, (viewport.width - scaledWidth) / 2);
    const offsetY = Math.max(0, (viewport.height - scaledHeight) / 2);
    scrollContainer.scrollLeft = Math.max(0, Math.min(scaledWidth - viewport.width, offsetX - transform.x));
    scrollContainer.scrollTop = Math.max(0, Math.min(scaledHeight - viewport.height, offsetY - transform.y));
    this.#transform = zoomIdentity
      .translate(offsetX - scrollContainer.scrollLeft, offsetY - scrollContainer.scrollTop)
      .scale(transform.k);
    this.#svg?.property('__zoom', this.#transform);
    this.#viewport?.attr('transform', this.#transform.toString());
  }

  #handleScroll(): void {
    const element = this.#scrollContainer?.node();
    if (!element || !this.#layout || this.#destroyed) return;
    const viewport = this.#viewportSize();
    const offsetX = Math.max(0, (viewport.width - this.#layout.width * this.#transform.k) / 2);
    const offsetY = Math.max(0, (viewport.height - this.#layout.height * this.#transform.k) / 2);
    const transform = zoomIdentity
      .translate(offsetX - element.scrollLeft, offsetY - element.scrollTop)
      .scale(this.#transform.k);
    if (Math.abs(transform.x - this.#transform.x) < 0.5 && Math.abs(transform.y - this.#transform.y) < 0.5) return;
    this.#viewportFitted = false;
    this.#applyTransform(transform);
  }

  #revealNode(node: KinshipGraphLayoutIndividual): void {
    const viewport = this.#viewportSize();
    const { x, y, k } = this.#transform;
    const left = (node.x - node.width / 2) * k + x;
    const right = (node.x + node.width / 2) * k + x;
    const top = (node.y - node.height / 2) * k + y;
    const bottom = (node.y + node.height / 2) * k + y;
    const nextX = left < 16 ? x + 16 - left : right > viewport.width - 16 ? x + viewport.width - 16 - right : x;
    const nextY = top < 16 ? y + 16 - top : bottom > viewport.height - 16 ? y + viewport.height - 16 - bottom : y;
    if (nextX === x && nextY === y) return;
    this.#viewportFitted = false;
    this.#applyTransform(zoomIdentity.translate(nextX, nextY).scale(k));
  }

  #viewportSize(): { readonly width: number; readonly height: number } {
    if (!this.#container) {
      throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
    }
    const bounds = this.#container.getBoundingClientRect();
    const scrollContainer = this.#scrollContainer?.node();
    return {
      width:
        scrollContainer && scrollContainer.clientWidth > 0
          ? scrollContainer.clientWidth
          : this.#container.clientWidth > 0
            ? this.#container.clientWidth
            : bounds.width > 0
              ? bounds.width
              : 800,
      height: scrollContainer && scrollContainer.clientHeight > 0 ? scrollContainer.clientHeight : this.#height,
    };
  }

  #assertActive(): void {
    if (this.#destroyed) {
      throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
    }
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
