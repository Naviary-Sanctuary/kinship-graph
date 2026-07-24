import assert from 'node:assert/strict';
import { KinshipGraph, KinshipGraphError } from '../dist/index.js';
import { KinshipGraphLayoutEngine } from '../dist/layout.js';

assert.equal(typeof globalThis.document, 'undefined');

const graph = {
  schemaVersion: 1,
  nodes: [
    {
      id: 'individual:"parent"',
      kind: 'individual',
      individualId: 'parent',
      resolution: 'resolved',
      gender: 'unknown',
      lineageDepth: 0,
    },
    {
      id: 'individual:"child"',
      kind: 'individual',
      individualId: 'child',
      resolution: 'resolved',
      gender: 'unknown',
      lineageDepth: 1,
    },
    {
      id: 'family:["parent","child"]',
      kind: 'family',
      pairIds: [],
      origin: 'parentage',
      missingParentRoles: ['mother'],
      lineageDepth: 0,
    },
  ],
  edges: [
    {
      id: 'edge:parent',
      kind: 'partner',
      sourceNodeId: 'individual:"parent"',
      targetNodeId: 'family:["parent","child"]',
      role: 'male',
    },
    {
      id: 'edge:child',
      kind: 'child',
      sourceNodeId: 'family:["parent","child"]',
      targetNodeId: 'individual:"child"',
    },
  ],
  components: [
    {
      id: 'component:family',
      nodeIds: ['individual:"parent"', 'individual:"child"', 'family:["parent","child"]'],
      rootNodeIds: ['individual:"parent"'],
      minLineageDepth: 0,
      maxLineageDepth: 1,
    },
  ],
};

const layout = KinshipGraph.layout({
  graph,
  individuals: [
    { id: 'parent', name: 'Parent' },
    { id: 'child', name: 'Child' },
  ],
  focusId: 'child',
});
const headlessLayout = new KinshipGraphLayoutEngine().layout({
  graph,
  individuals: [
    { id: 'parent', name: 'Parent' },
    { id: 'child', name: 'Child' },
  ],
  focusId: 'child',
});

assert.equal(layout.individuals.length, 2);
assert.equal(layout.families.length, 1);
assert.equal(layout.edges.length, 2);
assert.equal(layout.individuals.find(({ node }) => node.individualId === 'child')?.focused, true);
assert.deepEqual(JSON.parse(JSON.stringify(layout)), layout);
assert.deepEqual(headlessLayout, layout);

assert.throws(
  () => new KinshipGraph('#graph'),
  (error) =>
    error instanceof KinshipGraphError &&
    error.code === 'INVALID_CONTAINER' &&
    error.message.includes('browser document'),
);
