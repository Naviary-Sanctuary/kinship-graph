import { select, zoom, zoomIdentity, type Selection, type ZoomBehavior, type ZoomTransform } from 'd3';
import type { KinshipGraphOptions } from './browser-model.js';
import { KinshipGraphError } from './error.js';
import { KinshipGraphLayoutEngine } from './layout.js';
import type {
  KinshipGraphIndividual,
  KinshipGraphLayout,
  KinshipGraphLayoutEdge,
  KinshipGraphLayoutFamily,
  KinshipGraphLayoutIndividual,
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
  readonly #maxZoom: number;
  readonly #zoomEnabled: boolean;
  readonly #initialFit: boolean;
  readonly #instanceId: number;
  #svg: Selection<SVGSVGElement, unknown, null, undefined> | null;
  #viewport: Selection<SVGGElement, unknown, null, undefined> | null;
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
    this.#maxZoom = maxZoom;
    this.#zoomEnabled = options.zoom ?? true;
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
    const svg = select(resolvedContainer)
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
    svg.append('title').text(ariaLabel);
    this.#description = svg
      .append<SVGDescElement>('desc')
      .attr('id', descriptionId)
      .text('No pedigree data has been rendered.');
    this.#defs = svg.append('defs');
    this.#viewport = svg.append('g').attr('class', 'kinship-graph__viewport');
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
        this.#viewport?.attr('transform', event.transform.toString());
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

  fit(): void {
    this.#assertActive();
    if (this.#rendering) {
      throw new KinshipGraphError('RENDER_IN_PROGRESS', 'This KinshipGraph instance is already rendering.');
    }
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
    this.#layout = null;
    this.#renderedIndividuals = [];
    this.#rovingOccurrenceId = null;
    this.#container = null;
    this.#options = null;
    this.#svg = null;
    this.#viewport = null;
    this.#edgeLayer = null;
    this.#familyLayer = null;
    this.#nodeLayer = null;
    this.#defs = null;
    this.#description = null;
    this.#zoomBehavior = null;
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
    familyLayer
      .selectAll<SVGGElement, KinshipGraphLayoutFamily>('g.kinship-graph__family')
      .data(layoutFamilies, ({ occurrenceId }) => occurrenceId)
      .join('g')
      .attr('class', 'kinship-graph__family')
      .attr('transform', ({ x, y }) => `translate(${x} ${y})`)
      .order();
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
        this.#minZoom,
        Math.min(usableWidth / Math.max(1, this.#layout.width), usableHeight / Math.max(1, this.#layout.height)),
      ),
    );
    const transform = zoomIdentity
      .translate((viewport.width - this.#layout.width * scale) / 2, (viewport.height - this.#layout.height * scale) / 2)
      .scale(scale);
    if (this.#zoomEnabled && this.#zoomBehavior) {
      svg.call(this.#zoomBehavior.transform, transform);
    } else {
      viewportElement.attr('transform', transform.toString());
    }
    this.#viewportFitted = true;
  }

  #syncViewport(): void {
    if (this.#destroyed || !this.#svg) return;
    const viewport = this.#viewportSize();
    this.#svg.attr('viewBox', `0 0 ${viewport.width} ${viewport.height}`).attr('height', viewport.height);
  }

  #viewportSize(): { readonly width: number; readonly height: number } {
    if (!this.#container) {
      throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
    }
    const bounds = this.#container.getBoundingClientRect();
    return {
      width: this.#container.clientWidth > 0 ? this.#container.clientWidth : bounds.width > 0 ? bounds.width : 800,
      height: this.#height,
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
