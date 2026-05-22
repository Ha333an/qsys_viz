import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DOMParser } from '@xmldom/xmldom';
import ElkRenderer from '../src/components/ElkRenderer';
import { convertQsysToElk } from '../src/services/qsysConverter';
import { applyQuartusVerticalLayout } from '../src/services/verticalLayout';
import { ElkEdge, ElkNode } from '../src/types';

type Point = { x: number; y: number };

(globalThis as any).DOMParser = DOMParser;

const rootDir = process.cwd();
const sourcePath = path.join(rootDir, 'test', 'mint_u2r_qsys.qsys');
const intermediatePath = path.join(rootDir, 'test', 'output', 'mint_u2r_qsys.renderer-intermediate.json');

assert.ok(fs.existsSync(sourcePath), `Missing Qsys fixture: ${sourcePath}`);

const source = fs.readFileSync(sourcePath, 'utf8');
const graph = applyQuartusVerticalLayout(convertQsysToElk(source));

fs.mkdirSync(path.dirname(intermediatePath), { recursive: true });
fs.writeFileSync(
  intermediatePath,
  JSON.stringify({
    sourceFile: 'test/mint_u2r_qsys.qsys',
    layout: 'vertical_custom',
    graph,
  }, null, 2)
);

const rendererGraph = JSON.parse(fs.readFileSync(intermediatePath, 'utf8')).graph as ElkNode;
const edges = rendererGraph.edges ?? [];

const findEdge = (sourcePort: string, targetPort: string): ElkEdge => {
  const edge = edges.find(e => e.sources?.[0] === sourcePort && e.targets?.[0] === targetPort);
  assert.ok(edge, `Expected edge ${sourcePort} -> ${targetPort}`);
  return edge;
};

const sectionPoints = (edge: ElkEdge): Point[] => {
  assert.equal(edge.sections?.length, 1, `Expected one routed section for ${edge.id}`);
  const section = edge.sections![0];
  const points = [section.startPoint, ...(section.bendPoints ?? []), section.endPoint]
    .filter((point: any): point is Point => typeof point?.x === 'number' && typeof point?.y === 'number');
  assert.ok(points.length >= 3, `Expected routed points for ${edge.id}`);
  return points;
};

const edgePath = (edge: ElkEdge): string =>
  (edge.sections ?? []).map((section: any) => {
    const points = [section.startPoint, ...(section.bendPoints ?? []), section.endPoint]
      .filter((point: any): point is Point => typeof point?.x === 'number' && typeof point?.y === 'number');
    assert.ok(points.length >= 2, `Expected path points for ${edge.id}`);
    return points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ');
  }).join(' ');

const renderGraph = (selectedEdgeId: string | null) =>
  renderToStaticMarkup(
    <ElkRenderer
      graph={rendererGraph}
      showParameters={false}
      selectedNodeId={null}
      selectedEdgeId={selectedEdgeId}
      isEditEnabled={false}
      onDeleteNode={() => undefined}
      onNodeMove={() => undefined}
      onSelectNode={() => undefined}
      onSelectEdge={() => undefined}
    />
  );

const attr = (attrs: string, name: string): string | null => {
  const match = attrs.match(new RegExp(`${name}="([^"]+)"`));
  return match?.[1] ?? null;
};

const flowPaths = (markup: string): string[] =>
  [...markup.matchAll(/<path\b([^>]*)>/g)]
    .filter(match => /\bclass="[^"]*\bnet-flow-path\b[^"]*"/.test(match[1]))
    .map(match => attr(match[1], 'd'))
    .filter((value): value is string => Boolean(value));

const circles = (markup: string): Point[] =>
  [...markup.matchAll(/<circle\b([^>]*)>/g)]
    .map(match => {
      const cx = Number(attr(match[1], 'cx'));
      const cy = Number(attr(match[1], 'cy'));
      return { x: cx, y: cy };
    })
    .filter(point => Number.isFinite(point.x) && Number.isFinite(point.y));

const hasCircleNear = (markup: string, expected: Point) =>
  circles(markup).some(point => Math.abs(point.x - expected.x) < 0.01 && Math.abs(point.y - expected.y) < 0.01);

const expectCircleNear = (markup: string, expected: Point, label: string) => {
  assert.ok(
    hasCircleNear(markup, expected),
    `Expected junction dot for ${label} at (${expected.x}, ${expected.y})`
  );
};

const targetJunction = (edge: ElkEdge) => {
  const points = sectionPoints(edge);
  return points[points.length - 2];
};

const sourceJunction = (edge: ElkEdge) => sectionPoints(edge)[1];

const ctrlEdge = findEdge('hps_0.h2f_lw_axi_master', 'usb3_module_0.avs_ctrl');
const bulkEdge = findEdge('hps_0.h2f_axi_master', 'usb3_module_0.avs_bulk');

assert.notEqual(edgePath(ctrlEdge), edgePath(bulkEdge), 'avs_ctrl and avs_bulk must route as separate paths');

const ctrlMarkup = renderGraph(ctrlEdge.id);
const ctrlFlows = flowPaths(ctrlMarkup);
assert.deepEqual(
  ctrlFlows,
  [edgePath(ctrlEdge)],
  'Selecting avs_ctrl must animate only the h2f_lw_axi_master -> avs_ctrl path'
);

const bulkMarkup = renderGraph(bulkEdge.id);
const bulkFlows = flowPaths(bulkMarkup);
assert.deepEqual(
  bulkFlows,
  [edgePath(bulkEdge)],
  'Selecting avs_bulk must animate only the h2f_axi_master -> avs_bulk path'
);

const unselectedMarkup = renderGraph(null);
const sync0Edges = edges.filter(edge => edge.targets?.[0] === 'sync_0.avs');
const sync1Edges = edges.filter(edge => edge.targets?.[0] === 'sync_1.avs');

assert.equal(sync0Edges.length, 3, 'sync_0.avs should have fan-in from three masters');
assert.equal(sync1Edges.length, 3, 'sync_1.avs should have fan-in from three masters');

for (const edge of sync0Edges) {
  expectCircleNear(unselectedMarkup, targetJunction(edge), `${edge.sources[0]} -> sync_0.avs fan-in`);
}

for (const edge of sync1Edges) {
  expectCircleNear(unselectedMarkup, targetJunction(edge), `${edge.sources[0]} -> sync_1.avs fan-in`);
}

expectCircleNear(
  unselectedMarkup,
  sourceJunction(findEdge('hps_0.h2f_axi_master', 'sync_0.avs')),
  'hps_0.h2f_axi_master fan-out trunk'
);

console.log(`Renderer junction test passed. Intermediate JSON: ${intermediatePath}`);
