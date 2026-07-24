# Changelog

All notable changes are documented here. This project follows Semantic
Versioning, with the usual pre-1.0 allowance for breaking changes in minor
versions.

## [Unreleased]

## [0.1.0] - 2026-07-24

### Added

- `KinshipGraph` browser renderer for `kinship` schema version 1 topology.
- Deterministic static layout through `KinshipGraph.layout()` and the DOM-free
  `@naviary-sanctuary/kinship-graph/layout` entrypoint for Node.js, SSR, and
  browser use.
- Biological-hop focus projection with optional direct partner and sibling
  context.
- Runtime validation for graph structure, IDs, edge direction, family metadata,
  pair ownership, lineage depths, component membership, presentation records,
  focus options, and rendering options.
- Renderer-neutral layout output containing individuals, family junctions,
  routed edges, source component references, and deterministic occurrence IDs.
- D3 SVG updates, component packing, collision-safe relationship routing,
  geometry bounds that include visible strokes, initial fit, pan and zoom,
  responsive viewport synchronization, and explicit lifecycle cleanup.
- Default individual cards, unresolved styling, missing-parent stubs, image
  fallback, CSS custom properties, and trusted DOM customization callbacks.
- Roving keyboard focus, spatial directional navigation, activation callbacks,
  relationship-rich accessible labels, SVG labels, and focus styling.
- Structured `KinshipGraphError` codes and configurable visible-node and edge
  budgets.
- ESM declarations, source maps, Node.js consumption checks, and browser build
  and smoke-test commands.

### Changed

- Cross-family sibling projections retain a shared known parent as non-recursive
  connector context without consuming biological depth.
- Relationship crossings use background-colored route casing, and effective
  card spacing may expand to preserve junction and stroke clearance.
- Connected same-generation partner paths are ordered by relationship
  adjacency instead of opaque identifier order when that avoids unnecessary
  route crossings.
- Partner compression falls back to biological ranks whenever it would split
  full siblings across rows, and custom edge casing tracks valid CSS edge
  widths and visibility.
- Unrelated child routes no longer merge along collinear segments, and safe
  one-parent routes no longer overlap incoming ancestry in a way that creates
  a false visual branch.
- Fractional geometry options keep every component exactly contained by the
  reported layout bounds.
- Failed presentation getters preserve the prior render transaction; failed
  live DOM renderers recover the requested default graph, renderer hierarchy,
  and surviving keyboard focus before rethrowing.
- Renderer-owned keyed exits and failed-render recovery release namespaced
  listeners and bound data before removal, preventing stale interaction and
  presentation-data retention.
- Focused only children no longer retain a dangling parent family or child
  edge when sibling context adds no sibling.
- Rendered-count descriptions use grammatically correct singular and plural
  nouns.
- A callback that destroys the renderer aborts the render with `DESTROYED`
  when it returns, while a callback that destroys and throws preserves its
  original error.
- Reentrant `render()`, `fit()`, and `zoomBy()` calls are rejected with
  `RENDER_IN_PROGRESS` before they can separate returned layouts, renderer
  state, DOM state, or viewport state.
- Renderer-internal events and recovery focus do not re-enter application
  interaction callbacks; callback documentation now distinguishes presentation
  getters, DOM render callbacks, and interaction callbacks and records their
  synchronous execution contract.
- Keyed rerenders preserve focused nodes in documents, iframes, and shadow
  roots, and accessible nodes follow their visual generation and horizontal
  order.
- Default accessible labels list at most 20 names per relationship category and
  summarize any remaining names.
- TypeScript custom-renderer documentation includes the required `@types/d3`
  development dependency.
- Published packages include the contribution and conduct documents referenced
  by their bundled Markdown documentation.
- The local React example builds from a clean frozen install without leaving
  TypeScript build metadata in its source tree.
- Visible labels and descriptions truncate at grapheme boundaries and use a
  card-local SVG clip, preserving complete accessible text even for wide
  custom fonts, combining marks, flags, and ZWJ emoji.
- Double-click and double-tap zoom transitions honor dynamic
  `prefers-reduced-motion` settings, including after adoption into another
  document.
- Renderer instance and clip identifiers are revalidated against their current
  document or shadow root at commit time, avoiding host-ID collisions,
  independent bundle-copy collisions, callback-time insertion races, and
  retained IDs after root adoption.
- Active mouse gestures use window-scoped last-owner coordination so nested
  graph instances release the prior owner without removing or resurrecting
  application-owned D3 window listeners, including native `once` listeners.
  Drag-generated card activation is suppressed on the renderer-owned SVG
  without claiming D3's shared `click.drag` listener slot.
- Image-less avatars use the first complete, locale-independent grapheme from
  their visible label.
- Browser options, graph records, nested collections, and render-input fields
  are captured once per operation while visible presentation fallback fields
  remain lazy.
- Renderer zoom transitions and mouse-gesture listener records are isolated
  from application SVG transitions and real-window D3 namespaces.
- Successful rerenders transfer focus from a removed occurrence to the new
  roving tab stop.
- Manual `fit()` now keeps the viewport fitted across container resizes even
  when the renderer was constructed with `initialFit: false`; user interaction
  and non-fitting rerenders still preserve their chosen transform.
- The default missing-parent line color has stronger contrast against the graph
  background.
- Custom DOM extension documentation now reserves renderer-owned descendants,
  `kinship-graph__*` classes, identity and accessibility attributes, and the
  `.kinship-graph` D3 event namespace while permitting idempotent
  application-namespaced content and visual styling.

### Security

- Default labels and descriptions are rendered as text rather than HTML.
- Schema, collection density, duplicate identity, and edge endpoint validation
  run before layout.
- Synchronous browser work is bounded to 2,000 selected nodes and 6,000 selected
  edges by default.
- `destroy()` disconnects observers, handlers, SVG state, layout references, and
  presentation data.
- Documentation identifies live-DOM callbacks and externally supplied image
  URLs as application trust boundaries.
