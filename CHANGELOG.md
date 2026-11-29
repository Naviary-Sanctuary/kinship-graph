# Changelog

All notable changes are documented here. This project follows Semantic
Versioning, with the usual pre-1.0 allowance for breaking changes in minor
versions.

## [0.3.2] - 2026-11-29

### Compatibility

- CI verifies the packed renderer against `@naviary-sanctuary/kinship@0.2.1`,
  including warning-bearing graphs after JSON transport. Releases repeat the
  check with the latest compatible `0.2.x` patch.
- Updated the installation and quick start for the published packages, including
  how to handle build warnings and errors at the API boundary.

## [0.3.1] - 2026-10-15

### Changed

- Origin headers are now 640 × 144 with bold 50px labels. Layout spacing and
  label truncation account for the larger headers without changing family relationships.

## [0.3.0] - 2026-10-15

### Added

- Optional native scrolling with wheel, trackpad and Shift + wheel support,
  synchronized with dragging, zooming and keyboard navigation.
- Readable scroll-mode fitting that starts at the top left or focused person
  with `fit({ minScale })`, independently of the manual zoom limits.

### Fixed

- Generation layout now keeps couples and sibling groups together and aligns
  parents with their descendants, reducing long, overlapping family lines.
- Disconnected families occupy separate horizontal blocks; generation rows
  remain aligned across all family blocks.
- Each founder origin appears once above all its families, with separate
  annotation lanes and larger headers and labels.

## [0.2.0] - 2026-10-15

### Added

- Optional `generations` layout with one canonical occurrence per individual
  and aligned generation rows across disconnected families.
- Founder origin headers and dashed presentation connectors, separate from
  biological topology, with validation and rendering budgets.
- Localizable generation labels and CSS variables for row and origin styling.

### Compatibility

- The existing `pedigree` layout remains the default. Schema version 1,
  topology, biological focus selection, and D3 installation are unchanged.

## [0.1.1] - 2026-10-15

### Added

- Public `PairId` type exports aligned with the `kinship` schema.
- A release-time type and runtime contract gate against the compatible
  `@naviary-sanctuary/kinship` `0.2.x` package.

### Changed

- D3 is now a runtime dependency instead of a peer dependency. Applications
  only need to install `kinship-graph`; D3 is installed automatically.
- Package consumer checks install the renderer without a direct D3 dependency.
- Corrected installation guidance for the published renderer and topology
  packages and made compatible version ranges explicit.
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
