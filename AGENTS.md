# Role

Build and maintain a production-ready, framework-independent pedigree graph
renderer for `@naviary-sanctuary/kinship`.

# Engineering rules

- Explain why material design decisions exist.
- Prefer `map`, `reduce`, and `forEach` over `for...of`.
- Prefer cohesive classes, but do not introduce speculative abstractions.
- Do not add standalone helper functions. Put real behavior on the class that
  owns it.
- Keep topology semantics in `kinship`; this project owns view projection,
  layout, SVG rendering, and interaction.
- Preserve deterministic output. Never use locale collation, randomness, or
  DOM text measurement for layout.
- Treat accessibility, cleanup, runtime validation, and rendering budgets as
  release requirements.
- Tests must cover happy paths, edge cases, and failure paths.
