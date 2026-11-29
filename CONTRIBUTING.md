# Contributing to kinship-graph

Thanks for contributing.

## Ways to contribute

- Report reproducible rendering or accessibility bugs
- Propose focused public API improvements
- Improve documentation and synthetic examples
- Add tests for projection, layout, validation, SVG updates, or interaction

## Before you start

- Search existing issues to avoid duplicates.
- Open an issue before a non-trivial API, topology interpretation, layout, or
  interaction change.
- Keep biological topology semantics in `@naviary-sanctuary/kinship`.
- Keep this package framework-independent and renderer-focused.
- Do not include real user, customer, breeder, or animal registry data.

The local `example/` directory is intentionally ignored by Git, excluded from
TypeScript builds, and omitted from npm. It may be used for personal
experiments, but committed documentation and tests must be self-contained and
must not import from it.

## Engineering expectations

- Preserve deterministic output regardless of input collection order.
- Treat graph IDs as opaque; never parse their current encoding.
- Use `individualId` for presentation joins and focus selection.
- Keep focus depth defined as biological parent/child hops.
- Do not add depth or lateral focus options that work without `focusId`.
- Preserve unresolved individuals and direct single-parent lineage connectors.
- Do not use locale collation, randomness, or DOM text measurement for layout.
- Keep custom DOM callbacks idempotent across repeated renders.
- Preserve cleanup, runtime validation, view budgets, keyboard access, visible
  focus, and accessible labels as release requirements.
- Avoid new runtime dependencies unless a measured requirement cannot be met by
  the platform or the existing D3 runtime dependency.

## Local validation

Use the Bun version declared in `package.json` and install the frozen dependency
graph:

```sh
bun install --frozen-lockfile
bun run check
```

`bun run check` covers formatting, lint, strict types, unit tests, an ESM build,
Node.js consumption, and a browser production build.

Run the full browser smoke test before submitting DOM, interaction, zoom,
accessibility, or lifecycle changes:

```sh
bunx playwright install chromium
bun run check:full
```

## Testing changes

Behavior changes require the smallest tests that cover:

- the expected successful path;
- invalid runtime input or options;
- boundary values such as depth zero and visible-view limits; and
- cleanup or repeated-render behavior when DOM state is affected.

Projection changes should cover ancestors, descendants, Pair-only partners,
siblings with a visible shared-parent connector, unresolved focus nodes, and
multiple source components. Layout changes should cover deterministic geometry,
external-partner alignment, multi-partner families, missing-parent families,
continuous family connectors, and large but bounded views. Accessibility
changes should be exercised with the keyboard and the browser smoke suite.

## Pull requests

1. Fork the repository and create a focused branch from `main`.
2. Keep the change scoped to one concern.
3. Update public types, tests, README, and changelog together when behavior
   changes.
4. Run `bun run check` and any relevant full browser checks.
5. Explain why the change belongs in the renderer rather than the topology
   engine or application.
6. Call out breaking TypeScript, SVG, CSS-variable, callback, layout, or
   accessibility changes explicitly.

## Commit messages

Use clear, descriptive messages. Conventional Commits prefixes such as `feat:`,
`fix:`, `docs:`, and `test:` are welcome but not required.

## Security reports

Do not open public issues for unpatched vulnerabilities. Follow
[`SECURITY.md`](./SECURITY.md).

## Code of Conduct

By participating in this project, you agree to follow
[`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md).
