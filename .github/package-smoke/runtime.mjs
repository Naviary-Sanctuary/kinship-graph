import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { KinshipGraph } from '@naviary-sanctuary/kinship-graph';
import { KinshipGraphLayoutEngine } from '@naviary-sanctuary/kinship-graph/layout';

assert.equal(typeof globalThis.document, 'undefined');

const packageRoot = new URL('./node_modules/@naviary-sanctuary/kinship-graph/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('package.json', packageRoot), 'utf8'));
assert.equal(typeof manifest.dependencies?.d3, 'string');
assert.equal(manifest.peerDependencies?.d3, undefined);
assert.equal(manifest.peerDependenciesMeta?.d3, undefined);
assert.equal(manifest.devDependencies?.d3, undefined);
const consumerManifest = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
assert.equal(consumerManifest.dependencies?.d3, undefined);
assert.equal(consumerManifest.devDependencies?.d3, undefined);

const declarationPaths = readdirSync(new URL('dist/', packageRoot), { recursive: true }).filter((path) =>
  path.endsWith('.d.ts'),
);
assert.notEqual(declarationPaths.length, 0);
declarationPaths.forEach((path) => {
  assert.equal(
    /(?:from\s*['"]d3['"]|import\s*\(\s*['"]d3['"]\s*\)|reference\s+types=['"]d3['"])/.test(
      readFileSync(new URL(`dist/${path}`, packageRoot), 'utf8'),
    ),
    false,
    `Published declarations must not expose D3 types: ${path}`,
  );
});

const input = {
  graph: {
    schemaVersion: 1,
    nodes: [
      {
        id: 'individual:"bird"',
        kind: 'individual',
        individualId: 'bird',
        resolution: 'resolved',
        gender: 'unknown',
        lineageDepth: 0,
      },
    ],
    edges: [],
    components: [
      {
        id: 'component:bird',
        nodeIds: ['individual:"bird"'],
        rootNodeIds: ['individual:"bird"'],
        minLineageDepth: 0,
        maxLineageDepth: 0,
      },
    ],
  },
};
const layout = KinshipGraph.layout(input);
const headlessLayout = new KinshipGraphLayoutEngine().layout(input);

assert.equal(layout.individuals.length, 1);
assert.equal(layout.components.length, 1);
assert.deepEqual(headlessLayout, layout);

const generationLayout = new KinshipGraphLayoutEngine({ layoutMode: 'generations' }).layout({
  ...input,
  founderGroups: [{ id: 'aa', label: 'aa', individualIds: ['bird'] }],
});
assert.equal(generationLayout.founderGroups.length, 1);
assert.equal(generationLayout.founderGroups[0].connectors.length, 1);
assert.equal(generationLayout.generationRows[0].generation, 1);
assert.equal(generationLayout.edges.length, 0);
