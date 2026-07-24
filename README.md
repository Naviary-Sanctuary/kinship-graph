# kinship-graph

Deterministic, framework-independent SVG rendering for
[`@naviary-sanctuary/kinship`](https://github.com/Naviary-Sanctuary/kinship)
schema version 1.

`kinship-graph` validates a renderer-neutral kinship graph, projects an optional
focus view, calculates a static layout, and renders it with D3. It preserves
family junctions, disconnected components, unresolved individuals, and opaque
source IDs without reconstructing biological meaning in the browser.

This package does not build or verify parentage, calculate kinship or inbreeding
coefficients, infer marriage, or make breeding decisions. Produce topology with
`@naviary-sanctuary/kinship` on a trusted backend boundary, then send its
successful `graph` result and an explicit presentation DTO to the frontend.

## Install

D3 is a peer dependency and must be installed by the application.

```sh
bun add @naviary-sanctuary/kinship-graph d3
```

```sh
npm install @naviary-sanctuary/kinship-graph d3
```

The package is ESM-only. Node.js 20.19 or newer is required for server-side
layout. Bun 1.2 or newer is supported by the development toolchain.

## Quick start

```ts
import {
  KinshipGraph,
  KinshipGraphError,
  type KinshipGraphData,
  type KinshipGraphIndividual,
} from '@naviary-sanctuary/kinship-graph';

interface ParrotCard extends KinshipGraphIndividual {
  readonly morph: string;
}

declare const graph: KinshipGraphData;
declare const individuals: readonly ParrotCard[];

const renderer = new KinshipGraph<ParrotCard>('#pedigree', {
  ariaLabel: 'Breeding pedigree',
  getDescription: (individual) => individual?.morph,
  onNodeActivate: ({ layoutNode }) => {
    console.log(layoutNode.node.individualId);
  },
});

try {
  const layout = renderer.render({
    graph,
    individuals,
    focusId: 'NAV-B-26-GCC-001',
    depth: 4,
  });

  console.log(layout.width, layout.height);
} catch (error) {
  if (error instanceof KinshipGraphError) {
    console.error(error.code, error.details);
  } else {
    throw error;
  }
}

// Call this when the view is permanently unmounted.
renderer.destroy();
```

The container may be an `HTMLElement` or a selector resolving to one existing
HTML element. Browser construction requires `document`; import
`KinshipGraphLayoutEngine` from the DOM-free `/layout` entrypoint during SSR.

## Input contract

`KinshipGraphData` is a structural mirror of the `kinship` schema version 1
wire contract:

```ts
interface KinshipGraphData {
  readonly schemaVersion: 1;
  readonly nodes: readonly (KinshipGraphIndividualNode | KinshipGraphFamilyNode)[];
  readonly edges: readonly (KinshipGraphPartnerEdge | KinshipGraphChildEdge)[];
  readonly components: readonly KinshipGraphComponent[];
}
```

Pass only the `graph` from a successful `Kinship.build()` result. The renderer
performs runtime structural and schema-consistency validation because network
responses and JavaScript callers can bypass TypeScript. It verifies graph
invariants emitted by `kinship`, but it cannot establish biological truth;
parentage and breeding decisions remain the responsibility of the backend
domain.

Graph node, edge, and component IDs are opaque. `kinship-graph` never parses
their current string encoding.

Supported option, render-input, graph, record, and collection fields are
captured at most once per operation. This keeps runtime validation
deterministic even when JavaScript callers supply accessors instead of plain
data objects. Validation still stops at the first invalid field.

### Presentation data

Presentation records are joined by the stable domain `individualId`:

```ts
interface KinshipGraphIndividual {
  readonly id: string;
  readonly name?: string;
  readonly description?: string | null;
  readonly image?: string | null;
}
```

The generic type may contain additional public fields. Extra fields are exposed
only to callbacks; the default renderer reads `id`, `name`, `description`, and
`image`. Duplicate, padded, empty, or sparse presentation records fail before
DOM updates. Display fields are read lazily only for visible individuals and
only when the corresponding presentation getter is absent or delegates by
returning `undefined`.

Presentation data is optional. Missing data falls back to `individualId`.
Topology nodes marked `resolution: 'unresolved'` remain visible and receive the
default description `Unresolved individual`. An unresolved node has a known ID
but no supplied Parrot record. It is different from a family
`missingParentRoles` entry, which has no individual ID and is rendered as a
dashed family stub.

## Focus and depth

`focusId` is always the source `individualId`, never an opaque graph node ID.

| Input                                   | Projection                                                        |
| --------------------------------------- | ----------------------------------------------------------------- |
| No `focusId`                            | All source components                                             |
| `focusId` without `depth`               | The focus individual's complete connected source component        |
| `focusId` with `depth: 0`               | Focus plus enabled lateral context                                |
| `focusId` with `depth: n`               | Ancestors and descendants within `n` biological parent/child hops |
| `depth` without `focusId`               | Throws `DEPTH_REQUIRES_FOCUS_ID`                                  |
| Partner or sibling option without focus | Throws `FOCUS_OPTIONS_REQUIRE_FOCUS_ID`                           |

A family junction does not consume another hop: parent → family → child is one
biological hop. The same numeric depth is applied in both directions, so depth
2 includes grandparents and grandchildren where they exist.

This focus-relative depth is not the source node's `lineageDepth`.
`lineageDepth` is a founder-relative topology hint and is not a rendered row or
focus distance.

`includePartners` and `includeSiblings` both default to `true` in a depth-limited
focus projection:

- A partner is another individual connected to the same family junction. This
  may be an explicit Pair partner or a co-parent inferred from parentage. The
  renderer deliberately does not call this relationship a spouse.
- Partner expansion is one lateral step from the selected contextual
  individuals. It does not recursively walk through the new partner's other
  relatives.
- Siblings are direct known siblings of the focus individual. Sharing any known
  biological parent is sufficient, including siblings represented by separate
  one-known-parent families. Their descendants are not recursively added.
- When a sibling is represented by a separate family, the shared known parent
  may be included as connector context so the relationship remains visible.
  This connector does not consume depth or recursively expand its other
  relationships.
- Lateral context stays on the corresponding generation and does not consume
  biological depth.

When focus is supplied without depth, the whole connected component is already
selected, so partner and sibling flags cannot narrow it.

Disconnected source components remain separate layout components. A focus view
selects only the component containing the focused individual. There is no
artificial super-root and no component-ID selection option.

## Browser API

### `new KinshipGraph(container, options?)`

Creates one SVG and owns it until `destroy()` is called. Construct one instance
per container.

### `render(input)`

Validates, projects, lays out, and renders the current input. Reusing the same
instance performs keyed D3 updates. It returns the exact static
`KinshipGraphLayout` used for rendering.

### `getLayout()`

Returns the most recently rendered layout or `null`.

### `fit()`

Fits the current layout inside the container using the configured zoom bounds.
It is a no-op before the first render. While the viewport remains fitted,
container resizes recompute the fit. A user pan or zoom preserves the chosen
view across later resizes until `fit()` or the next initially fitted render. A
successful render with `initialFit: false` leaves the new layout unfitted.

### `zoomBy(factor)`

Scales the current viewport by a positive finite factor when zoom is enabled.

### `destroy()`

Disconnects `ResizeObserver`, releases renderer-namespaced listeners and bound
D3 data, removes the owned SVG, clears retained presentation data, and releases
the layout. Keyed exits and failed-render recovery perform the same release on
renderer-owned elements before removing them. Application listeners registered
outside the reserved `.kinship-graph` D3 event namespace, and external
references added by custom callbacks, remain application-owned. The method also
releases an active D3 gesture without removing application listeners that
existed before, or replaced D3's window listeners during, the gesture. Renderer
zoom transitions live on an internal state element, so application transitions
attached to the public SVG remain application-owned. It is idempotent. Calling
`render()`, `fit()`, or `zoomBy()` afterwards throws `DESTROYED`.

## Options

Layout options apply to browser rendering and `KinshipGraph.layout()`:

| Option            | Default | Meaning                                               |
| ----------------- | ------: | ----------------------------------------------------- |
| `nodeWidth`       |     144 | Individual card width                                 |
| `nodeHeight`      |     148 | Individual card height                                |
| `horizontalGap`   |      48 | Minimum horizontal spacing between individuals        |
| `generationGap`   |     104 | Vertical spacing between biological generations       |
| `componentGap`    |     120 | Vertical spacing between disconnected components      |
| `padding`         |      56 | Outer layout padding                                  |
| `maxVisibleNodes` |   2,000 | Maximum selected individual and family nodes combined |
| `maxVisibleEdges` |   6,000 | Maximum selected source edges                         |

Card width and height must be finite numbers of at least 1. Gaps and padding
must be finite numbers greater than zero. Options must not produce non-finite
derived geometry. Limits must be positive safe integers or `Infinity`. Edge
routing may increase effective inter-generation clearance beyond
`generationGap` when several visible relationship lanes need room.
`horizontalGap` is the requested minimum between individual cards; family
junction and stroke safety may require a larger effective gap.

Browser-only options:

| Option         | Default                  | Meaning                                                |
| -------------- | ------------------------ | ------------------------------------------------------ |
| `height`       | `640`                    | Responsive SVG viewport height                         |
| `minZoom`      | `0.2`                    | Minimum D3 zoom scale                                  |
| `maxZoom`      | `4`                      | Maximum D3 zoom scale                                  |
| `zoom`         | `true`                   | Enable drag, touch, and modified-wheel zoom            |
| `initialFit`   | `true`                   | Fit after each render                                  |
| `ariaLabel`    | `Kinship pedigree graph` | Accessible SVG group label                             |
| `defaultImage` | `null`                   | Image used when a record has no image or loading fails |

`height`, `minZoom`, and `maxZoom` must be greater than zero and at most
1,000,000. `maxZoom` must be at least `minZoom`. Zoom, image, accessibility,
and callback options do not affect static layout geometry.

## React

Create and destroy the imperative renderer inside `useEffect`. Do not construct
it during React render or server rendering.

```tsx
import { useEffect, useRef } from 'react';
import { KinshipGraph, type KinshipGraphData, type KinshipGraphIndividual } from '@naviary-sanctuary/kinship-graph';

interface PedigreeProps {
  readonly graph: KinshipGraphData;
  readonly individuals: readonly KinshipGraphIndividual[];
  readonly focusId: string;
}

export function Pedigree({ graph, individuals, focusId }: PedigreeProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<KinshipGraph | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const renderer = new KinshipGraph(container, {
      ariaLabel: 'Parrot pedigree',
    });
    rendererRef.current = renderer;

    return () => {
      renderer.destroy();
      rendererRef.current = null;
    };
  }, []);

  useEffect(() => {
    rendererRef.current?.render({
      graph,
      individuals,
      focusId,
      depth: 4,
    });
  }, [graph, individuals, focusId]);

  return <div ref={containerRef} />;
}
```

The cleanup is required for React Strict Mode, route changes, and remounts.

## Static layout and SSR

The DOM-free `layout` entrypoint performs runtime validation, focus projection,
component packing, and edge routing without reading `document`, container size,
text metrics, or browser state. Its declarations also compile in backend
TypeScript projects that omit the DOM libraries:

```ts
import { KinshipGraphLayoutEngine } from '@naviary-sanctuary/kinship-graph/layout';

const engine = new KinshipGraphLayoutEngine({
  nodeWidth: 144,
  nodeHeight: 148,
  maxVisibleNodes: 1_000,
});
const layout = engine.layout({
  graph,
  focusId: 'NAV-B-26-GCC-001',
  depth: 3,
});
```

The returned layout contains plain nodes, family junctions, components, edge
points, and SVG path strings. The same validated input and geometry options
produce deterministic output. Browser rendering can be deferred until
hydration. `KinshipGraph.layout()` is the equivalent convenience API from the
browser entrypoint; the renderer constructor itself intentionally throws
`INVALID_CONTAINER` without a browser document.

Input graphs, returned layouts, and layout values passed to callbacks are
read-only contracts. The library does not mutate graph input, but it also does
not deep-freeze every returned object at runtime. Consumers must treat those
values as immutable.

## Custom content and interaction

### Presentation getters

Presentation getters resolve default content:

- `getLabel(individual, node)`
- `getDescription(individual, node)`
- `getImage(individual, node)`
- `getAriaLabel(individual, layoutNode)`

For `getDescription` and `getImage`, returning `undefined` delegates to the
presentation record. Returning `null` explicitly removes that value; a removed
image still uses `defaultImage` when configured. Blank image strings are also
treated as missing. `getLabel` and `getAriaLabel` require useful non-empty
strings and otherwise fall back to their complete defaults. When no image is
available, the default avatar uses the label's first complete grapheme, so
combining marks, flags, and ZWJ emoji remain intact.

### DOM render callbacks

DOM render callbacks run after their default elements have been updated:

- `renderNode({ element, layoutNode, individual })`
- `renderFamily({ element, layoutFamily })`
- `renderEdge({ element, layoutEdge })`

Only these callbacks receive an `element` directly. It is a live SVG element
owned by the renderer. Keep mutations deterministic and idempotent because the
same element may be passed again on later renders. Presentation attributes and
styles may be set on the supplied element or its renderer-owned descendants.
Application-owned descendants may be added when they use an application-
specific class and are updated with a keyed selection instead of blindly
appending duplicates.

Do not remove, replace, rename, or reparent the supplied element or any
renderer-owned descendant. Do not change or remove `kinship-graph__*` classes,
identity `data-*` attributes, roles, ARIA attributes, `tabindex`, or
renderer-installed handlers. Do not use `innerHTML` or D3 `html()` on the
supplied element or its owned descendants. Normal keyed rerenders do not repair
violations of this structural contract. The `kinship-graph` CSS class prefix
and `.kinship-graph` D3 event namespace are renderer-reserved; applications
must use their own class and event namespaces.

The library continues to own node position, card dimensions, route geometry,
zoom transforms, keyboard handlers, and the outer accessible node group.
Family and edge layers are decorative and `aria-hidden`. Put meaningful
relationship text in node labels or an adjacent accessible description.
Content drawn outside the configured card is not included automatically in
layout bounds or `fit()` calculations.

### Interaction callbacks

Interaction callbacks receive the originating event rather than an `element`:

- `onNodeActivate({ event, layoutNode, individual })`
- `onNodeFocus({ event, layoutNode, individual })`

During the synchronous callback, `event.currentTarget` is the outer
`SVGGElement` for that individual occurrence. Events delivered outside a
renderer transaction may call `render()`, `fit()`, or `zoomBy()` normally.
Events caused synchronously by renderer-owned DOM updates, default recovery,
or focus restoration during a render are isolated and do not notify the
application callbacks again.

Mouse gestures use renderer-private window listener storage. Existing or
replacement application D3 listeners in real `Window` namespaces such as
`mousemove.zoom`, `mouseup.zoom`, and `selectstart.drag` remain
application-owned across normal completion, nested graph gestures, and
destruction. This window-gesture isolation does not make the renderer-reserved
`.kinship-graph` event namespace available to applications.

### Callback execution and lifecycle

All presentation getters, DOM render callbacks, and interaction callbacks are
invoked synchronously. Return values are ignored and returned promises are not
awaited; asynchronous work and rejected promises are outside the render
transaction.

Presentation getters run before a render is committed. If one throws, the
previous layout, DOM, viewport transform, focus, and clip identifiers remain
unchanged. If a live DOM renderer throws, the requested layout remains active,
all partial customizations are removed, a coherent default graph is restored,
focus returns to the same visible occurrence when possible, and the original
error is rethrown.

Calling `render()`, `fit()`, or `zoomBy()` while a render transaction is active
throws `RENDER_IN_PROGRESS` before the nested operation mutates state. Calling
`destroy()` from a presentation getter or DOM render callback is allowed and
permanent: returning normally makes the outer render abort immediately with
`DESTROYED`, while throwing after destruction preserves and rethrows the
original callback error.

The package declarations do not expose D3 types. TypeScript applications that
import D3 for custom callbacks, as below, must install its declarations:

```sh
bun add -d @types/d3
# or
npm install -D @types/d3
```

```ts
import { select } from 'd3';

const renderer = new KinshipGraph(container, {
  renderNode: ({ element, layoutNode, individual }) => {
    select(element)
      .selectAll<SVGTextElement, string>('text.app-status')
      .data([individual?.description ?? layoutNode.node.resolution])
      .join('text')
      .attr('class', 'app-status')
      .attr('x', 0)
      .attr('y', layoutNode.height / 2 + 18)
      .attr('text-anchor', 'middle')
      .text((value) => value);
  },
  renderEdge: ({ element, layoutEdge }) => {
    select(element).attr('opacity', layoutEdge.edge.kind === 'partner' ? 0.8 : 1);
  },
});
```

## CSS custom properties

Set variables on the container or an ancestor:

```css
#pedigree {
  --kinship-graph-background: #f7faf8;
  --kinship-graph-node-fill: #ffffff;
  --kinship-graph-focus: #b94b2d;
  --kinship-graph-font: Inter, ui-sans-serif, system-ui, sans-serif;
}
```

| Variable                       | Default                                 |
| ------------------------------ | --------------------------------------- |
| `--kinship-graph-background`   | `#eef7f3`                               |
| `--kinship-graph-node-fill`    | `#ffffff`                               |
| `--kinship-graph-node-stroke`  | `#d0ddd8`                               |
| `--kinship-graph-focus`        | `#d65b35`                               |
| `--kinship-graph-text`         | `#18302a`                               |
| `--kinship-graph-muted-text`   | `#65756f` description, `#5a6c66` avatar |
| `--kinship-graph-font`         | `ui-sans-serif, system-ui, sans-serif`  |
| `--kinship-graph-male`         | `#ddecf7`                               |
| `--kinship-graph-female`       | `#f2e1ee`                               |
| `--kinship-graph-unknown`      | `#e6ece9`                               |
| `--kinship-graph-partner-line` | `#677b75`                               |
| `--kinship-graph-child-line`   | `#17849a`                               |
| `--kinship-graph-edge-halo`    | `--kinship-graph-background`            |
| `--kinship-graph-junction`     | `#17849a`                               |
| `--kinship-graph-missing-line` | `#71827c`                               |

Each relationship route has a background-colored casing beneath its visible
line, so unrelated crossings read as a bridge rather than a family junction.
`--kinship-graph-edge-halo` defaults to `--kinship-graph-background`; keep the
two aligned when the graph is rendered over a custom canvas color.

Custom renderers may also target the documented root class
`.kinship-graph` and the `data-individual-id`, `data-occurrence-id`, and
`data-relation` attributes on individual groups.

## Accessibility

The default renderer provides accessibility primitives, not a guarantee that
an integrating application meets a particular conformance level.

- The SVG has `role="group"`, an application-supplied label, `<title>`, and a
  rendered-count description.
- Individual groups have accessible labels and use roving `tabindex`. Default
  labels describe the visible parents, partners, children, siblings, and
  missing-parent roles in addition to the individual.
- Each relationship category lists at most the first 20 visible names in its
  default accessible label and summarizes any remaining names as a count.
- The initial roving tab stop is the focused individual, or the first spatially
  ordered node when no focus exists.
- Arrow keys move spatially; Home and End move to the first and last node.
- Enter and Space call `onNodeActivate` only when that callback is configured;
  non-interactive nodes do not capture Space.
- Focus has a visible stroke independent of color-filled cards.
- Family junctions and edges are hidden from the accessibility tree.
- Ctrl/Command + wheel zooms, avoiding capture of ordinary page scrolling.
- D3 double-click and double-tap zoom transitions become immediate when
  `prefers-reduced-motion: reduce` matches. The preference is read for every
  gesture, including after the graph moves to another document.

Applications must provide a meaningful graph-level `ariaLabel`. A non-empty
`getAriaLabel` result replaces the complete default node label, so custom
implementations must carry equivalent relationship meaning. Empty or
non-string runtime results fall back to the default. Applications must also
ensure custom colors retain sufficient contrast, preserve the outer node group
attributes, and test keyboard and screen-reader behavior in their supported
browser matrix.

## Errors

All expected validation, option, limit, container, and lifecycle failures throw
`KinshipGraphError`. The error has a stable `code` and a frozen `details` object
containing only primitive diagnostic values. Validation stops at the first
detected failure.

| Area             | Codes                                                                                           |
| ---------------- | ----------------------------------------------------------------------------------------------- |
| Container        | `INVALID_CONTAINER`                                                                             |
| Schema and graph | `UNSUPPORTED_SCHEMA_VERSION`, `INVALID_GRAPH`, `INVALID_EDGE`, `MISSING_EDGE_NODE`              |
| Duplicate IDs    | `DUPLICATE_NODE_ID`, `DUPLICATE_EDGE_ID`, `DUPLICATE_COMPONENT_ID`, `DUPLICATE_INDIVIDUAL_ID`   |
| Components       | `INVALID_COMPONENT`                                                                             |
| Presentation     | `INVALID_INDIVIDUAL_DATA`                                                                       |
| Focus            | `DEPTH_REQUIRES_FOCUS_ID`, `FOCUS_OPTIONS_REQUIRE_FOCUS_ID`, `INVALID_DEPTH`, `FOCUS_NOT_FOUND` |
| Runtime options  | `INVALID_OPTIONS`, `VIEW_LIMIT_EXCEEDED`                                                        |
| Lifecycle        | `RENDER_IN_PROGRESS`, `DESTROYED`                                                               |

Do not show raw error details directly to end users when domain identifiers are
sensitive.

## Security boundary

The default renderer sets text with DOM text APIs and does not evaluate HTML,
scripts, or dynamic code. It performs no telemetry, database, filesystem, or
application API requests.

Integrators remain responsible for:

- accepting schema version 1 topology from a trusted API boundary;
- limiting payload size before parsing and retaining the visible-node and edge
  budgets;
- treating identifiers, labels, descriptions, and diagnostics as potentially
  sensitive;
- allowing only approved image URL schemes and origins, because SVG image
  elements can initiate browser requests;
- applying an appropriate Content Security Policy;
- treating `renderNode`, `renderFamily`, and `renderEdge` as trusted-code
  extension points because they receive live DOM elements; and
- destroying instances when their containers leave the document.

Callbacks that can reach live DOM—the DOM render callbacks directly and
interaction callbacks through `event.currentTarget`—can bypass the default
text-only boundary. Do not pass untrusted markup to `innerHTML`, D3 `html()`,
or equivalent APIs.

## Limits and performance

Layout and rendering are synchronous and in-memory. Default limits count both
individual and family nodes and reject more than 2,000 selected nodes or 6,000
selected edges. `Infinity` is accepted for controlled offline use, but is not
recommended for untrusted or interactive inputs.

Use `focusId` and `depth` to keep large pedigrees responsive. Scope or paginate
backend data before it reaches a browser; depth projection cannot reduce JSON
parse cost for a graph that was already transferred in full.

Layout does not measure DOM text. The default renderer estimates grapheme
widths against the configured card width, truncates only at grapheme
boundaries, and clips visible labels and descriptions to the card when needed.
Full text remains in the accessible label.

## Browser support

Published JavaScript targets ES2023 and uses native ESM, SVG, private class
fields, `Object.hasOwn`, `Intl.Segmenter`, and standard DOM APIs. Browser
rendering is intended for current evergreen browsers with those capabilities.
No Internet Explorer or legacy non-module build is provided.

`ResizeObserver` is used when available for automatic viewport synchronization;
rendering and manual `fit()` remain available when it is absent. The project
currently runs its automated DOM smoke test in Playwright Chromium. It does not
claim an exact Firefox, WebKit, or browser-version matrix. Applications
supporting other or older browsers must provide their own transpilation and
compatibility testing.

## Local example

`example/`, when present, is a local development sandbox. It is intentionally
ignored by Git, excluded from TypeScript builds, and omitted from the npm
package. Published documentation and tests must not depend on it.

## Development

See [`CONTRIBUTING.md`](./CONTRIBUTING.md) for the validation commands and
contribution boundaries. Changes are recorded in
[`CHANGELOG.md`](./CHANGELOG.md). Security issues follow
[`SECURITY.md`](./SECURITY.md).

## License

MIT © Naviary Sanctuary. See [`LICENSE`](./LICENSE).
