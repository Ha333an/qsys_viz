import { ElkNode } from '../types';

export const applyQuartusVerticalLayout = (graph: ElkNode): ElkNode => {
  const nodes = graph.children ?? [];
  const edges = graph.edges ?? [];
  if (nodes.length === 0) return graph;
  graph.meta = { ...(graph.meta || {}), 'layout.algorithm': 'vertical_custom' };

  const trackBySource = new Map<string, number>();
  const sourcePorts = Array.from(new Set(edges.map(edge => edge.sources?.[0]).filter((id): id is string => Boolean(id))));

  const minTrackCount = 6;
  const trackSpacing = 22;
  const trackOffset = 72;
  const leftPadding = 34;
  const maxTrackIndex = Math.max(minTrackCount - 1, sourcePorts.length - 1);
  const nodeX = leftPadding + trackOffset + (maxTrackIndex + 2) * trackSpacing;
  const rowGap = 20;
  const topPadding = 30;

  let yCursor = topPadding;
  nodes.forEach(node => {
    node.x = nodeX;
    node.y = yCursor;
    const nodeHeight = node.height || 150;
    const ports = node.ports || [];

    const centerTop = 68;
    const centerBottom = Math.max(centerTop, nodeHeight - 20);
    const step = ports.length > 1 ? (centerBottom - centerTop) / (ports.length - 1) : 0;

    ports.forEach((port, index) => {
      const ph = port.height || 22;
      const centerY = ports.length <= 1 ? (centerTop + centerBottom) / 2 : centerTop + index * step;
      if (!port.properties) port.properties = {};
      port.properties['org.eclipse.elk.port.side'] = 'WEST';
      port.x = 0;
      port.y = Math.max(0, Math.round(centerY - ph / 2));
    });

    yCursor += nodeHeight + rowGap;
  });

  const portNodeByPortId = new Map<string, ElkNode>();
  const portById = new Map<string, any>();
  nodes.forEach(node => {
    node.ports?.forEach(port => {
      portNodeByPortId.set(port.id, node);
      portById.set(port.id, port);
    });
  });

  const pushUniquePoint = (points: Array<{ x: number; y: number }>, point: { x: number; y: number }) => {
    const last = points[points.length - 1];
    if (!last || last.x !== point.x || last.y !== point.y) {
      points.push(point);
    }
  };

  const targetYsBySource = new Map<string, number[]>();
  edges.forEach(edge => {
    const sourcePortId = edge.sources?.[0];
    const targetPortId = edge.targets?.[0];
    const targetNode = targetPortId ? portNodeByPortId.get(targetPortId) : undefined;
    const targetPort = targetPortId ? portById.get(targetPortId) : undefined;
    if (!sourcePortId || !targetNode || !targetPort) return;

    const targetY = (targetNode.y || 0) + (targetPort.y || 0) + (targetPort.height || 22) / 2;
    if (!targetYsBySource.has(sourcePortId)) targetYsBySource.set(sourcePortId, []);
    targetYsBySource.get(sourcePortId)!.push(targetY);
  });

  const medianTargetY = (sourcePortId: string) => {
    const values = [...(targetYsBySource.get(sourcePortId) || [])].sort((a, b) => a - b);
    if (values.length === 0) return 0;
    return values[Math.floor(values.length / 2)];
  };

  // Higher destination ports are routed on tracks closer to the modules.
  // This reduces false visual joins where unrelated horizontal branches cross vertical tracks.
  [...sourcePorts]
    .sort((a, b) => {
      const ay = medianTargetY(a);
      const by = medianTargetY(b);
      if (ay !== by) return by - ay;
      return a.localeCompare(b);
    })
    .forEach((sourcePortId, index) => trackBySource.set(sourcePortId, index));

  edges.forEach((edge, index) => {
    const sourcePortId = edge.sources?.[0];
    const targetPortId = edge.targets?.[0];
    if (!sourcePortId || !targetPortId) {
      edge.sections = undefined;
      return;
    }

    const sourceNode = portNodeByPortId.get(sourcePortId);
    const targetNode = portNodeByPortId.get(targetPortId);
    const sourcePort = portById.get(sourcePortId);
    const targetPort = portById.get(targetPortId);
    if (!sourceNode || !targetNode || !sourcePort || !targetPort) {
      edge.sections = undefined;
      return;
    }

    const sourceX = (sourceNode.x || 0) + (sourcePort.x || 0) + (sourcePort.width || 22) / 2;
    const sourceY = (sourceNode.y || 0) + (sourcePort.y || 0) + (sourcePort.height || 22) / 2;
    const targetX = (targetNode.x || 0) + (targetPort.x || 0) + (targetPort.width || 22) / 2;
    const targetY = (targetNode.y || 0) + (targetPort.y || 0) + (targetPort.height || 22) / 2;

    const trackIndex = trackBySource.get(sourcePortId) ?? index;
    const trackX = leftPadding + trackOffset + trackIndex * trackSpacing;

    const bendPoints: Array<{ x: number; y: number }> = [];
    pushUniquePoint(bendPoints, { x: trackX, y: sourceY });
    pushUniquePoint(bendPoints, { x: trackX, y: targetY });

    edge.sections = [{
      id: `${edge.id}_section_0`,
      startPoint: { x: sourceX, y: sourceY },
      bendPoints,
      endPoint: { x: targetX, y: targetY },
    }];
  });

  const maxRight = nodes.reduce((max, node) => Math.max(max, (node.x || 0) + (node.width || 360)), 0);
  graph.width = Math.max(maxRight, nodeX + 360);
  graph.height = Math.max(yCursor + 20, 240);
  return graph;
};
