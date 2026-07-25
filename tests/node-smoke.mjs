import assert from 'node:assert/strict';

import { KinshipGraph, KinshipGraphError } from '../dist/index.js';
import { KinshipGraphLayoutEngine } from '../dist/layout.js';

assert.equal(typeof globalThis.document, 'undefined');

const graph = {
  schemaVersion: 1,
  nodes: [
    {
      id: 'individual:grandfather',
      kind: 'individual',
      individualId: 'grandfather',
      resolution: 'resolved',
      gender: 'male',
      lineageDepth: 0,
    },
    {
      id: 'individual:grandmother',
      kind: 'individual',
      individualId: 'grandmother',
      resolution: 'resolved',
      gender: 'female',
      lineageDepth: 0,
    },
    {
      id: 'individual:parent',
      kind: 'individual',
      individualId: 'parent',
      resolution: 'resolved',
      gender: 'male',
      lineageDepth: 1,
    },
    {
      id: 'individual:external-partner',
      kind: 'individual',
      individualId: 'external-partner',
      resolution: 'resolved',
      gender: 'female',
      lineageDepth: 0,
    },
    {
      id: 'individual:child',
      kind: 'individual',
      individualId: 'child',
      resolution: 'resolved',
      gender: 'unknown',
      lineageDepth: 2,
    },
    {
      id: 'family:founders',
      kind: 'family',
      pairIds: ['pair:founders'],
      origin: 'both',
      missingParentRoles: [],
      lineageDepth: 0,
    },
    {
      id: 'family:parents',
      kind: 'family',
      pairIds: ['pair:parents'],
      origin: 'both',
      missingParentRoles: [],
      lineageDepth: 1,
    },
  ],
  edges: [
    {
      id: 'partner:grandfather',
      kind: 'partner',
      sourceNodeId: 'individual:grandfather',
      targetNodeId: 'family:founders',
      role: 'male',
    },
    {
      id: 'partner:grandmother',
      kind: 'partner',
      sourceNodeId: 'individual:grandmother',
      targetNodeId: 'family:founders',
      role: 'female',
    },
    {
      id: 'child:parent',
      kind: 'child',
      sourceNodeId: 'family:founders',
      targetNodeId: 'individual:parent',
    },
    {
      id: 'partner:parent',
      kind: 'partner',
      sourceNodeId: 'individual:parent',
      targetNodeId: 'family:parents',
      role: 'male',
    },
    {
      id: 'partner:external',
      kind: 'partner',
      sourceNodeId: 'individual:external-partner',
      targetNodeId: 'family:parents',
      role: 'female',
    },
    {
      id: 'child:child',
      kind: 'child',
      sourceNodeId: 'family:parents',
      targetNodeId: 'individual:child',
    },
  ],
  components: [
    {
      id: 'component:pedigree',
      nodeIds: [
        'individual:grandfather',
        'individual:grandmother',
        'individual:parent',
        'individual:external-partner',
        'individual:child',
        'family:founders',
        'family:parents',
      ],
      rootNodeIds: ['individual:grandfather', 'individual:grandmother', 'individual:external-partner'],
      minLineageDepth: 0,
      maxLineageDepth: 2,
    },
  ],
};

const input = {
  graph,
  individuals: [
    { id: 'grandfather', name: 'Grandfather' },
    { id: 'grandmother', name: 'Grandmother' },
    { id: 'parent', name: 'Parent' },
    { id: 'external-partner', name: 'External partner' },
    { id: 'child', name: 'Child' },
  ],
};
const staticLayout = KinshipGraph.layout(input);
const headlessLayout = new KinshipGraphLayoutEngine().layout(input);
const parent = staticLayout.individuals.find(({ node }) => node.individualId === 'parent');
const externalPartner = staticLayout.individuals.find(({ node }) => node.individualId === 'external-partner');
const child = staticLayout.individuals.find(({ node }) => node.individualId === 'child');
const parentFamily = staticLayout.families.find(({ node }) => node.id === 'family:parents');
const partnerEdges = staticLayout.edges.filter(
  ({ edge }) => edge.kind === 'partner' && edge.targetNodeId === 'family:parents',
);

assert.deepEqual(headlessLayout, staticLayout);
assert.deepEqual(JSON.parse(JSON.stringify(staticLayout)), staticLayout);
assert.ok(parent);
assert.ok(externalPartner);
assert.ok(child);
assert.ok(parentFamily);
assert.equal(parent.node.lineageDepth, 1);
assert.equal(externalPartner.node.lineageDepth, 0);
assert.equal(parent.y, externalPartner.y);
assert.equal(parentFamily.y, parent.y);
assert.ok(parentFamily.x > Math.min(parent.x, externalPartner.x));
assert.ok(parentFamily.x < Math.max(parent.x, externalPartner.x));
assert.ok(child.y > parentFamily.y);
assert.equal(partnerEdges.length, 2);
assert.ok(partnerEdges.every(({ points }) => points.length === 2));
assert.ok(partnerEdges.every(({ points }) => points.every(({ y }) => y === points[0].y)));

assert.throws(
  () => new KinshipGraphLayoutEngine().layout({ graph, depth: 1 }),
  (error) => error instanceof KinshipGraphError && error.code === 'DEPTH_REQUIRES_FOCUS_ID',
);
assert.throws(
  () => new KinshipGraph('#graph'),
  (error) =>
    error instanceof KinshipGraphError &&
    error.code === 'INVALID_CONTAINER' &&
    error.message.includes('browser document'),
);
