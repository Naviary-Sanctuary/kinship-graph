import { Kinship, type BuildKinshipResult, type KinshipGraph } from '@naviary-sanctuary/kinship';
import { KinshipGraphLayoutEngine, type KinshipGraphData } from '@naviary-sanctuary/kinship-graph/layout';

const result = new Kinship({
  parrots: [
    { id: 'father', gender: 'male' },
    { id: 'mother', gender: 'female' },
    {
      id: 'child',
      fatherId: 'father',
      motherId: 'mother',
      gender: 'unknown',
    },
  ],
  pairs: [
    {
      id: 'pair-1',
      maleId: 'father',
      femaleId: 'mother',
    },
  ],
}).build();

if (!result.ok) throw new Error('Expected kinship to produce a graph.');

const rendererGraph: KinshipGraphData = result.graph;
const topologyGraph: KinshipGraph = rendererGraph;
const family = topologyGraph.nodes.find((node) => node.kind === 'family');

if (!family) throw new Error('Expected kinship to produce a family node.');
if (family.pairIds[0] !== 'pair-1' || family.origin !== 'both') {
  throw new Error('Family contracts are incompatible.');
}
if (topologyGraph.nodes.length !== 4) throw new Error('Graph node contracts are incompatible.');
if (topologyGraph.edges.length !== 3) throw new Error('Graph edge contracts are incompatible.');
if (topologyGraph.components.length !== 1) throw new Error('Graph component contracts are incompatible.');

const engine = new KinshipGraphLayoutEngine();
const layout = engine.layout({
  graph: rendererGraph,
  focusId: 'child',
  depth: 2,
});

if (layout.individuals.length !== 3 || layout.families.length !== 1) {
  throw new Error('The kinship graph did not pass the renderer layout contract.');
}

const missingParent = new Kinship([{ id: 'child', motherId: 'mother' }]).build();
const received: BuildKinshipResult = JSON.parse(JSON.stringify(missingParent));
if (
  !received.ok ||
  !received.issues.some((issue) => issue.code === 'UNRESOLVED_INDIVIDUAL' && issue.severity === 'warning')
) {
  throw new Error('Expected a renderable graph with an unresolved parent warning after JSON transport.');
}

const parentLayout = engine.layout({ graph: received.graph, focusId: 'child', depth: 1 });
const mother = parentLayout.individuals.find(({ node }) => node.individualId === 'mother');
if (mother?.node.resolution !== 'unresolved' || mother.relation !== 'ancestor') {
  throw new Error('The focused layout lost the unresolved mother after JSON transport.');
}

const invalid = new Kinship([
  { id: 'a', fatherId: 'b' },
  { id: 'b', fatherId: 'a' },
  { id: 'c', motherId: 'b' },
]).build();
if (
  invalid.ok ||
  'graph' in invalid ||
  !invalid.issues.some((issue) => issue.code === 'PARENTAGE_CYCLE') ||
  !invalid.issues.some((issue) => issue.code === 'PARENT_ROLE_CONFLICT')
) {
  throw new Error('Expected both build errors and no graph to render.');
}
