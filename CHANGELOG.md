# Changelog

All notable changes are documented here. This project follows Semantic
Versioning, with the usual pre-1.0 allowance for breaking changes in minor
versions.

## [Unreleased]

### Added

- Public `PairId` type exports aligned with the `kinship` schema.
- A release-time type and runtime contract gate against the compatible
  `@naviary-sanctuary/kinship` `0.2.x` package.

### Changed

- Installation guidance now separates normal frontend rendering from optional
  same-runtime topology generation and documents successful build warnings.

## [0.1.0] - 2026-07-25

### Added

- Framework-independent D3 SVG renderer for `kinship` schema version 1.
- Couple-first, generation-based layout that does not mistake source
  `lineageDepth` for a screen row.
- Familiar pedigree connectors: couple line, family trunk, sibling bus, and
  child stems.
- Deterministic repeated occurrences for third partners, partner cycles,
  cross-generation relationships, and pedigree collapse that cannot share one
  visual position.
- Focus projection by `individualId`, biological generation depth, optional
  partner context, and optional sibling context.
- Circular portrait nodes, configurable missing-image fallback, unresolved
  styling, and direct single-parent lineage connectors.
- CSS custom properties and trusted node, family, and edge render callbacks.
- D3 pan and zoom, responsive fit, keyboard navigation, visible focus, and
  accessible SVG descriptions.
- Deterministic DOM-free layout through
  `@naviary-sanctuary/kinship-graph/layout`.
- Runtime graph validation, structured error codes, and configurable visible
  node and edge limits.
- Strict TypeScript declarations, ESM output, source maps, Node.js smoke tests,
  browser smoke tests, and a local React integration example.

### Security

- Presentation strings are written as SVG text, never injected as HTML.
- Graph structure and collection limits are validated before layout.
- `destroy()` removes renderer-owned DOM, observers, handlers, and retained
  presentation references.
- Live DOM callbacks and externally supplied image URLs are documented as
  application trust boundaries.
