import { Kinship, type KinshipGraph } from '@naviary-sanctuary/kinship';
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
const roundTrippedGraph: KinshipGraph = rendererGraph;
const family = roundTrippedGraph.nodes.find((node) => node.kind === 'family');

if (!family) throw new Error('Expected kinship to produce a family node.');
if (family.pairIds[0] !== 'pair-1' || family.origin !== 'both') {
  throw new Error('Family contracts are incompatible.');
}
if (roundTrippedGraph.nodes.length !== 4) throw new Error('Graph node contracts are incompatible.');
if (roundTrippedGraph.edges.length !== 3) throw new Error('Graph edge contracts are incompatible.');
if (roundTrippedGraph.components.length !== 1) throw new Error('Graph component contracts are incompatible.');

const layout = new KinshipGraphLayoutEngine().layout({
  graph: rendererGraph,
  focusId: 'child',
  depth: 2,
});

if (layout.individuals.length !== 3 || layout.families.length !== 1) {
  throw new Error('The kinship graph did not pass the renderer layout contract.');
}
