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
  readonly label: string;
  readonly visualLabel: string;
  readonly description: string;
  readonly visualDescription: string;
  readonly avatarPlaceholder: string;
  readonly image: string | null;
  readonly ariaLabel: string;
  readonly clipId: string;
}

interface KinshipGraphD3ListenerSnapshot {
  readonly type: string;
  readonly name: string;
  readonly listener: unknown;
  readonly value?: unknown;
  readonly options?: unknown;
}

interface KinshipGraphMouseGestureSnapshot {
  readonly view: Window;
  readonly gestureWindow: KinshipGraphGestureWindow;
  readonly listeners: readonly KinshipGraphD3ListenerSnapshot[];
  readonly lease: KinshipGraphMouseFallbackLease | undefined;
  readonly fallbackActive: boolean;
  readonly startClientX: number;
  readonly startClientY: number;
  moved: boolean;
}

interface KinshipGraphMouseFallbackCoordinator {
  readonly view: Window;
  readonly root: HTMLElement & { __noselect?: unknown };
  ownerToken: object | null;
  restoreMozUserSelect: string;
  restoreNoSelectHadOwn: boolean;
  restoreNoSelect: unknown;
  expectedMozUserSelect: string;
  expectedNoSelect: unknown;
  mouseupListener: (() => void) | null;
  ownerGestureWindow: KinshipGraphGestureWindow | null;
  ownerListeners: readonly KinshipGraphD3ListenerSnapshot[];
}

interface KinshipGraphMouseFallbackLease {
  readonly coordinator: KinshipGraphMouseFallbackCoordinator;
  readonly token: object;
}

interface KinshipGraphGestureListener {
  readonly type: string;
  readonly listener: EventListenerOrEventListenerObject;
  readonly wrapper: EventListener;
  readonly options: boolean | AddEventListenerOptions | undefined;
  readonly capture: boolean;
}

class KinshipGraphGestureWindow {
  readonly realWindow: Window;
  readonly view: Window;
  readonly #shadow: Record<PropertyKey, unknown> = Object.create(null) as Record<PropertyKey, unknown>;
  readonly #listeners: KinshipGraphGestureListener[] = [];

