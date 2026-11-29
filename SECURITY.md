# Security Policy

## Supported versions

Security fixes are applied to the latest `0.x` release line. Older minor lines
are unsupported once a replacement is published because pre-1.0 releases may
contain intentional contract changes.

| Version           | Supported |
| ----------------- | --------- |
| Latest `0.x`      | Yes       |
| Older minor lines | No        |

## Reporting a vulnerability

Please use a
[private GitHub Security Advisory](https://github.com/Naviary-Sanctuary/kinship-graph/security/advisories/new)
or email `window95pill@gmail.com`. Do not disclose an unpatched vulnerability
in a public issue.

Include the affected version, browser or server runtime, a minimal synthetic
reproduction, impact, and any known mitigations. Do not send real animal-owner,
customer, breeding, clinical, or laboratory data.

## Package security boundary

`kinship-graph` validates and renders supplied `kinship` schema version 1
topology. Validation protects the renderer from malformed structure; it does
not prove biological correctness, parentage evidence, authorization, or data
provenance.

The package:

- performs no telemetry, filesystem, database, or application API operations;
- does not evaluate dynamic code;
- renders default labels and descriptions with text APIs rather than HTML;
- limits selected topology to 2,000 nodes and 6,000 edges by default;
- removes no-longer-visible renderer elements during keyed updates and releases
  renderer-namespaced listeners and bound data during `destroy()`; and
- releases owned SVG, observer, layout, and presentation references through
  `destroy()`.

## Integrator responsibilities

Applications remain responsible for:

- authenticating and authorizing access before returning pedigree data;
- limiting response and JSON body size before browser parsing;
- retaining appropriate `maxVisibleNodes` and `maxVisibleEdges` limits;
- treating domain IDs, labels, descriptions, error messages, and error details
  as potentially sensitive;
- avoiding raw diagnostics in analytics, logs, or user-visible error pages;
- allowing only approved URL schemes and origins for `image` and
  `defaultImage`, because SVG images can initiate browser requests;
- deploying an appropriate Content Security Policy;
- treating custom render and interaction callbacks as trusted application code;
  and
- calling `destroy()` whenever an instance is permanently unmounted.

`renderNode`, `renderFamily`, and `renderEdge` receive live SVG elements. A
callback that uses `innerHTML`, D3 `html()`, unsafe URL construction, or
third-party DOM code can bypass the package's default text-only boundary.
Do not use `innerHTML` or D3 `html()` on the supplied element or its
renderer-owned descendants. Do not remove, replace, rename, or reparent those
elements, and do not alter renderer-reserved `kinship-graph__*` classes,
identity data, accessibility attributes, keyboard attributes, or handlers.
Normal keyed rerenders do not repair violations of this structural contract.
The `kinship-graph` CSS class prefix and `.kinship-graph` D3 event namespace are
reserved; application extensions must use their own names. Application
listeners outside that namespace and external references installed by
callbacks remain application-owned and can retain detached elements;
`kinship-graph` neither sanitizes nor cleans them up.

## Availability and resource limits

Layout and rendering are synchronous. Depth filtering reduces selected layout
work but cannot reduce the cost of downloading or parsing an already oversized
graph. Enforce backend record limits, paginate or scope large responses, and
avoid `Infinity` budgets for untrusted interactive data.

Server-side callers should import `KinshipGraphLayoutEngine` from the DOM-free
`@naviary-sanctuary/kinship-graph/layout` entrypoint and should not construct the
browser renderer without `document`. Move unusually large offline layouts away
from latency-sensitive request handlers.

## Dependency reporting

D3 is a runtime dependency installed with the renderer. Include the installed
renderer and D3 versions when reporting a dependency-related issue and keep
dependencies within the supported ranges declared in `package.json`.