  constructor(realWindow: Window) {
    this.realWindow = realWindow;
    this.view = new Proxy(realWindow, {
      get: (target, property) => {
        if (property === 'addEventListener') return this.#addEventListener;
        if (property === 'removeEventListener') return this.#removeEventListener;
        if (property === '__on' || property === '__data__') return Reflect.get(this.#shadow, property);
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? value.bind(realWindow) : value;
      },
      set: (_target, property, value) =>
        property === '__on' || property === '__data__'
          ? Reflect.set(this.#shadow, property, value)
          : Reflect.set(realWindow, property, value, realWindow),
      deleteProperty: (_target, property) =>
        property === '__on' || property === '__data__'
          ? Reflect.deleteProperty(this.#shadow, property)
          : Reflect.deleteProperty(realWindow, property),
      has: (_target, property) =>
        property === '__on' || property === '__data__'
          ? Reflect.has(this.#shadow, property)
          : Reflect.has(realWindow, property),
      getOwnPropertyDescriptor: (_target, property) =>
        property === '__on' || property === '__data__'
          ? Reflect.getOwnPropertyDescriptor(this.#shadow, property)
          : Reflect.getOwnPropertyDescriptor(realWindow, property),
      ownKeys: () => [
        ...Reflect.ownKeys(realWindow),
        ...Reflect.ownKeys(this.#shadow).filter((property) => !Reflect.has(realWindow, property)),
      ],
    }) as unknown as Window;
  }

  event<TEvent extends Event>(event: TEvent): TEvent {
    return new Proxy(event, {
      get: (target, property) => {
        if (property === 'view') return this.view;
        if (property === 'stopImmediatePropagation') {
          return () => target.stopPropagation();
        }
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }

  clear(): void {
    this.#listeners.splice(0).forEach(({ type, wrapper, options }) => {
      this.realWindow.removeEventListener(type, wrapper, options);
    });
    Reflect.deleteProperty(this.#shadow, '__on');
    Reflect.deleteProperty(this.#shadow, '__data__');
  }

  readonly #addEventListener = (
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void => {
    if (!listener) return;
    const capture =
      typeof options === 'boolean'
        ? options
        : typeof options === 'object' && options !== null && options.capture === true;
    if (
      this.#listeners.some(
        (record) => record.type === type && record.listener === listener && record.capture === capture,
      )
    ) {
      return;
    }
    const wrapper: EventListener = (event) => {
      const isolatedEvent = this.event(event);
      if (typeof listener === 'function') {
        Reflect.apply(listener, this.view, [isolatedEvent]);
      } else {
        Reflect.apply(listener.handleEvent, listener, [isolatedEvent]);
      }
    };
    this.#listeners.push({ type, listener, wrapper, options, capture });
    this.realWindow.addEventListener(type, wrapper, options);
  };

  readonly #removeEventListener = (
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void => {
    if (!listener) return;
    const capture =
      typeof options === 'boolean'
        ? options
        : typeof options === 'object' && options !== null && options.capture === true;
    const index = this.#listeners.findIndex(
      (record) => record.type === type && record.listener === listener && record.capture === capture,
    );
    const record = index < 0 ? undefined : this.#listeners[index];
    if (!record) return;
    this.#listeners.splice(index, 1);
    this.realWindow.removeEventListener(type, record.wrapper, record.options);
  };
}

type KinshipGraphResolvedOptions<TIndividual extends KinshipGraphIndividual> = {
  readonly [Key in keyof KinshipGraphOptions<TIndividual>]-?: KinshipGraphOptions<TIndividual>[Key] | undefined;
};

export class KinshipGraph<TIndividual extends KinshipGraphIndividual = KinshipGraphIndividual> {
  static #nextInstanceId = 1;
  static readonly #documentInstanceCounterKey = Symbol.for(
    '@naviary-sanctuary/kinship-graph.document-instance-counter',
  );
  static readonly #mouseFallbackCoordinatorKey = Symbol.for(
    '@naviary-sanctuary/kinship-graph.mouse-fallback-coordinator',
  );

  static #filterZoomEvent(event: Event): boolean {
    if (event.type === 'wheel') {
      const wheelEvent = event as WheelEvent;
      return wheelEvent.ctrlKey || wheelEvent.metaKey;
    }
    if (event.type === 'mousedown') {
      return (event as MouseEvent).button === 0;
    }
    return true;
  }

  #container: HTMLElement | null = null;
  #options: KinshipGraphResolvedOptions<TIndividual> | null = null;
  readonly #height: number;
  readonly #minZoom: number;
  readonly #maxZoom: number;
  readonly #zoomEnabled: boolean;
  readonly #initialFit: boolean;
  #instanceId: number;
  #svg: Selection<SVGSVGElement, unknown, null, undefined> | null = null;
  #zoomState: Selection<SVGGElement, unknown, null, undefined> | null = null;
  #viewport: Selection<SVGGElement, unknown, null, undefined> | null = null;
  #edgeLayer: Selection<SVGGElement, unknown, null, undefined> | null = null;
  #familyLayer: Selection<SVGGElement, unknown, null, undefined> | null = null;
  #nodeLayer: Selection<SVGGElement, unknown, null, undefined> | null = null;
  #defs: Selection<SVGDefsElement, unknown, null, undefined> | null = null;
  #description: Selection<SVGDescElement, unknown, null, undefined> | null = null;
  #zoomBehavior: ZoomBehavior<SVGGElement, unknown> | null = null;
  #rootZoomListeners: readonly KinshipGraphD3ListenerSnapshot[] = [];
  readonly #clipIdByOccurrenceId = new Map<string, string>();
  #textClipId: string | null = null;
  #nextClipId = 1;
  #layout: KinshipGraphLayout | null = null;
  #renderedIndividuals: readonly KinshipGraphRenderedIndividual<TIndividual>[] = [];
  #resizeObserver: ResizeObserver | null = null;
  #rovingOccurrenceId: string | null = null;
  #mouseGesture: KinshipGraphMouseGestureSnapshot | null = null;
  #pendingGestureWindow: KinshipGraphGestureWindow | null = null;
  #pendingMouseFallbackLease: KinshipGraphMouseFallbackLease | null = null;
  #panClickListener: ((event: MouseEvent) => void) | null = null;
  #panClickTimer: ReturnType<typeof setTimeout> | null = null;
  #suppressPanClick = false;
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
        'KinshipGraph rendering requires a browser document. Use KinshipGraphLayoutEngine from the /layout entrypoint during SSR, or KinshipGraph.layout() from a browser-capable build.',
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
      typeof resolvedContainer.appendChild !== 'function' ||
      typeof resolvedContainer.getBoundingClientRect !== 'function'
    ) {
      throw new KinshipGraphError('INVALID_CONTAINER', 'The graph container must be an existing HTML element.');
    }
    const heightOption = options.height;
    const minZoomOption = options.minZoom;
    const maxZoomOption = options.maxZoom;
    const ariaLabelOption = options.ariaLabel;
    const height = heightOption ?? 640;
    const minZoom = minZoomOption ?? 0.2;
    const maxZoom = maxZoomOption ?? 4;
    const ariaLabel = ariaLabelOption ?? 'Kinship pedigree graph';
    if (!Number.isFinite(height) || height <= 0 || height > 1_000_000) {
      throw new KinshipGraphError(
        'INVALID_OPTIONS',
        'height must be a finite number greater than zero and at most 1,000,000.',
        {
          option: 'height',
        },
      );
    }
    if (
      !Number.isFinite(minZoom) ||
      minZoom <= 0 ||
      minZoom > 1_000_000 ||
      !Number.isFinite(maxZoom) ||
      maxZoom < minZoom ||
      maxZoom > 1_000_000
    ) {
      throw new KinshipGraphError(
        'INVALID_OPTIONS',
        'minZoom and maxZoom must be finite values at most 1,000,000, and maxZoom must be at least minZoom.',
      );
    }
    if (typeof ariaLabel !== 'string' || ariaLabel.trim().length === 0) {
      throw new KinshipGraphError('INVALID_OPTIONS', 'ariaLabel must be a non-empty string.', {
        option: 'ariaLabel',
      });
    }
    const zoomOption = options.zoom;
    if (zoomOption !== undefined && typeof zoomOption !== 'boolean') {
      throw new KinshipGraphError('INVALID_OPTIONS', 'zoom and initialFit must be boolean values when supplied.');
    }
    const initialFitOption = options.initialFit;
    if (initialFitOption !== undefined && typeof initialFitOption !== 'boolean') {
      throw new KinshipGraphError('INVALID_OPTIONS', 'zoom and initialFit must be boolean values when supplied.');
    }
    const defaultImage = options.defaultImage;
    if (defaultImage !== undefined && defaultImage !== null && typeof defaultImage !== 'string') {
      throw new KinshipGraphError('INVALID_OPTIONS', 'defaultImage must be a string or null when supplied.', {
        option: 'defaultImage',
      });
    }
    const getLabel = options.getLabel;
    const getDescription = options.getDescription;
    const getImage = options.getImage;
    const getAriaLabel = options.getAriaLabel;
    const renderNode = options.renderNode;
    const renderFamily = options.renderFamily;
    const renderEdge = options.renderEdge;
    const onNodeActivate = options.onNodeActivate;
    const onNodeFocus = options.onNodeFocus;
    [
      ['getLabel', getLabel],
      ['getDescription', getDescription],
      ['getImage', getImage],
      ['getAriaLabel', getAriaLabel],
      ['renderNode', renderNode],
      ['renderFamily', renderFamily],
      ['renderEdge', renderEdge],
      ['onNodeActivate', onNodeActivate],
      ['onNodeFocus', onNodeFocus],
    ].forEach(([name, callback]) => {
      if (callback !== undefined && typeof callback !== 'function') {
        throw new KinshipGraphError('INVALID_OPTIONS', `${String(name)} must be a function when supplied.`, {
          option: String(name),
        });
      }
    });
    const nodeWidth = options.nodeWidth;
    const nodeHeight = options.nodeHeight;
    const horizontalGap = options.horizontalGap;
    const generationGap = options.generationGap;
    const componentGap = options.componentGap;
    const padding = options.padding;
    const maxVisibleNodes = options.maxVisibleNodes;
    const maxVisibleEdges = options.maxVisibleEdges;
    const resolvedOptions: KinshipGraphResolvedOptions<TIndividual> = Object.freeze({
      nodeWidth,
      nodeHeight,
      horizontalGap,
      generationGap,
      componentGap,
      padding,
      maxVisibleNodes,
      maxVisibleEdges,
      height: heightOption,
      minZoom: minZoomOption,
      maxZoom: maxZoomOption,
      zoom: zoomOption,
      initialFit: initialFitOption,
      ariaLabel: ariaLabelOption,
      defaultImage,
      getLabel,
      getDescription,
      getImage,
      getAriaLabel,
      renderNode,
      renderFamily,
      renderEdge,
      onNodeActivate,
      onNodeFocus,
    });

    new KinshipGraphLayoutEngine<TIndividual>(resolvedOptions as KinshipGraphLayoutOptions);

    this.#container = resolvedContainer;
    this.#options = resolvedOptions;
    this.#height = height;
    this.#minZoom = minZoom;
    this.#maxZoom = maxZoom;
    this.#zoomEnabled = resolvedOptions.zoom ?? true;
    this.#initialFit = resolvedOptions.initialFit ?? true;
    const storedDocumentInstanceId = Reflect.get(
      resolvedContainer.ownerDocument,
      KinshipGraph.#documentInstanceCounterKey,
    ) as unknown;
    let instanceId =
      typeof storedDocumentInstanceId === 'number' &&
      Number.isSafeInteger(storedDocumentInstanceId) &&
      storedDocumentInstanceId > 0 &&
      storedDocumentInstanceId < Number.MAX_SAFE_INTEGER
        ? storedDocumentInstanceId
        : KinshipGraph.#nextInstanceId;
    const containerRoot = resolvedContainer.getRootNode();
    while (
      resolvedContainer.ownerDocument.querySelector(
        `[data-kinship-graph-instance="${instanceId}"], [id^="kinship-graph-${instanceId}-"]`,
      ) ||
      ('querySelector' in containerRoot &&
        (containerRoot as ParentNode).querySelector(
          `[data-kinship-graph-instance="${instanceId}"], [id^="kinship-graph-${instanceId}-"]`,
        )) ||
      ('matches' in containerRoot &&
        (containerRoot as Element).matches(
          `[data-kinship-graph-instance="${instanceId}"], [id^="kinship-graph-${instanceId}-"]`,
        ))
    ) {
      instanceId += 1;
    }
    this.#instanceId = instanceId;
    KinshipGraph.#nextInstanceId = instanceId + 1;
    Reflect.set(resolvedContainer.ownerDocument, KinshipGraph.#documentInstanceCounterKey, instanceId + 1);

    const svg = select(resolvedContainer)
      .append('svg')
      .attr('class', 'kinship-graph')
      .attr('data-kinship-graph-instance', String(this.#instanceId))
      .attr('width', '100%')
      .attr('height', this.#height)
      .attr('role', 'group')
      .attr('aria-label', ariaLabel)
      .attr('tabindex', -1)
      .style('display', 'block')
      .style('max-width', '100%')
      .style('background', 'var(--kinship-graph-background, #eef7f3)')
      .style('touch-action', this.#zoomEnabled ? 'none' : 'auto')
      .style('-webkit-tap-highlight-color', 'rgba(0, 0, 0, 0)');
    this.#svg = svg;
    svg.append<SVGTitleElement>('title').attr('id', `kinship-graph-${this.#instanceId}-title`).text(ariaLabel);
    this.#description = svg
      .append<SVGDescElement>('desc')
      .attr('id', `kinship-graph-${this.#instanceId}-description`)
      .text('No pedigree data has been rendered.');
    this.#defs = svg.append('defs');
    this.#zoomState = svg
      .append('g')
      .attr('class', 'kinship-graph__zoom-state')
      .attr('aria-hidden', 'true')
      .attr('pointer-events', 'none');
    this.#viewport = svg.append('g').attr('class', 'kinship-graph__viewport');
    this.#edgeLayer = this.#viewport.append('g').attr('class', 'kinship-graph__edges').attr('aria-hidden', 'true');
    this.#familyLayer = this.#viewport.append('g').attr('class', 'kinship-graph__families').attr('aria-hidden', 'true');
    this.#nodeLayer = this.#viewport.append('g').attr('class', 'kinship-graph__nodes');
    const panClickListener = (event: MouseEvent) => {
      if (!this.#suppressPanClick) return;
      this.#suppressPanClick = false;
      if (this.#panClickTimer !== null) {
        clearTimeout(this.#panClickTimer);
        this.#panClickTimer = null;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    this.#panClickListener = panClickListener;
    svg.node()?.addEventListener('click', panClickListener, true);
    const ownerWindow = resolvedContainer.ownerDocument.defaultView;
    const zoomBehavior = zoom<SVGGElement, unknown>();
    zoomBehavior
      .scaleExtent([this.#minZoom, this.#maxZoom])
      .clickDistance(Number.POSITIVE_INFINITY)
      .duration(ownerWindow?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 250)
      .filter((event: Event) => {
        const eventWindow = (event as UIEvent).view ?? svg.node()?.ownerDocument.defaultView ?? ownerWindow;
        zoomBehavior.duration(eventWindow?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 250);
        const accepted = KinshipGraph.#filterZoomEvent(event);
        if (!accepted || event.type !== 'mousedown') return accepted;
        const mouseEvent = event as MouseEvent;
        const eventView = mouseEvent.view;
        const pendingGestureWindow = this.#pendingGestureWindow;
        const view =
          pendingGestureWindow?.view === eventView ? pendingGestureWindow.realWindow : (eventView as Window | null);
        if (!view) return accepted;
        const root = view.document.documentElement as HTMLElement & {
          __noselect?: unknown;
        };
        const style = root.style as CSSStyleDeclaration & {
          MozUserSelect: string;
        };
        const existingCoordinator = Reflect.get(view, KinshipGraph.#mouseFallbackCoordinatorKey) as unknown;
        let coordinator =
          typeof existingCoordinator === 'object' &&
          existingCoordinator !== null &&
          (existingCoordinator as Partial<KinshipGraphMouseFallbackCoordinator>).view === view &&
          (existingCoordinator as Partial<KinshipGraphMouseFallbackCoordinator>).root === root &&
          Array.isArray((existingCoordinator as Partial<KinshipGraphMouseFallbackCoordinator>).ownerListeners)
            ? (existingCoordinator as KinshipGraphMouseFallbackCoordinator)
            : undefined;
        if (coordinator?.ownerToken) {
          if (!Reflect.has(coordinator.root, 'onselectstart')) {
            const currentStyle = coordinator.root.style as CSSStyleDeclaration & {
              MozUserSelect: string;
            };
            if (
              currentStyle.MozUserSelect !== coordinator.expectedMozUserSelect &&
              currentStyle.MozUserSelect !== coordinator.restoreMozUserSelect
            ) {
              coordinator.restoreMozUserSelect = currentStyle.MozUserSelect;
            }
            const hasNoSelect = Object.hasOwn(coordinator.root, '__noselect');
            if (!hasNoSelect || !Object.is(coordinator.root.__noselect, coordinator.expectedNoSelect)) {
              coordinator.restoreNoSelectHadOwn = hasNoSelect;
              coordinator.restoreNoSelect = coordinator.root.__noselect;
            }
            coordinator.root.__noselect = coordinator.restoreMozUserSelect;
            coordinator.expectedNoSelect = coordinator.restoreMozUserSelect;
          }
          const displacedMouseup = coordinator.ownerListeners.find(
            ({ name, type, value }) => name === 'zoom' && type === 'mouseup' && typeof value === 'function',
          );
          if (displacedMouseup && typeof displacedMouseup.value === 'function') {
            const ownerGestureWindow = coordinator.ownerGestureWindow;
            const MouseEventConstructor = (view as unknown as typeof globalThis).MouseEvent;
            const releaseEvent = new MouseEventConstructor('mouseup', {
              bubbles: false,
              button: 0,
              buttons: 0,
              cancelable: true,
              clientX: mouseEvent.clientX,
              clientY: mouseEvent.clientY,
              view,
            });
            try {
              Reflect.apply(displacedMouseup.value, ownerGestureWindow?.view ?? view, [
                ownerGestureWindow?.event(releaseEvent) ?? releaseEvent,
              ]);
            } catch {
              ownerGestureWindow?.clear();
              if (coordinator.mouseupListener) {
                coordinator.view.removeEventListener('mouseup', coordinator.mouseupListener, true);
              }
              coordinator.ownerToken = null;
              coordinator.ownerGestureWindow = null;
              coordinator.ownerListeners = [];
              if (Reflect.get(coordinator.view, KinshipGraph.#mouseFallbackCoordinatorKey) === coordinator) {
                Reflect.deleteProperty(coordinator.view, KinshipGraph.#mouseFallbackCoordinatorKey);
              }
            }
          }
          coordinator = undefined;
        }
        if (!coordinator) {
          coordinator = {
            view,
            root,
            ownerToken: null,
            restoreMozUserSelect: style.MozUserSelect,
            restoreNoSelectHadOwn: Object.hasOwn(root, '__noselect'),
            restoreNoSelect: root.__noselect,
            expectedMozUserSelect: style.MozUserSelect,
            expectedNoSelect: root.__noselect,
            mouseupListener: null,
            ownerGestureWindow: null,
            ownerListeners: [],
          };
          const mouseupListener = () => {
            if (!coordinator?.ownerToken) return;
            if (Reflect.has(coordinator.root, 'onselectstart')) return;
            const currentStyle = coordinator.root.style as CSSStyleDeclaration & {
              MozUserSelect: string;
            };
            if (
              currentStyle.MozUserSelect !== coordinator.expectedMozUserSelect &&
              currentStyle.MozUserSelect !== coordinator.restoreMozUserSelect
            ) {
              coordinator.restoreMozUserSelect = currentStyle.MozUserSelect;
            }
            const hasNoSelect = Object.hasOwn(coordinator.root, '__noselect');
            if (!hasNoSelect || !Object.is(coordinator.root.__noselect, coordinator.expectedNoSelect)) {
              coordinator.restoreNoSelectHadOwn = hasNoSelect;
              coordinator.restoreNoSelect = coordinator.root.__noselect;
            }
            coordinator.root.__noselect = coordinator.restoreMozUserSelect;
            coordinator.expectedNoSelect = coordinator.restoreMozUserSelect;
          };
          coordinator.mouseupListener = mouseupListener;
          view.addEventListener('mouseup', mouseupListener, true);
          Reflect.set(view, KinshipGraph.#mouseFallbackCoordinatorKey, coordinator);
        } else {
          if (
            style.MozUserSelect !== coordinator.expectedMozUserSelect &&
            style.MozUserSelect !== coordinator.restoreMozUserSelect
          ) {
            coordinator.restoreMozUserSelect = style.MozUserSelect;
          }
          const hasNoSelect = Object.hasOwn(root, '__noselect');
          if (!hasNoSelect || !Object.is(root.__noselect, coordinator.expectedNoSelect)) {
            coordinator.restoreNoSelectHadOwn = hasNoSelect;
            coordinator.restoreNoSelect = root.__noselect;
          }
        }
        this.#pendingMouseFallbackLease = {
          coordinator,
          token: {},
        };
        return accepted;
      })
      .on('start.kinship-graph', (event: { readonly sourceEvent?: Event | null }) => {
        const pendingMouseFallbackLease = this.#pendingMouseFallbackLease;
        this.#pendingMouseFallbackLease = null;
        const pendingGestureWindow = this.#pendingGestureWindow;
        this.#pendingGestureWindow = null;
        const sourceEvent = event.sourceEvent as MouseEvent | null | undefined;
        const isolatedView = sourceEvent?.type === 'mousedown' ? sourceEvent.view : null;
        const realView =
          pendingGestureWindow?.view === isolatedView
            ? pendingGestureWindow.realWindow
            : (isolatedView as Window | null);
        if (!isolatedView || !realView || !sourceEvent || !pendingGestureWindow) return;
        const eventTarget = isolatedView as Window & {
          readonly __on?: readonly KinshipGraphD3ListenerSnapshot[];
        };
        const documentElement = realView.document.documentElement as HTMLElement & {
          __noselect?: unknown;
        };
        const lease =
          pendingMouseFallbackLease?.coordinator.view === realView &&
          pendingMouseFallbackLease.coordinator.root === documentElement
            ? pendingMouseFallbackLease
            : undefined;
        const listeners = (eventTarget.__on ?? [])
          .filter(
            (record) =>
              (record.name === 'zoom' && (record.type === 'mousemove' || record.type === 'mouseup')) ||
              (record.name === 'drag' && (record.type === 'dragstart' || record.type === 'selectstart')),
          )
          .map(({ type, name, listener, value, options }) => ({
            type,
            name,
            listener,
            value,
            options,
          }));
        const fallbackLease =
          lease && !Reflect.has(documentElement, 'onselectstart') && Object.hasOwn(documentElement, '__noselect')
            ? lease
            : undefined;
        if (lease) {
          lease.coordinator.ownerToken = lease.token;
          lease.coordinator.ownerGestureWindow = pendingGestureWindow;
          lease.coordinator.ownerListeners = listeners;
        }
        if (fallbackLease) {
          const style = documentElement.style as CSSStyleDeclaration & {
            MozUserSelect: string;
          };
          fallbackLease.coordinator.expectedMozUserSelect = style.MozUserSelect;
          documentElement.__noselect = fallbackLease.coordinator.restoreMozUserSelect;
          fallbackLease.coordinator.expectedNoSelect = fallbackLease.coordinator.restoreMozUserSelect;
        }
        this.#mouseGesture = {
          view: isolatedView,
          gestureWindow: pendingGestureWindow,
          listeners,
          lease,
          fallbackActive: fallbackLease !== undefined,
          startClientX: sourceEvent.clientX,
          startClientY: sourceEvent.clientY,
          moved: false,
        };
      })
      .on('zoom.kinship-graph', (event: { readonly sourceEvent?: Event | null; readonly transform: ZoomTransform }) => {
        if (event.sourceEvent) this.#viewportFitted = false;
        if (event.sourceEvent?.type === 'mousemove' && this.#mouseGesture) {
          const mouseEvent = event.sourceEvent as MouseEvent;
          this.#mouseGesture.moved =
            this.#mouseGesture.moved ||
            mouseEvent.clientX !== this.#mouseGesture.startClientX ||
            mouseEvent.clientY !== this.#mouseGesture.startClientY;
        }
        this.#viewport?.attr('transform', event.transform.toString());
      })
      .on('end.kinship-graph', (event: { readonly sourceEvent?: Event | null }) => {
        if (event.sourceEvent?.type !== 'mouseup') return;
        const mouseGesture = this.#mouseGesture;
        const lease = mouseGesture?.lease;
        const coordinator = lease?.coordinator;
        if (lease && coordinator?.ownerToken === lease.token) {
          if (coordinator.mouseupListener) {
            coordinator.view.removeEventListener('mouseup', coordinator.mouseupListener, true);
          }
          if (mouseGesture?.fallbackActive) {
            const style = coordinator.root.style as CSSStyleDeclaration & {
              MozUserSelect: string;
            };
            if (style.MozUserSelect === coordinator.expectedMozUserSelect) {
              style.MozUserSelect = coordinator.restoreMozUserSelect;
            }
            const hasNoSelect = Object.hasOwn(coordinator.root, '__noselect');
            if (!hasNoSelect || Object.is(coordinator.root.__noselect, coordinator.expectedNoSelect)) {
              if (coordinator.restoreNoSelectHadOwn) {
                coordinator.root.__noselect = coordinator.restoreNoSelect;
              } else {
                Reflect.deleteProperty(coordinator.root, '__noselect');
              }
            }
          }
          coordinator.ownerToken = null;
          coordinator.ownerGestureWindow = null;
          coordinator.ownerListeners = [];
          if (Reflect.get(coordinator.view, KinshipGraph.#mouseFallbackCoordinatorKey) === coordinator) {
            Reflect.deleteProperty(coordinator.view, KinshipGraph.#mouseFallbackCoordinatorKey);
          }
        }
        if (mouseGesture?.moved) {
          this.#suppressPanClick = true;
          if (this.#panClickTimer !== null) clearTimeout(this.#panClickTimer);
          this.#panClickTimer = setTimeout(() => {
            this.#suppressPanClick = false;
            this.#panClickTimer = null;
          }, 0);
        }
        mouseGesture?.gestureWindow.clear();
        this.#mouseGesture = null;
      });
    this.#zoomBehavior = zoomBehavior;

    if (this.#zoomEnabled) {
      const zoomState = this.#zoomState;
      zoomState?.call(zoomBehavior);
      const zoomStateNode = zoomState?.node() as
        | (SVGGElement & {
            readonly __on?: readonly KinshipGraphD3ListenerSnapshot[];
          })
        | null
        | undefined;
      (zoomStateNode?.__on ?? [])
        .filter(({ name, value }) => name === 'zoom' && typeof value === 'function')
        .forEach(({ type, name, value, options }) => {
          svg.on(
            `${type}.${name}`,
            (event: Event, datum: unknown) => {
              const realWindow = type === 'mousedown' ? (event as MouseEvent).view : null;
              const gestureWindow = realWindow ? new KinshipGraphGestureWindow(realWindow) : null;
              if (gestureWindow) {
                this.#pendingGestureWindow?.clear();
                this.#pendingGestureWindow = gestureWindow;
              }
              try {
                Reflect.apply(value as (event: Event, datum: unknown) => void, zoomStateNode, [
                  gestureWindow?.event(event) ?? event,
                  datum,
                ]);
              } finally {
                if (gestureWindow && this.#pendingGestureWindow === gestureWindow) {
                  gestureWindow.clear();
                  this.#pendingGestureWindow = null;
                  const pendingLease = this.#pendingMouseFallbackLease;
                  if (pendingLease?.coordinator.ownerToken === null) {
                    if (pendingLease.coordinator.mouseupListener) {
                      pendingLease.coordinator.view.removeEventListener(
                        'mouseup',
                        pendingLease.coordinator.mouseupListener,
                        true,
                      );
                    }
                    if (
                      Reflect.get(pendingLease.coordinator.view, KinshipGraph.#mouseFallbackCoordinatorKey) ===
                      pendingLease.coordinator
                    ) {
                      Reflect.deleteProperty(pendingLease.coordinator.view, KinshipGraph.#mouseFallbackCoordinatorKey);
                    }
                  }
                  this.#pendingMouseFallbackLease = null;
                }
              }
            },
            options,
          );
        });
      const zoomSvgNode = svg.node() as
        | (SVGSVGElement & {
            readonly __on?: readonly KinshipGraphD3ListenerSnapshot[];
          })
        | null;
      this.#rootZoomListeners = (zoomSvgNode?.__on ?? [])
        .filter(({ name }) => name === 'zoom')
        .map(({ type, name, listener }) => ({ type, name, listener }));
    }
    this.#syncViewport();

    if (typeof ResizeObserver !== 'undefined') {
      this.#resizeObserver = new ResizeObserver(() => {
        this.#syncViewport();
        if (this.#layout && this.#viewportFitted && !this.#rendering) this.fit();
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
      const container = this.#container;
      const options = this.#options;
      const svg = this.#svg;
      const zoomState = this.#zoomState;
      const viewportElement = this.#viewport;
      const descriptionElement = this.#description;
      const defs = this.#defs;
      const edgeLayer = this.#edgeLayer;
      const familyLayer = this.#familyLayer;
      const nodeLayer = this.#nodeLayer;
      const zoomBehavior = this.#zoomBehavior;
      if (
        !container ||
        !options ||
        !svg ||
        !zoomState ||
        !viewportElement ||
        !descriptionElement ||
        !defs ||
        !edgeLayer ||
        !familyLayer ||
        !nodeLayer ||
        !zoomBehavior
      ) {
        throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
      }
      if (typeof input !== 'object' || input === null || Array.isArray(input)) {
        throw new KinshipGraphError('INVALID_GRAPH', 'render input must be an object.');
      }
      const layout = KinshipGraph.layout(input, options as KinshipGraphLayoutOptions);
      this.#assertActive();
      const individuals = input.individuals;
      this.#assertActive();
      const layoutDescription = `${layout.individuals.length} ${
        layout.individuals.length === 1 ? 'individual' : 'individuals'
      }, ${layout.families.length} ${layout.families.length === 1 ? 'family' : 'families'}, and ${
        layout.components.length
      } ${layout.components.length === 1 ? 'component' : 'components'}.`;
      const nextIndividualById = new Map<string, TIndividual>();

      if (individuals !== undefined && !Array.isArray(individuals)) {
        throw new KinshipGraphError('INVALID_INDIVIDUAL_DATA', 'individuals must be an array when supplied.');
      }

      if (individuals) {
        const individualCount = individuals.length;
        this.#assertActive();
        let index = 0;
        while (index < individualCount) {
          const hasIndividual = Object.hasOwn(individuals, index);
          this.#assertActive();
          if (!hasIndividual) {
            throw new KinshipGraphError('INVALID_INDIVIDUAL_DATA', 'individuals must not contain sparse entries.', {
              index,
            });
          }
          const individual = individuals[index] as unknown;
          this.#assertActive();
          const individualId = (individual as { readonly id?: unknown } | null)?.id;
          this.#assertActive();
          if (
            typeof individual !== 'object' ||
            individual === null ||
            typeof individualId !== 'string' ||
            individualId.length === 0 ||
            individualId.trim() !== individualId
          ) {
            throw new KinshipGraphError(
              'INVALID_INDIVIDUAL_DATA',
              'Every presentation individual must have a non-empty, unpadded string ID.',
              {
                index,
              },
            );
          }
          const typedIndividual = individual as TIndividual;
          if (nextIndividualById.has(individualId)) {
            throw new KinshipGraphError(
              'INVALID_INDIVIDUAL_DATA',
              `Duplicate presentation individual ID: ${individualId}.`,
              {
                individualId,
              },
            );
          }
          nextIndividualById.set(individualId, typedIndividual);
          index += 1;
        }
      }

      let initialFitTransform: ZoomTransform | null = null;
      if (this.#initialFit) {
        const viewport = this.#viewportSize();
        const usableWidth = Math.max(1, viewport.width - 24);
        const usableHeight = Math.max(1, viewport.height - 24);
        const scale = Math.min(
          this.#maxZoom,
          Math.max(
            this.#minZoom,
            Math.min(usableWidth / Math.max(1, layout.width), usableHeight / Math.max(1, layout.height)),
          ),
        );
        const scaledWidth = layout.width * scale;
        const scaledHeight = layout.height * scale;
        const translateX = (viewport.width - scaledWidth) / 2;
        const translateY = (viewport.height - scaledHeight) / 2;
        if (![scale, scaledWidth, scaledHeight, translateX, translateY].every(Number.isFinite)) {
          throw new KinshipGraphError(
            'INVALID_OPTIONS',
            'The configured layout and zoom range cannot produce a finite fit transform.',
            {
              option: 'initialFit',
            },
          );
        }
        initialFitTransform = zoomIdentity.translate(translateX, translateY).scale(scale);
      }

      const activeOccurrenceId = nodeLayer
        .selectAll<SVGGElement, KinshipGraphRenderedIndividual<TIndividual>>('g.kinship-graph__node')
        .nodes()
        .find((element) => element.matches(':focus'))
        ?.getAttribute('data-occurrence-id');
      const currentOccurrenceIds = new Set(layout.individuals.map((node) => node.occurrenceId));
      const nextClipIdByOccurrenceId = new Map(this.#clipIdByOccurrenceId);
      nextClipIdByOccurrenceId.forEach((_clipId, occurrenceId) => {
        if (!currentOccurrenceIds.has(occurrenceId)) nextClipIdByOccurrenceId.delete(occurrenceId);
      });
      let nextClipId = this.#nextClipId;
      const nodeWidth = options.nodeWidth ?? 144;
      const nodeHeight = options.nodeHeight ?? 148;
      const labelFontSize = Math.max(0.1, Math.min(14, nodeWidth * 0.14, nodeHeight * 0.095));
      const descriptionFontSize = Math.max(0.1, Math.min(11, nodeWidth * 0.11, nodeHeight * 0.075));
      const graphemeSegmenter = new Intl.Segmenter(undefined, {
        granularity: 'grapheme',
      });
      const baseRenderedIndividuals = layout.individuals.map((layoutNode) => {
        const individual = nextIndividualById.get(layoutNode.node.individualId);
        const customLabel = options.getLabel?.(individual, layoutNode.node);
        this.#assertActive();
        let rawLabel: unknown = customLabel;
        if (typeof customLabel !== 'string' || customLabel.trim().length === 0) {
          rawLabel = individual?.name;
          this.#assertActive();
        }
        const label =
          typeof rawLabel === 'string' && rawLabel.trim().length > 0 ? rawLabel : layoutNode.node.individualId;
        const customDescription = options.getDescription?.(individual, layoutNode.node);
        this.#assertActive();
        let rawDescription: unknown = customDescription;
        if (customDescription === undefined) {
          const individualDescription = individual?.description;
          this.#assertActive();
          rawDescription =
            individualDescription ?? (layoutNode.node.resolution === 'unresolved' ? 'Unresolved individual' : '');
        }
        const description = typeof rawDescription === 'string' ? rawDescription : '';
        const customImage = options.getImage?.(individual, layoutNode.node);
        this.#assertActive();
        let rawImage: unknown = customImage;
        if (customImage === undefined) {
          rawImage = individual?.image;
          this.#assertActive();
        }
        const image =
          typeof rawImage === 'string' && rawImage.trim().length > 0
            ? rawImage
            : typeof options.defaultImage === 'string' && options.defaultImage.trim().length > 0
              ? options.defaultImage
              : null;
        const labelCharacters = Array.from(graphemeSegmenter.segment(label), ({ segment }) => segment);
        const descriptionCharacters = Array.from(graphemeSegmenter.segment(description), ({ segment }) => segment);
        const labelCharacterWidths = labelCharacters.map((character) => {
          const widthBearingCharacters = Array.from(character.normalize('NFC')).filter((codePointCharacter) => {
            const widthCodePoint = codePointCharacter.codePointAt(0);
            return (
              !/\p{Mark}/u.test(codePointCharacter) &&
              widthCodePoint !== 0x200d &&
              widthCodePoint !== 0xfe0e &&
              widthCodePoint !== 0xfe0f &&
              !/\p{Emoji_Modifier}/u.test(codePointCharacter)
            );
          });
          const codePoint = widthBearingCharacters[0]?.codePointAt(0) ?? 0;
          return widthBearingCharacters.length > 1
            ? labelFontSize * 2
            : codePoint > 0x024f || /[MW@#%&]/u.test(widthBearingCharacters[0] ?? character)
              ? labelFontSize
              : /[ilI.,' ]/u.test(widthBearingCharacters[0] ?? character)
                ? labelFontSize * 0.34
                : labelFontSize * 0.64;
        });
        const descriptionCharacterWidths = descriptionCharacters.map((character) => {
          const widthBearingCharacters = Array.from(character.normalize('NFC')).filter((codePointCharacter) => {
            const widthCodePoint = codePointCharacter.codePointAt(0);
            return (
              !/\p{Mark}/u.test(codePointCharacter) &&
              widthCodePoint !== 0x200d &&
              widthCodePoint !== 0xfe0e &&
              widthCodePoint !== 0xfe0f &&
              !/\p{Emoji_Modifier}/u.test(codePointCharacter)
            );
          });
          const codePoint = widthBearingCharacters[0]?.codePointAt(0) ?? 0;
          return widthBearingCharacters.length > 1
            ? descriptionFontSize * 2
            : codePoint > 0x024f || /[MW@#%&]/u.test(widthBearingCharacters[0] ?? character)
              ? descriptionFontSize
              : /[ilI.,' ]/u.test(widthBearingCharacters[0] ?? character)
                ? descriptionFontSize * 0.34
                : descriptionFontSize * 0.64;
        });
        const labelWidth = Math.max(0, nodeWidth - 28);
        const descriptionWidth = Math.max(0, nodeWidth - 24);
        const labelRequiresTruncation =
          labelCharacterWidths.reduce((width, characterWidth) => width + characterWidth, 0) > labelWidth;
        const descriptionRequiresTruncation =
          descriptionCharacterWidths.reduce((width, characterWidth) => width + characterWidth, 0) > descriptionWidth;
        const visualLabelState = labelCharacters.reduce(
          (state, character, index) => {
            const characterWidth = labelCharacterWidths[index] ?? labelFontSize;
            const maximumWidth = Math.max(0, labelWidth - (labelRequiresTruncation ? labelFontSize : 0));
            if (state.truncated || state.width + characterWidth > maximumWidth) {
              state.truncated = true;
              return state;
            }
            state.characters.push(character);
            state.width += characterWidth;
            return state;
          },
          { characters: [] as string[], width: 0, truncated: false },
        );
        const visualDescriptionState = descriptionCharacters.reduce(
          (state, character, index) => {
            const characterWidth = descriptionCharacterWidths[index] ?? descriptionFontSize;
            const maximumWidth = Math.max(
              0,
              descriptionWidth - (descriptionRequiresTruncation ? descriptionFontSize : 0),
            );
            if (state.truncated || state.width + characterWidth > maximumWidth) {
              state.truncated = true;
              return state;
            }
            state.characters.push(character);
            state.width += characterWidth;
            return state;
          },
          { characters: [] as string[], width: 0, truncated: false },
        );

        return {
          layoutNode,
          individual,
          label,
          visualLabel: `${visualLabelState.characters.join('')}${visualLabelState.truncated ? '…' : ''}`,
          description,
          visualDescription: `${visualDescriptionState.characters.join('')}${
            visualDescriptionState.truncated ? '…' : ''
          }`,
          avatarPlaceholder: labelCharacters[0]?.toUpperCase() ?? '•',
          image,
          ariaLabel: '',
          clipId: '',
        };
      });
      const labelByNodeId = new Map(
        baseRenderedIndividuals.map((rendered) => [rendered.layoutNode.node.id, rendered.label] as const),
      );
      const relationshipsByNodeId = new Map(
        baseRenderedIndividuals.map(
          (rendered) =>
            [
              rendered.layoutNode.node.id,
              {
                parents: new Set<string>(),
                partners: new Set<string>(),
                children: new Set<string>(),
                missingParentRoles: new Set<string>(),
              },
            ] as const,
        ),
      );
      const siblingChildNodeIdsBySourceId = new Map<string, Set<string>>();
      const siblingSourceIdsByChildNodeId = new Map(
        baseRenderedIndividuals.map((rendered) => [rendered.layoutNode.node.id, new Set<string>()] as const),
      );
      layout.families.forEach((family) => {
        const siblingSourceIds = [
          `family:${family.occurrenceId}`,
          ...family.partnerNodeIds.map((parentNodeId) => `parent:${parentNodeId}`),
        ];
        siblingSourceIds.forEach((sourceId) => {
          const childNodeIds = siblingChildNodeIdsBySourceId.get(sourceId) ?? new Set<string>();
          family.childNodeIds.forEach((childNodeId) => childNodeIds.add(childNodeId));
          siblingChildNodeIdsBySourceId.set(sourceId, childNodeIds);
        });
        family.partnerNodeIds.forEach((partnerNodeId) => {
          const relationships = relationshipsByNodeId.get(partnerNodeId);
          family.partnerNodeIds.forEach((otherPartnerNodeId) => {
            if (otherPartnerNodeId !== partnerNodeId) relationships?.partners.add(otherPartnerNodeId);
          });
          family.childNodeIds.forEach((childNodeId) => relationships?.children.add(childNodeId));
        });
        family.childNodeIds.forEach((childNodeId) => {
          const relationships = relationshipsByNodeId.get(childNodeId);
          family.partnerNodeIds.forEach((parentNodeId) => relationships?.parents.add(parentNodeId));
          const sourceIds = siblingSourceIdsByChildNodeId.get(childNodeId);
          siblingSourceIds.forEach((sourceId) => sourceIds?.add(sourceId));
          family.node.missingParentRoles.forEach((role) => relationships?.missingParentRoles.add(role));
        });
      });
      const sortedSiblingChildNodeIdsBySourceId = new Map(
        Array.from(siblingChildNodeIdsBySourceId, ([sourceId, childNodeIds]) => [
          sourceId,
          Array.from(childNodeIds).sort((left, right) => {
            const leftLabel = labelByNodeId.get(left) ?? left;
            const rightLabel = labelByNodeId.get(right) ?? right;
            return leftLabel < rightLabel ? -1 : leftLabel > rightLabel ? 1 : left < right ? -1 : left > right ? 1 : 0;
          }),
        ]),
      );
      const siblingSummaryBySourceKey = new Map<
        string,
        { readonly count: number; readonly firstNodeIds: readonly string[] }
      >();
      const nextRenderedIndividuals = baseRenderedIndividuals.map((rendered) => {
        const relationships = relationshipsByNodeId.get(rendered.layoutNode.node.id);
        const relationshipText = [
          ['Parents', relationships?.parents],
          ['Partners', relationships?.partners],
          ['Children', relationships?.children],
        ].reduce<string[]>((parts, [name, nodeIds]) => {
          const labels = Array.from(nodeIds ?? [])
            .map((nodeId) => labelByNodeId.get(nodeId) ?? nodeId)
            .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
          if (labels.length > 0) {
            parts.push(
              `${String(name)}: ${labels.slice(0, 20).join(', ')}${
                labels.length > 20 ? `, and ${labels.length - 20} more` : ''
              }`,
            );
          }
          return parts;
        }, []);
        const siblingSourceIds = Array.from(
          siblingSourceIdsByChildNodeId.get(rendered.layoutNode.node.id) ?? [],
        ).sort();
        const siblingSourceKey = JSON.stringify(siblingSourceIds);
        let siblingSummary = siblingSummaryBySourceKey.get(siblingSourceKey);
        if (!siblingSummary) {
          const siblingSources = siblingSourceIds
            .map((sourceId) => ({
              childNodeIds: siblingChildNodeIdsBySourceId.get(sourceId) ?? new Set<string>(),
              sortedChildNodeIds: sortedSiblingChildNodeIdsBySourceId.get(sourceId) ?? [],
            }))
            .sort((left, right) => right.childNodeIds.size - left.childNodeIds.size);
          const baseChildNodeIds = siblingSources[0]?.childNodeIds ?? new Set<string>();
          const additionalChildNodeIds = new Set<string>();
          siblingSources.slice(1).forEach((source) => {
            source.childNodeIds.forEach((childNodeId) => {
              if (!baseChildNodeIds.has(childNodeId)) additionalChildNodeIds.add(childNodeId);
            });
          });
          const firstNodeIds = Array.from(
            new Set(siblingSources.flatMap((source) => source.sortedChildNodeIds.slice(0, 21))),
          )
            .sort((left, right) => {
              const leftLabel = labelByNodeId.get(left) ?? left;
              const rightLabel = labelByNodeId.get(right) ?? right;
              return leftLabel < rightLabel
                ? -1
                : leftLabel > rightLabel
                  ? 1
                  : left < right
                    ? -1
                    : left > right
                      ? 1
                      : 0;
            })
            .slice(0, 21);
          siblingSummary = {
            count: baseChildNodeIds.size + additionalChildNodeIds.size,
            firstNodeIds,
          };
          siblingSummaryBySourceKey.set(siblingSourceKey, siblingSummary);
        }
        const siblingCount = Math.max(0, siblingSummary.count - 1);
        if (siblingCount > 0) {
          const siblingLabels = siblingSummary.firstNodeIds
            .filter((nodeId) => nodeId !== rendered.layoutNode.node.id)
            .slice(0, 20)
            .map((nodeId) => labelByNodeId.get(nodeId) ?? nodeId);
          relationshipText.push(
            `Siblings: ${siblingLabels.join(', ')}${siblingCount > 20 ? `, and ${siblingCount - 20} more` : ''}`,
          );
        }
        const missingParentRoles = Array.from(relationships?.missingParentRoles ?? []).sort();
        if (missingParentRoles.length > 0) {
          relationshipText.push(`Missing parents: ${missingParentRoles.join(', ')}`);
        }
        const focusRelationText =
          rendered.layoutNode.relation === 'relative'
            ? ''
            : `, ${rendered.layoutNode.relation}${
                rendered.layoutNode.generationOffset === null
                  ? ''
                  : `, generation ${rendered.layoutNode.generationOffset}`
              }`;
        const defaultAriaLabel = `${rendered.label}${
          rendered.description.length > 0 ? `, ${rendered.description}` : ''
        }${focusRelationText}${rendered.layoutNode.node.resolution === 'unresolved' ? ', unresolved' : ''}${
          relationshipText.length > 0 ? `. ${relationshipText.join('. ')}` : ''
        }`;
        const customAriaLabel = options.getAriaLabel?.(rendered.individual, rendered.layoutNode);
        this.#assertActive();
        return {
          ...rendered,
          ariaLabel:
            typeof customAriaLabel === 'string' && customAriaLabel.trim().length > 0
              ? customAriaLabel
              : defaultAriaLabel,
        };
      });
      const svgNode = svg.node();
      const defsNode = defs.node();
      if (!svgNode || !defsNode) {
        throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
      }
      const idDocument = container.ownerDocument;
      const idRoot = container.getRootNode();
      const currentInstanceSelector = `[data-kinship-graph-instance="${this.#instanceId}"], [id^="kinship-graph-${this.#instanceId}-"]`;
      const currentInstanceElements = new Set<Element>(idDocument.querySelectorAll(currentInstanceSelector));
      if ('querySelectorAll' in idRoot) {
        (idRoot as ParentNode)
          .querySelectorAll<Element>(currentInstanceSelector)
          .forEach((element) => currentInstanceElements.add(element));
      }
      if ('matches' in idRoot && (idRoot as Element).matches(currentInstanceSelector)) {
        currentInstanceElements.add(idRoot as Element);
      }
      const ownedInstanceElements = new Set<Element>([svgNode]);
      const ownedTitle = svgNode.querySelector<SVGTitleElement>(':scope > title');
      const ownedDescription = svgNode.querySelector<SVGDescElement>(':scope > desc');
      if (ownedTitle?.id === `kinship-graph-${this.#instanceId}-title`) {
        ownedInstanceElements.add(ownedTitle);
      }
      if (ownedDescription?.id === `kinship-graph-${this.#instanceId}-description`) {
        ownedInstanceElements.add(ownedDescription);
      }
      const currentOwnedClipIds = new Set([
        ...(this.#textClipId ? [this.#textClipId] : []),
        ...this.#clipIdByOccurrenceId.values(),
      ]);
      const ownedTextClipById = new Map<string, Element>();
      const ownedImageClipById = new Map<string, Element>();
      Array.from(defsNode.children).forEach((element) => {
        if (
          element.namespaceURI === 'http://www.w3.org/2000/svg' &&
          element.localName === 'clipPath' &&
          currentOwnedClipIds.has(element.id)
        ) {
          if (element.classList.contains('kinship-graph__text-clip')) {
            ownedTextClipById.set(element.id, element);
            ownedInstanceElements.add(element);
          }
          if (element.classList.contains('kinship-graph__image-clip')) {
            ownedImageClipById.set(element.id, element);
            ownedInstanceElements.add(element);
          }
        }
      });
      const hasExternalInstanceCollision = Array.from(currentInstanceElements).some(
        (element) => !ownedInstanceElements.has(element),
      );
      const storedDestinationInstanceId = Reflect.get(idDocument, KinshipGraph.#documentInstanceCounterKey) as unknown;
      if (hasExternalInstanceCollision) {
        let replacementInstanceId =
          typeof storedDestinationInstanceId === 'number' &&
          Number.isSafeInteger(storedDestinationInstanceId) &&
          storedDestinationInstanceId > 0 &&
          storedDestinationInstanceId < Number.MAX_SAFE_INTEGER
            ? storedDestinationInstanceId
            : Math.max(KinshipGraph.#nextInstanceId, this.#instanceId + 1);
        let replacementInstanceOccupied = true;
        while (replacementInstanceOccupied) {
          const replacementSelector = `[data-kinship-graph-instance="${replacementInstanceId}"], [id^="kinship-graph-${replacementInstanceId}-"]`;
          replacementInstanceOccupied =
            idDocument.querySelector(replacementSelector) !== null ||
            ('querySelector' in idRoot && (idRoot as ParentNode).querySelector(replacementSelector) !== null) ||
            ('matches' in idRoot && (idRoot as Element).matches(replacementSelector));
          if (replacementInstanceOccupied) replacementInstanceId += 1;
        }
        this.#instanceId = replacementInstanceId;
        KinshipGraph.#nextInstanceId = Math.max(KinshipGraph.#nextInstanceId, replacementInstanceId + 1);
        Reflect.set(idDocument, KinshipGraph.#documentInstanceCounterKey, replacementInstanceId + 1);
        svg.attr('data-kinship-graph-instance', String(replacementInstanceId));
        svg.select<SVGTitleElement>(':scope > title').attr('id', `kinship-graph-${replacementInstanceId}-title`);
        descriptionElement.attr('id', `kinship-graph-${replacementInstanceId}-description`);
        nextClipIdByOccurrenceId.clear();
        nextClipId = 1;
      } else {
        const destinationHighWater =
          typeof storedDestinationInstanceId === 'number' &&
          Number.isSafeInteger(storedDestinationInstanceId) &&
          storedDestinationInstanceId > this.#instanceId &&
          storedDestinationInstanceId < Number.MAX_SAFE_INTEGER
            ? storedDestinationInstanceId
            : this.#instanceId + 1;
        Reflect.set(idDocument, KinshipGraph.#documentInstanceCounterKey, destinationHighWater);
        KinshipGraph.#nextInstanceId = Math.max(KinshipGraph.#nextInstanceId, destinationHighWater);
      }

      const clipPrefix = `kinship-graph-${this.#instanceId}-clip-`;
      const clipSelector = `[id^="${clipPrefix}"]`;
      const clipElementsById = new Map<string, Set<Element>>();
      const clipElements = new Set<Element>(idDocument.querySelectorAll(clipSelector));
      if ('querySelectorAll' in idRoot) {
        (idRoot as ParentNode).querySelectorAll<Element>(clipSelector).forEach((element) => clipElements.add(element));
      }
      if ('matches' in idRoot && (idRoot as Element).matches(clipSelector)) {
        clipElements.add(idRoot as Element);
      }
      clipElements.forEach((element) => {
        const matchingElements = clipElementsById.get(element.id) ?? new Set<Element>();
        matchingElements.add(element);
        clipElementsById.set(element.id, matchingElements);
      });
      const reservedClipIds = new Set<string>();
      let nextTextClipId = hasExternalInstanceCollision ? null : this.#textClipId;
      if (nextTextClipId) {
        const matchingElements = clipElementsById.get(nextTextClipId);
        const ownedTextClip = ownedTextClipById.get(nextTextClipId);
        if (matchingElements?.size !== 1 || !ownedTextClip || !matchingElements.has(ownedTextClip)) {
          nextTextClipId = null;
        }
      }
      if (!nextTextClipId) {
        do {
          nextTextClipId = `${clipPrefix}${nextClipId}`;
          nextClipId += 1;
        } while (clipElementsById.has(nextTextClipId) || reservedClipIds.has(nextTextClipId));
      }
      reservedClipIds.add(nextTextClipId);
      const allocatedRenderedIndividuals = nextRenderedIndividuals.map((rendered) => {
        let clipId = nextClipIdByOccurrenceId.get(rendered.layoutNode.occurrenceId);
        if (clipId) {
          const matchingElements = clipElementsById.get(clipId);
          const ownedImageClip = ownedImageClipById.get(clipId);
          if (
            matchingElements?.size !== 1 ||
            !ownedImageClip ||
            !matchingElements.has(ownedImageClip) ||
            reservedClipIds.has(clipId)
          ) {
            nextClipIdByOccurrenceId.delete(rendered.layoutNode.occurrenceId);
            clipId = undefined;
          }
        }
        if (!clipId) {
          do {
            clipId = `${clipPrefix}${nextClipId}`;
            nextClipId += 1;
          } while (clipElementsById.has(clipId) || reservedClipIds.has(clipId));
          nextClipIdByOccurrenceId.set(rendered.layoutNode.occurrenceId, clipId);
        }
        reservedClipIds.add(clipId);
        return {
          ...rendered,
          clipId,
        };
      });
      const spatiallyOrderedIndividuals = allocatedRenderedIndividuals
        .slice()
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
      const nextRovingOccurrenceId =
        (activeOccurrenceId && currentOccurrenceIds.has(activeOccurrenceId) ? activeOccurrenceId : null) ??
        allocatedRenderedIndividuals.find((rendered) => rendered.layoutNode.focused)?.layoutNode.occurrenceId ??
        (this.#rovingOccurrenceId && currentOccurrenceIds.has(this.#rovingOccurrenceId)
          ? this.#rovingOccurrenceId
          : null) ??
        spatiallyOrderedIndividuals[0]?.layoutNode.occurrenceId ??
        null;

      this.#assertActive();
      this.#clipIdByOccurrenceId.clear();
      nextClipIdByOccurrenceId.forEach((clipId, occurrenceId) => this.#clipIdByOccurrenceId.set(occurrenceId, clipId));
      this.#textClipId = nextTextClipId;
      this.#nextClipId = nextClipId;
      this.#layout = layout;
      this.#renderedIndividuals = spatiallyOrderedIndividuals;
      this.#rovingOccurrenceId = nextRovingOccurrenceId;
      this.#viewportFitted = false;

      descriptionElement.text(layoutDescription);
      this.#renderEdges(layout.edges);
      this.#renderFamilies(layout.families);
      this.#renderNodes(spatiallyOrderedIndividuals);
      let callbackFailed = false;
      let callbackRecoveryFailed = false;
      let callbackError: unknown;
      try {
        if (options.renderEdge) {
          edgeLayer
            .selectAll<SVGPathElement, KinshipGraphLayoutEdge>('path.kinship-graph__edge')
            .each((layoutEdge, index, nodes) => {
              const element = nodes[index];
              if (element) {
                options.renderEdge?.({ element, layoutEdge });
                this.#assertActive();
              }
            });
        }
        if (options.renderFamily) {
          familyLayer
            .selectAll<SVGGElement, KinshipGraphLayoutFamily>('g.kinship-graph__family')
            .each((layoutFamily, index, nodes) => {
              const element = nodes[index];
              if (element) {
                options.renderFamily?.({ element, layoutFamily });
                this.#assertActive();
              }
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
                this.#assertActive();
              }
            });
        }
      } catch (error) {
        callbackFailed = true;
        callbackError = error;
        if (!this.#destroyed) {
          try {
            const svgNode = svg.node();
            const zoomStateNode = zoomState.node();
            const viewportNode = viewportElement.node();
            const descriptionNode = descriptionElement.node();
            const defsNode = defs.node();
            const edgeLayerNode = edgeLayer.node();
            const familyLayerNode = familyLayer.node();
            const nodeLayerNode = nodeLayer.node();
            if (
              !svgNode ||
              !zoomStateNode ||
              !viewportNode ||
              !descriptionNode ||
              !defsNode ||
              !edgeLayerNode ||
              !familyLayerNode ||
              !nodeLayerNode
            ) {
              throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
            }
            container.appendChild(svgNode);
            svgNode.appendChild(descriptionNode);
            svgNode.appendChild(defsNode);
            svgNode.appendChild(zoomStateNode);
            svgNode.appendChild(viewportNode);
            viewportNode.appendChild(edgeLayerNode);
            viewportNode.appendChild(familyLayerNode);
            viewportNode.appendChild(nodeLayerNode);
            viewportElement.attr('class', 'kinship-graph__viewport');
            zoomState
              .attr('class', 'kinship-graph__zoom-state')
              .attr('aria-hidden', 'true')
              .attr('pointer-events', 'none');
            edgeLayer.attr('class', 'kinship-graph__edges').attr('aria-hidden', 'true');
            familyLayer.attr('class', 'kinship-graph__families').attr('aria-hidden', 'true');
            nodeLayer.attr('class', 'kinship-graph__nodes').attr('aria-hidden', null);
            descriptionElement.text(layoutDescription);
            defs.selectAll<SVGElement, unknown>('*').on('.kinship-graph', null).datum(null).remove();
            edgeLayer.selectAll<SVGElement, unknown>('*').on('.kinship-graph', null).datum(null).remove();
            familyLayer.selectAll<SVGElement, unknown>('*').on('.kinship-graph', null).datum(null).remove();
            nodeLayer.selectAll<SVGElement, unknown>('*').on('.kinship-graph', null).datum(null).remove();
            this.#renderEdges(layout.edges);
            this.#renderFamilies(layout.families);
            this.#renderNodes(spatiallyOrderedIndividuals);
          } catch {
            callbackRecoveryFailed = true;
          }
        }
      }

      if (callbackFailed && (this.#destroyed || callbackRecoveryFailed)) throw callbackError;
      if (this.#destroyed) {
        throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
      }

      try {
        edgeLayer
          .selectAll<SVGGElement, KinshipGraphLayoutEdge>('g.kinship-graph__edge-route')
          .each((layoutEdge, index, nodes) => {
            const route = nodes[index];
            const main = route?.querySelector<SVGPathElement>('path.kinship-graph__edge');
            const halo = route?.querySelector<SVGPathElement>('path.kinship-graph__edge-halo');
            if (!main || !halo) return;
            const fallbackStrokeWidth = layoutEdge.edge.kind === 'partner' ? 2.25 : 2.75;
            const ownerWindow = main.ownerDocument.defaultView;
            const attributeStrokeWidth = main.getAttribute('stroke-width');
            const trimmedAttributeStrokeWidth = attributeStrokeWidth?.trim() ?? '';
            const parsedAttributeStrokeWidth = Number.parseFloat(trimmedAttributeStrokeWidth);
            const attributeStartsWithNumber = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/iu.test(
              trimmedAttributeStrokeWidth,
            );
            const attributeStrokeWidthIsValid =
              attributeStrokeWidth === null ||
              (trimmedAttributeStrokeWidth.length > 0 &&
                ownerWindow?.CSS?.supports('stroke-width', trimmedAttributeStrokeWidth) === true &&
                (!attributeStartsWithNumber ||
                  (Number.isFinite(parsedAttributeStrokeWidth) && parsedAttributeStrokeWidth >= 0)));
            let computedStyle = ownerWindow?.getComputedStyle(main);
            let computedStrokeWidthToken = computedStyle?.strokeWidth.trim() ?? '';
            let parsedComputedStrokeWidth = Number.parseFloat(computedStrokeWidthToken);
            let computedStartsWithNumber = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/iu.test(
              computedStrokeWidthToken,
            );
            let computedStrokeWidthIsValid =
              computedStrokeWidthToken.length > 0 &&
              ownerWindow?.CSS?.supports('stroke-width', computedStrokeWidthToken) === true &&
              (!computedStartsWithNumber ||
                (Number.isFinite(parsedComputedStrokeWidth) && parsedComputedStrokeWidth >= 0));
            if (!attributeStrokeWidthIsValid || !computedStrokeWidthIsValid) {
              main.setAttribute('stroke-width', String(fallbackStrokeWidth));
              computedStyle = ownerWindow?.getComputedStyle(main);
              computedStrokeWidthToken = computedStyle?.strokeWidth.trim() ?? '';
              parsedComputedStrokeWidth = Number.parseFloat(computedStrokeWidthToken);
              computedStartsWithNumber = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/iu.test(computedStrokeWidthToken);
              computedStrokeWidthIsValid =
                computedStrokeWidthToken.length > 0 &&
                ownerWindow?.CSS?.supports('stroke-width', computedStrokeWidthToken) === true &&
                (!computedStartsWithNumber ||
                  (Number.isFinite(parsedComputedStrokeWidth) && parsedComputedStrokeWidth >= 0));
            }
            const effectiveStrokeWidthToken = computedStrokeWidthIsValid
              ? computedStrokeWidthToken
              : `${fallbackStrokeWidth}px`;
            const computedOpacity = Number.parseFloat(computedStyle?.opacity ?? '');
            const computedStrokeOpacity = Number.parseFloat(computedStyle?.strokeOpacity ?? '');
            const computedStroke = computedStyle?.stroke ?? '';
            const transparentStroke =
              computedStroke === 'transparent' ||
              /rgba\([^)]*,\s*0(?:\.0+)?\s*\)$/u.test(computedStroke) ||
              /\/\s*0(?:\.0+)?\s*\)$/u.test(computedStroke);
            const hidden =
              computedStyle?.display === 'none' ||
              computedStyle?.visibility === 'hidden' ||
              computedStyle?.visibility === 'collapse' ||
              computedStroke === 'none' ||
              transparentStroke ||
              (Number.isFinite(computedOpacity) && computedOpacity <= 0) ||
              (Number.isFinite(computedStrokeOpacity) && computedStrokeOpacity <= 0) ||
              (Number.isFinite(parsedComputedStrokeWidth) && parsedComputedStrokeWidth <= 0);
            select(halo)
              .attr('display', hidden ? 'none' : null)
              .attr('stroke-width', `calc(${effectiveStrokeWidthToken} + 4px)`);
          });
        this.#syncViewport();
        if (initialFitTransform) {
          if (this.#zoomEnabled) {
            zoomState.call(zoomBehavior.transform, initialFitTransform);
          } else {
            viewportElement.attr('transform', initialFitTransform.toString());
          }
          this.#viewportFitted = true;
        }
        const focusRecoveryOccurrenceId =
          callbackFailed && activeOccurrenceId && currentOccurrenceIds.has(activeOccurrenceId)
            ? activeOccurrenceId
            : activeOccurrenceId && !currentOccurrenceIds.has(activeOccurrenceId)
              ? nextRovingOccurrenceId
              : null;
        if (focusRecoveryOccurrenceId) {
          nodeLayer
            .selectAll<SVGGElement, KinshipGraphRenderedIndividual<TIndividual>>('g.kinship-graph__node')
            .nodes()
            .find((element) => element.getAttribute('data-occurrence-id') === focusRecoveryOccurrenceId)
            ?.focus({ preventScroll: true });
        }
      } catch (error) {
        if (callbackFailed) throw callbackError;
        throw error;
      }
      if (callbackFailed) throw callbackError;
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
    if (!this.#layout) return;
    const svg = this.#svg;
    const zoomState = this.#zoomState;
    const viewportElement = this.#viewport;
    const zoomBehavior = this.#zoomBehavior;
    if (!svg || !zoomState || !viewportElement || !zoomBehavior) {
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
    const scaledWidth = this.#layout.width * scale;
    const scaledHeight = this.#layout.height * scale;
    const translateX = (viewport.width - scaledWidth) / 2;
    const translateY = (viewport.height - scaledHeight) / 2;
    if (![scale, scaledWidth, scaledHeight, translateX, translateY].every(Number.isFinite)) {
      throw new KinshipGraphError(
        'INVALID_OPTIONS',
        'The configured layout and zoom range cannot produce a finite fit transform.',
        {
          option: 'fit',
        },
      );
    }
    const transform = zoomIdentity.translate(translateX, translateY).scale(scale);
    if (this.#zoomEnabled) {
      zoomState.call(zoomBehavior.transform, transform);
    } else {
      viewportElement.attr('transform', transform.toString());
    }
    this.#viewportFitted = true;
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
    const zoomState = this.#zoomState;
    const zoomBehavior = this.#zoomBehavior;
    if (!zoomState || !zoomBehavior) {
      throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
    }
    zoomState.call(zoomBehavior.scaleBy, factor);
    this.#viewportFitted = false;
  }

  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    const svg = this.#svg;
    const zoomState = this.#zoomState;
    const zoomBehavior = this.#zoomBehavior;
    const svgNode = svg?.node() as
      | (SVGSVGElement & {
          readonly __on?: readonly KinshipGraphD3ListenerSnapshot[];
        })
      | null
      | undefined;
    const zoomStateNode = zoomState?.node() as
      | (SVGGElement & {
          readonly __on?: readonly KinshipGraphD3ListenerSnapshot[];
          __zooming?: {
            wheel?: ReturnType<typeof setTimeout> | null;
          };
        })
      | null
      | undefined;
    zoomBehavior?.on('.kinship-graph', null).filter(KinshipGraph.#filterZoomEvent);
    zoomState?.interrupt();
    const mouseGesture = this.#mouseGesture;
    if (mouseGesture) {
      const eventTarget = mouseGesture.view as Window & {
        readonly __on?: readonly KinshipGraphD3ListenerSnapshot[];
      };
      const lease = mouseGesture.lease;
      const coordinator = lease?.coordinator;
      const ownsCurrentMouseGesture = lease
        ? coordinator?.ownerToken === lease.token
        : mouseGesture.listeners
            .filter((snapshot) => snapshot.name === 'zoom')
            .some((snapshot) =>
              eventTarget.__on?.some(
                (record) =>
                  record.type === snapshot.type &&
                  record.name === snapshot.name &&
                  record.listener === snapshot.listener,
              ),
            );
      if (ownsCurrentMouseGesture) {
        mouseGesture.listeners.forEach((snapshot) => {
          const current = eventTarget.__on?.find(
            (record) => record.type === snapshot.type && record.name === snapshot.name,
          );
          if (current?.listener !== snapshot.listener) return;
          select(mouseGesture.view).on(`${snapshot.type}.${snapshot.name}`, null);
        });
      }
      if (lease && coordinator?.ownerToken === lease.token) {
        if (coordinator.mouseupListener) {
          coordinator.view.removeEventListener('mouseup', coordinator.mouseupListener, true);
        }
        if (mouseGesture.fallbackActive) {
          const style = coordinator.root.style as CSSStyleDeclaration & {
            MozUserSelect: string;
          };
          if (style.MozUserSelect === coordinator.expectedMozUserSelect) {
            style.MozUserSelect = coordinator.restoreMozUserSelect;
          }
          if (
            Object.hasOwn(coordinator.root, '__noselect') &&
            Object.is(coordinator.root.__noselect, coordinator.expectedNoSelect)
          ) {
            if (coordinator.restoreNoSelectHadOwn) {
              coordinator.root.__noselect = coordinator.restoreNoSelect;
            } else {
              Reflect.deleteProperty(coordinator.root, '__noselect');
            }
          }
        }
        coordinator.ownerToken = null;
        coordinator.ownerGestureWindow = null;
        coordinator.ownerListeners = [];
        if (Reflect.get(coordinator.view, KinshipGraph.#mouseFallbackCoordinatorKey) === coordinator) {
          Reflect.deleteProperty(coordinator.view, KinshipGraph.#mouseFallbackCoordinatorKey);
        }
      }
      mouseGesture.gestureWindow.clear();
    }
    this.#mouseGesture = null;
    this.#pendingGestureWindow?.clear();
    this.#pendingGestureWindow = null;
    const pendingMouseFallbackLease = this.#pendingMouseFallbackLease;
    if (pendingMouseFallbackLease && pendingMouseFallbackLease.coordinator.ownerToken === null) {
      const coordinator = pendingMouseFallbackLease.coordinator;
      if (coordinator.mouseupListener) {
        coordinator.view.removeEventListener('mouseup', coordinator.mouseupListener, true);
      }
      if (Reflect.get(coordinator.view, KinshipGraph.#mouseFallbackCoordinatorKey) === coordinator) {
        Reflect.deleteProperty(coordinator.view, KinshipGraph.#mouseFallbackCoordinatorKey);
      }
      coordinator.ownerGestureWindow = null;
      coordinator.ownerListeners = [];
    }
    this.#pendingMouseFallbackLease = null;
    this.#rootZoomListeners.forEach((snapshot) => {
      const current = svgNode?.__on?.find((record) => record.type === snapshot.type && record.name === snapshot.name);
      if (current?.listener === snapshot.listener) svg?.on(`${snapshot.type}.${snapshot.name}`, null);
    });
    this.#rootZoomListeners = [];
    if (this.#panClickTimer !== null) {
      clearTimeout(this.#panClickTimer);
      this.#panClickTimer = null;
    }
    this.#suppressPanClick = false;
    if (svgNode && this.#panClickListener) {
      svgNode.removeEventListener('click', this.#panClickListener, true);
    }
    this.#panClickListener = null;
    svg?.selectAll<SVGElement, unknown>('*').on('.kinship-graph', null).datum(null);
    zoomState?.on('.zoom', null).datum(null);
    const zoomGesture = zoomStateNode?.__zooming;
    const wheelTimer = zoomGesture?.wheel;
    if (zoomGesture && wheelTimer !== undefined && wheelTimer !== null) {
      clearTimeout(wheelTimer);
      zoomGesture.wheel = null;
    }
    if (zoomStateNode) {
      Reflect.deleteProperty(zoomStateNode, '__zooming');
      Reflect.deleteProperty(zoomStateNode, '__zoom');
    }
    svg?.datum(null).remove();
    this.#layout = null;
    this.#renderedIndividuals = [];
    this.#clipIdByOccurrenceId.clear();
    this.#textClipId = null;
    this.#rovingOccurrenceId = null;
    this.#container = null;
    this.#options = null;
    this.#svg = null;
    this.#zoomState = null;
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
    if (!edgeLayer) {
      throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
    }
    const routes = edgeLayer
      .selectAll<SVGGElement, KinshipGraphLayoutEdge>('g.kinship-graph__edge-route')
      .data(layoutEdges, (edge) => edge.occurrenceId)
      .join(
        (enter) => {
          const group = enter.append('g').attr('class', 'kinship-graph__edge-route');
          group
            .append('path')
            .attr('class', 'kinship-graph__edge-halo')
            .attr('fill', 'none')
            .attr('stroke-linecap', 'round')
            .attr('stroke-linejoin', 'round')
            .attr('vector-effect', 'non-scaling-stroke')
            .attr('pointer-events', 'none')
            .attr('aria-hidden', 'true');
          group
            .append('path')
            .attr('class', 'kinship-graph__edge')
            .attr('fill', 'none')
            .attr('stroke-linecap', 'round')
            .attr('stroke-linejoin', 'round')
            .attr('vector-effect', 'non-scaling-stroke')
            .attr('aria-hidden', 'true');
          return group;
        },
        (update) => update,
        (exit) => {
          exit.selectAll<SVGElement, unknown>('*').on('.kinship-graph', null).datum(null);
          exit.on('.kinship-graph', null).datum(null);
          return exit.remove();
        },
      );
    routes
      .select<SVGPathElement>('path.kinship-graph__edge-halo')
      .attr('d', (edge) => edge.path)
      .attr('stroke', 'var(--kinship-graph-edge-halo, var(--kinship-graph-background, #eef7f3))')
      .attr('stroke-width', (edge) => (edge.edge.kind === 'partner' ? 6.25 : 6.75));
    routes
      .select<SVGPathElement>('path.kinship-graph__edge')
      .attr('class', (edge) => `kinship-graph__edge kinship-graph__edge--${edge.edge.kind}`)
      .attr('data-edge-kind', (edge) => edge.edge.kind)
      .attr('d', (edge) => edge.path)
      .attr('stroke', (edge) =>
        edge.edge.kind === 'partner'
          ? 'var(--kinship-graph-partner-line, #677b75)'
          : 'var(--kinship-graph-child-line, #17849a)',
      )
      .attr('stroke-width', (edge) => (edge.edge.kind === 'partner' ? 2.25 : 2.75));
    routes.order();
  }

  #renderFamilies(layoutFamilies: readonly KinshipGraphLayoutFamily[]): void {
    const familyLayer = this.#familyLayer;
    if (!familyLayer) {
      throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
    }
    const selection = familyLayer
      .selectAll<SVGGElement, KinshipGraphLayoutFamily>('g.kinship-graph__family')
      .data(layoutFamilies, (family) => family.occurrenceId)
      .join(
        (enter) => {
          const group = enter.append('g').attr('class', 'kinship-graph__family');
          group
            .append('circle')
            .attr('class', 'kinship-graph__junction')
            .attr('r', 4)
            .attr('fill', 'var(--kinship-graph-junction, #17849a)');
          group.append('g').attr('class', 'kinship-graph__missing-parent-stubs');
          return group;
        },
        (update) => update,
        (exit) => {
          exit.selectAll<SVGElement, unknown>('*').on('.kinship-graph', null).datum(null);
          exit.on('.kinship-graph', null).datum(null);
          return exit.remove();
        },
      )
      .attr('transform', (family) => `translate(${family.x} ${family.y})`);

    selection.each((layoutFamily, index, nodes) => {
      const element = nodes[index];
      if (!element) return;
      select(element)
        .select<SVGGElement>('g.kinship-graph__missing-parent-stubs')
        .selectAll<SVGPathElement, string>('path')
        .data(layoutFamily.node.missingParentRoles, (role) => role)
        .join(
          (enter) => enter.append('path'),
          (update) => update,
          (exit) => {
            exit.on('.kinship-graph', null).datum(null);
            return exit.remove();
          },
        )
        .attr('d', (role) => (role === 'father' ? 'M -4 0 H -39' : 'M 4 0 H 39'))
        .attr('fill', 'none')
        .attr('stroke', 'var(--kinship-graph-missing-line, #71827c)')
        .attr('stroke-width', 2)
        .attr('stroke-dasharray', '5 5')
        .attr('vector-effect', 'non-scaling-stroke');
    });
    selection.order();
  }

  #renderNodes(renderedIndividuals: readonly KinshipGraphRenderedIndividual<TIndividual>[]): void {
    const options = this.#options;
    const defs = this.#defs;
    const nodeLayer = this.#nodeLayer;
    const textClipId = this.#textClipId;
    if (!options || !defs || !nodeLayer || !textClipId) {
      throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
    }
    const nodeWidth = options.nodeWidth ?? 144;
    const nodeHeight = options.nodeHeight ?? 148;
    const imageSize = Math.max(0.1, Math.min(88, nodeWidth * 0.62, nodeHeight * 0.52));
    const imageCenterY = -nodeHeight / 2 + nodeHeight * 0.11 + imageSize / 2;
    const labelFontSize = Math.max(0.1, Math.min(14, nodeWidth * 0.14, nodeHeight * 0.095));
    const descriptionFontSize = Math.max(0.1, Math.min(11, nodeWidth * 0.11, nodeHeight * 0.075));
    const labelY = nodeHeight / 2 - Math.max(0.2, nodeHeight * 0.2);
    const descriptionY = nodeHeight / 2 - Math.max(0.1, nodeHeight * 0.07);
    const horizontalTextInset = Math.min(12, nodeWidth / 2);
    const verticalTextInset = Math.min(2, nodeHeight / 2);
    const textClip = defs
      .selectAll<SVGClipPathElement, string>('clipPath.kinship-graph__text-clip')
      .data([textClipId])
      .join((enter) => {
        const clip = enter.append('clipPath').attr('class', 'kinship-graph__text-clip');
        clip.append('rect');
        return clip;
      })
      .attr('id', (id) => id)
      .attr('clipPathUnits', 'userSpaceOnUse');
    textClip
      .select('rect')
      .attr('x', -nodeWidth / 2 + horizontalTextInset)
      .attr('y', -nodeHeight / 2 + verticalTextInset)
      .attr('width', Math.max(0, nodeWidth - horizontalTextInset * 2))
      .attr('height', Math.max(0, nodeHeight - verticalTextInset * 2));
    const clipSelection = defs
      .selectAll<SVGClipPathElement, KinshipGraphRenderedIndividual<TIndividual>>('clipPath.kinship-graph__image-clip')
      .data(renderedIndividuals, (rendered) => rendered.layoutNode.occurrenceId)
      .join(
        (enter) => {
          const clip = enter.append('clipPath').attr('class', 'kinship-graph__image-clip');
          clip.append('circle');
          return clip;
        },
        (update) => update,
        (exit) => {
          exit.selectAll<SVGElement, unknown>('*').on('.kinship-graph', null).datum(null);
          exit.on('.kinship-graph', null).datum(null);
          return exit.remove();
        },
      )
      .attr('id', (rendered) => rendered.clipId);
    clipSelection
      .select('circle')
      .attr('cx', 0)
      .attr('cy', imageCenterY)
      .attr('r', imageSize / 2);

    const selection = nodeLayer
      .selectAll<SVGGElement, KinshipGraphRenderedIndividual<TIndividual>>('g.kinship-graph__node')
      .data(renderedIndividuals, (rendered) => rendered.layoutNode.occurrenceId)
      .join(
        (enter) => {
          const group = enter.append('g').attr('class', 'kinship-graph__node');
          group.append('rect').attr('class', 'kinship-graph__node-card').attr('aria-hidden', 'true');
          group.append('circle').attr('class', 'kinship-graph__avatar-background').attr('aria-hidden', 'true');
          group.append('text').attr('class', 'kinship-graph__avatar-placeholder').attr('aria-hidden', 'true');
          group.append('image').attr('class', 'kinship-graph__avatar').attr('aria-hidden', 'true');
          group.append('text').attr('class', 'kinship-graph__node-label').attr('aria-hidden', 'true');
          group.append('text').attr('class', 'kinship-graph__node-description').attr('aria-hidden', 'true');
          return group;
        },
        (update) => update,
        (exit) => {
          exit.selectAll<SVGElement, unknown>('*').on('.kinship-graph', null).datum(null);
          exit.on('.kinship-graph', null).datum(null);
          return exit.remove();
        },
      )
      .attr(
        'class',
        (rendered) =>
          `kinship-graph__node kinship-graph__node--${rendered.layoutNode.node.resolution}${
            rendered.layoutNode.focused ? ' kinship-graph__node--focused' : ''
          }`,
      )
      .attr('transform', (rendered) => `translate(${rendered.layoutNode.x} ${rendered.layoutNode.y})`)
      .attr('data-individual-id', (rendered) => rendered.layoutNode.node.individualId)
      .attr('data-occurrence-id', (rendered) => rendered.layoutNode.occurrenceId)
      .attr('data-relation', (rendered) => rendered.layoutNode.relation)
      .attr('role', options.onNodeActivate ? 'button' : 'group')
      .attr('aria-label', (rendered) => rendered.ariaLabel)
      .attr('tabindex', (rendered) => (rendered.layoutNode.occurrenceId === this.#rovingOccurrenceId ? 0 : -1))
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
        const element = event.currentTarget as SVGGElement;
        select(element)
          .select<SVGRectElement>('rect.kinship-graph__node-card')
          .attr('stroke', 'var(--kinship-graph-focus, #d65b35)')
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
        const element = event.currentTarget as SVGGElement;
        select(element)
          .select<SVGRectElement>('rect.kinship-graph__node-card')
          .attr(
            'stroke',
            rendered.layoutNode.focused
              ? 'var(--kinship-graph-focus, #d65b35)'
              : 'var(--kinship-graph-node-stroke, #d0ddd8)',
          )
          .attr('stroke-width', rendered.layoutNode.focused ? 3 : 1.5);
      });

    selection
      .select<SVGRectElement>('rect.kinship-graph__node-card')
      .attr('x', -nodeWidth / 2)
      .attr('y', -nodeHeight / 2)
      .attr('width', nodeWidth)
      .attr('height', nodeHeight)
      .attr('rx', Math.max(0.1, Math.min(20, nodeWidth / 7, nodeHeight / 7)))
      .attr('fill', 'var(--kinship-graph-node-fill, #ffffff)')
      .attr('stroke', (rendered, index, nodes) =>
        nodes[index]?.parentElement?.matches(':focus') || rendered.layoutNode.focused
          ? 'var(--kinship-graph-focus, #d65b35)'
          : 'var(--kinship-graph-node-stroke, #d0ddd8)',
      )
      .attr('stroke-width', (rendered, index, nodes) =>
        nodes[index]?.parentElement?.matches(':focus') ? 4 : rendered.layoutNode.focused ? 3 : 1.5,
      )
      .attr('stroke-dasharray', (rendered) => (rendered.layoutNode.node.resolution === 'unresolved' ? '6 4' : null));
    selection
      .select<SVGCircleElement>('circle.kinship-graph__avatar-background')
      .attr('cx', 0)
      .attr('cy', imageCenterY)
      .attr('r', imageSize / 2)
      .attr('fill', (rendered) =>
        rendered.layoutNode.node.gender === 'male'
          ? 'var(--kinship-graph-male, #ddecf7)'
          : rendered.layoutNode.node.gender === 'female'
            ? 'var(--kinship-graph-female, #f2e1ee)'
            : 'var(--kinship-graph-unknown, #e6ece9)',
      );
    selection
      .select<SVGTextElement>('text.kinship-graph__avatar-placeholder')
      .attr('x', 0)
      .attr('y', imageCenterY + imageSize * 0.13)
      .attr('text-anchor', 'middle')
      .attr('font-size', Math.max(0.1, imageSize * 0.34))
      .attr('font-weight', 700)
      .attr('fill', 'var(--kinship-graph-muted-text, #5a6c66)')
      .text((rendered) => rendered.avatarPlaceholder);
    selection
      .select<SVGImageElement>('image.kinship-graph__avatar')
      .attr('x', -imageSize / 2)
      .attr('y', imageCenterY - imageSize / 2)
      .attr('width', imageSize)
      .attr('height', imageSize)
      .attr('preserveAspectRatio', 'xMidYMid slice')
      .attr('clip-path', (rendered) => `url(#${rendered.clipId})`)
      .attr('href', (rendered) => rendered.image)
      .attr('display', (rendered) => (rendered.image ? null : 'none'))
      .attr('data-fallback-attempted', 'false')
      .on('error.kinship-graph', (event: Event, rendered) => {
        const element = event.currentTarget as SVGImageElement;
        const fallback =
          typeof options.defaultImage === 'string' && options.defaultImage.trim().length > 0
            ? options.defaultImage
            : null;
        if (fallback && element.getAttribute('data-fallback-attempted') !== 'true' && rendered.image !== fallback) {
          element.setAttribute('data-fallback-attempted', 'true');
          element.setAttribute('href', fallback);
          return;
        }
        element.setAttribute('display', 'none');
      });
    selection
      .select<SVGTextElement>('text.kinship-graph__node-label')
      .attr('x', 0)
      .attr('y', labelY)
      .attr('text-anchor', 'middle')
      .attr('font-family', 'var(--kinship-graph-font, ui-sans-serif, system-ui, sans-serif)')
      .attr('font-size', labelFontSize)
      .attr('font-weight', 700)
      .attr('fill', 'var(--kinship-graph-text, #18302a)')
      .attr('clip-path', `url(#${textClipId})`)
      .text((rendered) => rendered.visualLabel);
    selection
      .select<SVGTextElement>('text.kinship-graph__node-description')
      .attr('x', 0)
      .attr('y', descriptionY)
      .attr('text-anchor', 'middle')
      .attr('font-family', 'var(--kinship-graph-font, ui-sans-serif, system-ui, sans-serif)')
      .attr('font-size', descriptionFontSize)
      .attr('fill', 'var(--kinship-graph-muted-text, #65756f)')
      .attr('clip-path', `url(#${textClipId})`)
      .text((rendered) => rendered.visualDescription);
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

    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
      return;
    }

    event.preventDefault();
    const ordered = this.#renderedIndividuals
      .slice()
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
    let next =
      event.key === 'Home'
        ? ordered[0]
        : event.key === 'End'
          ? ordered[ordered.length - 1]
          : ordered
              .filter((candidate) => {
                const deltaX = candidate.layoutNode.x - rendered.layoutNode.x;
                const deltaY = candidate.layoutNode.y - rendered.layoutNode.y;
                return (
                  (event.key === 'ArrowLeft' && deltaX < 0) ||
                  (event.key === 'ArrowRight' && deltaX > 0) ||
                  (event.key === 'ArrowUp' && deltaY < 0) ||
                  (event.key === 'ArrowDown' && deltaY > 0)
                );
              })
              .sort((left, right) => {
                const leftDeltaX = left.layoutNode.x - rendered.layoutNode.x;
                const leftDeltaY = left.layoutNode.y - rendered.layoutNode.y;
                const rightDeltaX = right.layoutNode.x - rendered.layoutNode.x;
                const rightDeltaY = right.layoutNode.y - rendered.layoutNode.y;
                const leftPrimary =
                  event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? Math.abs(leftDeltaX) : Math.abs(leftDeltaY);
                const rightPrimary =
                  event.key === 'ArrowLeft' || event.key === 'ArrowRight'
                    ? Math.abs(rightDeltaX)
                    : Math.abs(rightDeltaY);
                const leftSecondary =
                  event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? Math.abs(leftDeltaY) : Math.abs(leftDeltaX);
                const rightSecondary =
                  event.key === 'ArrowLeft' || event.key === 'ArrowRight'
                    ? Math.abs(rightDeltaY)
                    : Math.abs(rightDeltaX);
                const leftAlignment = leftSecondary / Math.max(1, leftPrimary);
                const rightAlignment = rightSecondary / Math.max(1, rightPrimary);
                const leftDistance = Math.hypot(leftDeltaX, leftDeltaY);
                const rightDistance = Math.hypot(rightDeltaX, rightDeltaY);
                return (
                  leftAlignment - rightAlignment ||
                  leftDistance - rightDistance ||
                  leftPrimary - rightPrimary ||
                  (left.layoutNode.node.id < right.layoutNode.node.id
                    ? -1
                    : left.layoutNode.node.id > right.layoutNode.node.id
                      ? 1
                      : 0)
                );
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
      .attr('tabindex', (rendered) => (rendered.layoutNode.occurrenceId === occurrenceId ? 0 : -1));
  }

  #syncViewport(): void {
    if (this.#destroyed) return;
    const svg = this.#svg;
    if (!svg) return;
    const viewport = this.#viewportSize();
    svg.attr('viewBox', `0 0 ${viewport.width} ${viewport.height}`).attr('height', viewport.height);
  }

  #viewportSize(): { readonly width: number; readonly height: number } {
    const container = this.#container;
    if (!container) {
      throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
    }
    const bounds = container.getBoundingClientRect();
    const width = container.clientWidth > 0 ? container.clientWidth : bounds.width > 0 ? bounds.width : 800;
    return {
      width,
      height: this.#height,
    };
  }

  #assertActive(): void {
    if (this.#destroyed) {
      throw new KinshipGraphError('DESTROYED', 'This KinshipGraph instance has been destroyed.');
    }
  }
}
