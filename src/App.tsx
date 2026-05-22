
import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { ElkNode, LayoutAlgorithm, LayoutDirection, LayoutOptions } from './types';
import { convertQsysToElk, getKindColor } from './services/qsysConverter';
import parseHwTclToElk from './services/hwTclParser';
import ElkRenderer from './components/ElkRenderer';

declare const ELK: any;

type PortSide = 'NORTH' | 'SOUTH' | 'EAST' | 'WEST' | 'AUTO';
type LayoutContext = {
  options: LayoutOptions;
  visibleKinds: Record<string, boolean>;
  showParameters: boolean;
  hiddenNodeIds: Set<string>;
  portOverrides: Record<string, PortSide>;
};
type PersistedViewState = {
  sidebarVisible?: boolean;
  editEnabled?: boolean;
};

const cloneGraph = (graph: ElkNode): ElkNode => JSON.parse(JSON.stringify(graph));

const buildLayoutGraph = (
  graph: ElkNode,
  opt: LayoutOptions,
  visibility: Record<string, boolean>,
  showParams: boolean,
  hiddenIds: Set<string>,
  overrides: Record<string, PortSide>
): ElkNode => {
  const g = cloneGraph(graph);
  const isRadial = opt.algorithm === 'radial';
  const effectiveRouting = opt.routing;
  const largestNodeDimension = (g.children ?? []).reduce((max, node) => {
    const w = typeof node.width === 'number' ? node.width : 0;
    const h = typeof node.height === 'number' ? node.height : 0;
    return Math.max(max, w, h);
  }, 0);
  const radialRadius = Math.max(240, Math.round(largestNodeDimension * 0.9));

  if (g.children) {
    g.children = g.children.filter(node => !hiddenIds.has(node.id));
  }

  if (g.edges) {
    g.edges = g.edges.filter(edge => {
      const edgeType = String(edge.meta?.['edge.type'] || edge.labels?.[0]?.text || 'unknown');
      const isKindVisible = visibility[edgeType] ?? true;
      if (!isKindVisible) return false;
      const sourceNodeId = edge.sources[0].split('.')[0];
      const targetNodeId = edge.targets[0].split('.')[0];
      return !hiddenIds.has(sourceNodeId) && !hiddenIds.has(targetNodeId);
    });
  }

  const activePortIds = new Set<string>();
  g.edges?.forEach(edge => {
    edge.sources.forEach(s => activePortIds.add(s));
    edge.targets.forEach(t => activePortIds.add(t));
  });

  g.children?.forEach(node => {
    if (!node.ports) return;

    if (activePortIds.size > 0) {
      node.ports = node.ports.filter(port => activePortIds.has(port.id));
    }

    let hasAnyAutoPort = false;
    node.ports.forEach(port => {
      const override = overrides[port.id];
      if (override === 'AUTO') {
        hasAnyAutoPort = true;
        if (port.properties) {
          delete port.properties['org.eclipse.elk.port.side'];
        }
      } else if (override) {
        if (!port.properties) port.properties = {};
        port.properties['org.eclipse.elk.port.side'] = override;
      }
    });

    if (!node.properties) node.properties = {};
    node.properties['org.eclipse.elk.portConstraints'] = hasAnyAutoPort ? 'FREE' : 'FIXED_SIDE';

    const portCount = node.ports.length;
    if (showParams && node.meta?.parameters) {
      const paramCount = Math.min(15, node.meta.parameters.length);
      node.height = Math.max(210, portCount * 45 + paramCount * 21 + 90);
      node.width = 450;
    } else {
      node.height = Math.max(150, portCount * 45 + 75);
      node.width = 360;
    }
  });

  const applyOptions = (node: ElkNode) => {
    if (!node.properties) node.properties = {};
    node.properties['org.eclipse.elk.algorithm'] = opt.algorithm;
    node.properties['org.eclipse.elk.direction'] = opt.direction;
    node.properties['org.eclipse.elk.edgeRouting'] = effectiveRouting;
    node.properties['org.eclipse.elk.spacing.nodeNode'] = '260';
    node.properties['org.eclipse.elk.spacing.nodeNodeBetweenLayers'] = '260';
    node.properties['org.eclipse.elk.spacing.edgeEdge'] = '48';
    node.properties['org.eclipse.elk.spacing.edgeNode'] = '100';
    node.properties['org.eclipse.elk.separateConnectedComponents'] = 'true';
    node.properties['org.eclipse.elk.componentSpacing'] = '260';

    if (isRadial) {
      node.properties['org.eclipse.elk.spacing.nodeNode'] = '140';
      node.properties['org.eclipse.elk.spacing.nodeNodeBetweenLayers'] = '140';
      node.properties['org.eclipse.elk.spacing.edgeNode'] = '60';
      node.properties['org.eclipse.elk.radial.centerOnRoot'] = 'true';
      node.properties['org.eclipse.elk.radial.compactor'] = 'RADIAL_COMPACTION';
      node.properties['org.eclipse.elk.radial.compactionStepSize'] = '2';
      node.properties['org.eclipse.elk.radial.wedgeCriteria'] = 'NODE_SIZE';
      node.properties['org.eclipse.elk.radial.rotate'] = 'true';
      node.properties['org.eclipse.elk.radial.radius'] = String(radialRadius);
    }

    if (opt.algorithm === 'layered') {
      node.properties['org.eclipse.elk.layered.spacing.nodeNodeBetweenLayers'] = '260';
      node.properties['org.eclipse.elk.layered.spacing.nodeNode'] = '260';
      node.properties['org.eclipse.elk.layered.unnecessaryBendpoints'] = 'false';
      node.properties['org.eclipse.elk.layered.crossingMinimization.strategy'] = 'LAYER_SWEEP';
      node.properties['org.eclipse.elk.layered.layering.strategy'] = 'NETWORK_SIMPLEX';
      node.properties['org.eclipse.elk.layered.nodePlacement.strategy'] = 'BRANDES_KOEPF';
      node.properties['org.eclipse.elk.layered.nodePlacement.bk.fixedAlignment'] = 'BALANCED';
      node.properties['org.eclipse.elk.layered.orthogonal'] = opt.routing === 'ORTHOGONAL' ? 'true' : 'false';
      node.properties['org.eclipse.elk.layered.edgeRouting.slopeUpperBoundAngle'] = '45.0';
      node.properties['org.eclipse.elk.layered.wrapping.multiEdge.improveCuts'] = 'true';
    }
    node.children?.forEach(applyOptions);
  };

  applyOptions(g);
  return g;
};

const applyQuartusVerticalLayout = (graph: ElkNode): ElkNode => {
  const nodes = graph.children ?? [];
  const edges = graph.edges ?? [];
  if (nodes.length === 0) return graph;
  graph.meta = { ...(graph.meta || {}), 'layout.algorithm': 'vertical_custom' };

  const trackBySource = new Map<string, number>();
  const sourcePorts = Array.from(new Set(edges.map(edge => edge.sources?.[0]).filter((id): id is string => Boolean(id)))).sort((a, b) => a.localeCompare(b));
  sourcePorts.forEach((sourcePortId, index) => trackBySource.set(sourcePortId, index));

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

  const nodeById = new Map<string, ElkNode>();
  const portNodeByPortId = new Map<string, ElkNode>();
  const portById = new Map<string, any>();
  nodes.forEach(node => {
    nodeById.set(node.id, node);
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

const escapeXml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/'/g, '&apos;');

const App: React.FC = () => {
  const isDefaultKindVisible = useCallback((kind: string) => {
    const lower = kind.toLowerCase();
    if (lower.includes('reset') || lower.includes('interrupt') || lower.includes('conduit') || lower.includes('clock')) {
      return false;
    }
    return true;
  }, []);

  const buildVisibilityMap = useCallback((graph: ElkNode, previous?: Record<string, boolean>) => {
    const kinds = Array.from(new Set((graph.edges || []).map(edge => String(edge.meta?.['edge.type'] || edge.labels?.[0]?.text || 'unknown'))));
    const next: Record<string, boolean> = {};
    kinds.forEach(kind => {
      next[kind] = previous?.[kind] ?? isDefaultKindVisible(kind);
    });
    return next;
  }, [isDefaultKindVisible]);

  const [originalGraph, setOriginalGraph] = useState<ElkNode | null>(null);
  const [layoutedGraph, setLayoutedGraph] = useState<ElkNode | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showParameters, setShowParameters] = useState(false);
  const [hiddenNodeIds, setHiddenNodeIds] = useState<Set<string>>(new Set());
  const [hideUnconnected, setHideUnconnected] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [isVsCode, setIsVsCode] = useState(false);
  const [sidebarVisible, setSidebarVisible] = useState(true);
  const [editEnabled, setEditEnabled] = useState(false);
  const [addressMapVisible, setAddressMapVisible] = useState(false);
  
  const [portOverrides, setPortOverrides] = useState<Record<string, PortSide>>({});

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [options, setOptions] = useState<LayoutOptions>({
    algorithm: 'vertical_custom',
    direction: 'DOWN',
    routing: 'POLYLINE'
  });

  const [visibleKinds, setVisibleKinds] = useState<Record<string, boolean>>({});

  const elk = useMemo(() => new ELK(), []);
  const latestContextRef = useRef<LayoutContext>({
    options: { algorithm: 'vertical_custom', direction: 'DOWN', routing: 'POLYLINE' },
    visibleKinds: {},
    showParameters: false,
    hiddenNodeIds: new Set<string>(),
    portOverrides: {},
  });
  const layoutRequestIdRef = useRef(0);
  const vscodeApi = useMemo(() => {
    const api = (window as any).acquireVsCodeApi;
    return typeof api === 'function' ? api() : null;
  }, []);

  useEffect(() => {
    if (!vscodeApi) return;
    const state = (vscodeApi.getState?.() as PersistedViewState | undefined) ?? {};
    if (typeof state.sidebarVisible === 'boolean') {
      setSidebarVisible(state.sidebarVisible);
    }
    if (typeof state.editEnabled === 'boolean') {
      setEditEnabled(state.editEnabled);
    }
  }, [vscodeApi]);

  useEffect(() => {
    if (!vscodeApi) return;
    const current = (vscodeApi.getState?.() as PersistedViewState | undefined) ?? {};
    vscodeApi.setState?.({ ...current, sidebarVisible, editEnabled });
  }, [vscodeApi, sidebarVisible, editEnabled]);

  useEffect(() => {
    latestContextRef.current = {
      options,
      visibleKinds,
      showParameters,
      hiddenNodeIds,
      portOverrides,
    };
  }, [options, visibleKinds, showParameters, hiddenNodeIds, portOverrides]);

  const runLayout = useCallback(async (
    graph: ElkNode,
    opt: LayoutOptions,
    visibility: Record<string, boolean>,
    showParams: boolean,
    hiddenIds: Set<string>,
    overrides: Record<string, PortSide>
  ) => {
    const requestId = ++layoutRequestIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const g = buildLayoutGraph(graph, opt, visibility, showParams, hiddenIds, overrides);
      const result = opt.algorithm === 'vertical_custom'
        ? applyQuartusVerticalLayout(g)
        : await elk.layout(g);
      if (requestId !== layoutRequestIdRef.current) return;
      setLayoutedGraph(result);
    } catch (err: any) {
      if (requestId !== layoutRequestIdRef.current) return;
      console.error(err);
      setError("Layout failed: " + err.message);
    } finally {
      if (requestId === layoutRequestIdRef.current) {
        setLoading(false);
      }
    }
  }, [elk]);

  // VS Code Message Listener
  useEffect(() => {
    if (vscodeApi) {
      vscodeApi.postMessage({ type: 'ready' });
    }
  }, [vscodeApi]);


  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const message = event.data;
      if (message.type === 'update') {
        setIsVsCode(true);
        if (!message.text || !message.text.trim()) {
          setOriginalGraph(null);
          setLayoutedGraph(null);
          setError(null);
          return;
        }
        try {
          const graph = convertQsysToElk(message.text);
          const {
            options: currentOptions,
            visibleKinds: currentVisibleKinds,
            showParameters: currentShowParameters,
          } = latestContextRef.current;
          const nextVisibility = buildVisibilityMap(graph, currentVisibleKinds);
          setOriginalGraph(graph);
          setVisibleKinds(nextVisibility);
          setHiddenNodeIds(new Set());
          setPortOverrides({});
          runLayout(graph, currentOptions, nextVisibility, currentShowParameters, new Set(), {});
        } catch (err: any) {
          setLayoutedGraph(null);
          setError("Failed to parse VS Code document: " + err.message);
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [runLayout, buildVisibilityMap]);

  // Hide unconnected modules when toggled.
  useEffect(() => {
    if (!originalGraph) return;

    if (!hideUnconnected) {
      const empty = new Set<string>();
      setHiddenNodeIds(empty);
      runLayout(originalGraph, options, visibleKinds, showParameters, empty, portOverrides);
      return;
    }

    const visibleEdges = (originalGraph.edges ?? []).filter(edge => {
      const edgeType = String(edge.meta?.['edge.type'] || edge.labels?.[0]?.text || 'unknown');
      return visibleKinds[edgeType] ?? true;
    });

    const connected = new Set<string>();
    visibleEdges.forEach(edge => {
      const sourceNodeId = edge.sources[0]?.split('.')[0] || '';
      const targetNodeId = edge.targets[0]?.split('.')[0] || '';
      if (sourceNodeId) connected.add(sourceNodeId);
      if (targetNodeId) connected.add(targetNodeId);
    });

    const toHide = new Set<string>();
    originalGraph.children?.forEach(node => {
      if (node.id.startsWith('__external_')) return;
      if (!connected.has(node.id)) toHide.add(node.id);
    });

    setHiddenNodeIds(toHide);
    runLayout(originalGraph, options, visibleKinds, showParameters, toHide, portOverrides);
  }, [hideUnconnected, originalGraph, options, visibleKinds, showParameters, portOverrides, runLayout]);

    const processFile = (file: File) => {
      const reader = new FileReader();
      reader.onload = (event) => {
        const content = event.target?.result as string;
        try {
          let graph: ElkNode;
          if (file.name.endsWith('.qsys')) {
            graph = convertQsysToElk(content);
          } else if (file.name.toLowerCase().endsWith('.tcl') || file.name.toLowerCase().endsWith('_hw.tcl')) {
            const parsed = parseHwTclToElk(content, file.name);
            if (!parsed) throw new Error('Failed to parse hw.tcl');
            graph = parsed;
          } else {
            graph = JSON.parse(content);
          }
          const nextVisibility = buildVisibilityMap(graph, visibleKinds);
          setOriginalGraph(graph);
          setVisibleKinds(nextVisibility);
          setHiddenNodeIds(new Set());
          setPortOverrides({});
          runLayout(graph, options, nextVisibility, showParameters, new Set(), {});
        } catch (err: any) {
          setLayoutedGraph(null);
          setError("Error parsing file: " + err.message);
        }
      };
      reader.readAsText(file);
    };

    const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      processFile(file);
    };

    const handleDragOver = (e: React.DragEvent) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    };

    const handleDrop = (e: React.DragEvent) => {
      e.preventDefault();
      const file = e.dataTransfer.files?.[0];
      if (!file) return;
      processFile(file);
    };

  const handleNodeMove = useCallback((id: string, dx: number, dy: number) => {
    if (!editEnabled) return;
    setLayoutedGraph(prev => {
      if (!prev || !prev.children) return prev;
      const next = { ...prev };
      next.children = next.children!.map(node => {
        if (node.id === id) {
          return { ...node, x: (node.x || 0) + dx, y: (node.y || 0) + dy };
        }
        return node;
      });
      if (next.edges) {
        next.edges = next.edges.map(edge => ({ ...edge, sections: undefined }));
      }
      return next;
    });
  }, [editEnabled]);

  const exportToDrawIo = () => {
    if (!layoutedGraph) return;
    const DRAWIO_OFFSET = 100;
    const DRAWIO_NODE_EXTRA_HEIGHT = 20;
    const DRAWIO_MIN_PORT_BOTTOM_PADDING = 28;

    let xml = `<?xml version="1.0" encoding="UTF-8"?>
<mxfile host="Electron" modified="${new Date().toISOString()}" agent="qsysViz" version="20.0.0">
  <diagram id="diag_1" name="Qsys Design">
    <mxGraphModel dx="1000" dy="1000" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="827" pageHeight="1169">
      <root>
        <mxCell id="0" />
        <mxCell id="1" parent="0" />`;

    const portCenterMap = new Map<string, { x: number; y: number; side: string }>();

    layoutedGraph.children?.forEach((node) => {
      const label = node.labels?.[0]?.text || node.id;
      const x = (node.x || 0) + DRAWIO_OFFSET;
      const y = (node.y || 0) + DRAWIO_OFFSET;
      const w = node.width || 360;
      const baseHeight = node.height || 150;
      const maxPortBottom = (node.ports || []).reduce((max, port) => {
        const py = port.y || 0;
        const ph = port.height || 22;
        return Math.max(max, py + ph);
      }, 0);
      const h = Math.max(
        baseHeight + DRAWIO_NODE_EXTRA_HEIGHT,
        maxPortBottom + DRAWIO_MIN_PORT_BOTTOM_PADDING
      );
      const nodeId = escapeXml(node.id);
      const safeLabel = escapeXml(String(label));
      xml += `
        <mxCell id="${nodeId}" value="${safeLabel}" style="rounded=1;whiteSpace=wrap;html=1;fontStyle=1;fontSize=18;strokeWidth=2;fillColor=#ffffff;strokeColor=#94a3b8;verticalAlign=top;spacingTop=12;" vertex="1" parent="1">
          <mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry" />
        </mxCell>`;

      node.ports?.forEach((port) => {
        const px = port.x || 0;
        const py = port.y || 0;
        const pw = port.width || 22;
        const ph = port.height || 22;
        const pLabel = port.meta?.label || '';
        const color = port.meta?.['interface.color'] || '#94a3b8';
        const side = String(port.properties?.['org.eclipse.elk.port.side'] || 'WEST');
        const portId = escapeXml(port.id);
        const safePortLabel = escapeXml(String(pLabel));
        portCenterMap.set(port.id, {
          x: Math.round(x + px + pw / 2),
          y: Math.round(y + py + ph / 2),
          side,
        });
        
        let labelAlign = 'left';
        if (side === 'EAST') labelAlign = 'right';

        xml += `
        <mxCell id="${portId}" value="" style="rounded=0;whiteSpace=wrap;html=1;fillColor=${color};strokeColor=#1e293b;" vertex="1" parent="${nodeId}">
          <mxGeometry x="${px}" y="${py}" width="${pw}" height="${ph}" as="geometry" />
        </mxCell>`;

        xml += `
        <mxCell id="label_${portId}" value="${safePortLabel}" style="text;html=1;strokeColor=none;fillColor=none;align=${labelAlign};verticalAlign=middle;whiteSpace=wrap;rounded=0;fontSize=15;fontColor=#000000;fontStyle=1;" vertex="1" parent="${nodeId}">
          <mxGeometry x="${px + (side === 'WEST' ? 30 : -210)}" y="${py}" width="180" height="${ph}" as="geometry" />
        </mxCell>`;
      });
    });

    layoutedGraph.edges?.forEach((edge, i) => {
      const rawSourceId = edge.sources?.[0];
      const rawTargetId = edge.targets?.[0];
      if (!rawSourceId || !rawTargetId) return;
      const sourceId = escapeXml(rawSourceId);
      const targetId = escapeXml(rawTargetId);
      const color = edge.meta?.['edge.color'] || '#475569';
      const strokeWidth = edge.isVector ? 5 : 2.5;
      const sourcePos = portCenterMap.get(rawSourceId);
      const targetPos = portCenterMap.get(rawTargetId);

      const waypoints: Array<{ x: number; y: number }> = [];
      edge.sections?.forEach((section: any) => {
        const pushPoint = (point: any) => {
          if (typeof point?.x === 'number' && typeof point?.y === 'number') {
            waypoints.push({
              x: Math.round(point.x + DRAWIO_OFFSET),
              y: Math.round(point.y + DRAWIO_OFFSET),
            });
          }
        };

        pushPoint(section?.startPoint);
        section?.bendPoints?.forEach((bp: any) => pushPoint(bp));
        pushPoint(section?.endPoint);
      });

      if (waypoints.length === 0 && sourcePos && targetPos) {
        const dx = Math.abs(sourcePos.x - targetPos.x);
        const dy = Math.abs(sourcePos.y - targetPos.y);

        if (sourcePos.side === 'WEST' || sourcePos.side === 'EAST') {
          const laneX = Math.round(Math.min(sourcePos.x, targetPos.x) - Math.max(36, Math.floor(dx * 0.2)));
          waypoints.push({ x: laneX, y: sourcePos.y });
          waypoints.push({ x: laneX, y: targetPos.y });
        } else if (sourcePos.side === 'NORTH' || sourcePos.side === 'SOUTH') {
          const laneY = Math.round(Math.min(sourcePos.y, targetPos.y) - Math.max(24, Math.floor(dy * 0.2)));
          waypoints.push({ x: sourcePos.x, y: laneY });
          waypoints.push({ x: targetPos.x, y: laneY });
        } else if (dx >= dy) {
          const midX = Math.round((sourcePos.x + targetPos.x) / 2);
          waypoints.push({ x: midX, y: sourcePos.y });
          waypoints.push({ x: midX, y: targetPos.y });
        } else {
          const midY = Math.round((sourcePos.y + targetPos.y) / 2);
          waypoints.push({ x: sourcePos.x, y: midY });
          waypoints.push({ x: targetPos.x, y: midY });
        }
      }

      const dedupedPoints = waypoints.filter((pt, idx, arr) =>
        idx === 0 || pt.x !== arr[idx - 1].x || pt.y !== arr[idx - 1].y
      );
      const filteredPoints = dedupedPoints.filter(pt => {
        if (sourcePos && pt.x === sourcePos.x && pt.y === sourcePos.y) return false;
        if (targetPos && pt.x === targetPos.x && pt.y === targetPos.y) return false;
        return true;
      });
      const pointsXml = filteredPoints.map(pt => `<mxPoint x="${pt.x}" y="${pt.y}" />`).join('');
      const geometryXml = pointsXml.length > 0
        ? `<mxGeometry relative="1" as="geometry"><Array as="points">${pointsXml}</Array></mxGeometry>`
        : `<mxGeometry relative="1" as="geometry" />`;

      xml += `
        <mxCell id="edge_${i}" style="edgeStyle=orthogonalEdgeStyle;rounded=0;orthogonalLoop=1;jettySize=auto;html=1;strokeColor=${color};strokeWidth=${strokeWidth};endArrow=block;endFill=1;" edge="1" parent="1" source="${sourceId}" target="${targetId}">
          ${geometryXml}
        </mxCell>`;
    });

    xml += `</root></mxGraphModel></diagram></mxfile>`;

    const blob = new Blob([xml], { type: 'text/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `qsys_design_${Date.now()}.drawio`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const setPortSide = (portId: string, side: PortSide) => {
    const next = { ...portOverrides, [portId]: side };
    setPortOverrides(next);
    if (originalGraph) runLayout(originalGraph, options, visibleKinds, showParameters, hiddenNodeIds, next);
  };

  const updateOptions = (updates: Partial<LayoutOptions>) => {
    let newOptions = { ...options, ...updates };
    if (updates.algorithm === 'vertical_custom') {
      newOptions = { ...newOptions, direction: 'DOWN', routing: 'POLYLINE' };
    }
    if (updates.algorithm && updates.algorithm !== 'vertical_custom' && updates.routing === undefined) {
      newOptions = { ...newOptions, routing: 'ORTHOGONAL' };
    }
    setOptions(newOptions);
    if (originalGraph) runLayout(originalGraph, newOptions, visibleKinds, showParameters, hiddenNodeIds, portOverrides);
  };

  const triggerReroute = () => {
    if (originalGraph) runLayout(originalGraph, options, visibleKinds, showParameters, hiddenNodeIds, portOverrides);
  };

  const toggleVisibility = (kind: string) => {
    const newVisibility = { ...visibleKinds, [kind]: !visibleKinds[kind] };
    setVisibleKinds(newVisibility);
    if (originalGraph) runLayout(originalGraph, options, newVisibility, showParameters, hiddenNodeIds, portOverrides);
  };

  const visibleKindList = useMemo(() => Object.keys(visibleKinds).sort((a, b) => a.localeCompare(b)), [visibleKinds]);

  const addressMap = useMemo(() => {
    if (!originalGraph?.edges) {
      return { masters: [] as string[], slaves: [] as string[], matrix: {} as Record<string, Record<string, string>> };
    }

    const addressEdges = originalGraph.edges.filter((edge) => {
      const kind = String(edge.meta?.['connection.kind'] || '').toLowerCase();
      const type = String(edge.meta?.['edge.type'] || '').toLowerCase();
      const hasAddress = Boolean(edge.meta?.['address.base'] || edge.meta?.['address.range']);
      return hasAddress && (kind.includes('avalon') || type.includes('axi') || type.includes('avalon'));
    });

    const masters = Array.from(new Set(addressEdges.map((edge) => String(edge.meta?.['connection.start'] || edge.sources?.[0] || ''))))
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));

    const slaves = Array.from(new Set(addressEdges.map((edge) => String(edge.meta?.['connection.end'] || edge.targets?.[0] || ''))))
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));

    const matrix: Record<string, Record<string, string>> = {};
    slaves.forEach(slave => {
      matrix[slave] = {};
    });

    addressEdges.forEach((edge) => {
      const master = String(edge.meta?.['connection.start'] || edge.sources?.[0] || '');
      const slave = String(edge.meta?.['connection.end'] || edge.targets?.[0] || '');
      if (!master || !slave) return;
      const value = String(edge.meta?.['address.range'] || edge.meta?.['address.base'] || '-');
      if (!matrix[slave]) matrix[slave] = {};
      matrix[slave][master] = value;
    });

    return { masters, slaves, matrix };
  }, [originalGraph]);

  const exportAddressMapCsv = useCallback(() => {
    if (addressMap.masters.length === 0 || addressMap.slaves.length === 0) return;

    const escapeCsv = (value: string) => `"${String(value).replace(/"/g, '""')}"`;

    const header = ['Slave / Master', ...addressMap.masters].map(escapeCsv).join(',');
    const rows = addressMap.slaves.map((slave) => {
      const cells = [
        slave,
        ...addressMap.masters.map((master) => addressMap.matrix[slave]?.[master] || '')
      ];
      return cells.map(escapeCsv).join(',');
    });

    const csv = [header, ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `address_map_${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [addressMap]);

  const toggleParameters = () => {
    const next = !showParameters;
    setShowParameters(next);
    if (originalGraph) runLayout(originalGraph, options, visibleKinds, next, hiddenNodeIds, portOverrides);
  };

  const handleDeleteNode = useCallback((id: string) => {
    if (!editEnabled) return;
    const next = new Set(hiddenNodeIds);
    next.add(id);
    setHiddenNodeIds(next);
    if (originalGraph) runLayout(originalGraph, options, visibleKinds, showParameters, next, portOverrides);
  }, [editEnabled, originalGraph, options, visibleKinds, showParameters, hiddenNodeIds, portOverrides, runLayout]);

  const restoreAllNodes = () => {
    const emptySet = new Set<string>();
    setHiddenNodeIds(emptySet);
    if (originalGraph) runLayout(originalGraph, options, visibleKinds, showParameters, emptySet, portOverrides);
  };

  const selectedNode = useMemo(() => {
    if (!selectedNodeId || !layoutedGraph) return null;
    return layoutedGraph.children?.find(n => n.id === selectedNodeId);
  }, [selectedNodeId, layoutedGraph]);

  const selectedEdge = useMemo(() => {
    if (!selectedEdgeId || !layoutedGraph) return null;
    return layoutedGraph.edges?.find(e => e.id === selectedEdgeId) || null;
  }, [selectedEdgeId, layoutedGraph]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!editEnabled) return;
      if (event.key !== 'Delete') return;
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      if (selectedNodeId) {
        event.preventDefault();
        handleDeleteNode(selectedNodeId);
        setSelectedNodeId(null);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editEnabled, selectedNodeId, handleDeleteNode]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key.toLowerCase() !== 's') return;

      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) {
        return;
      }

      event.preventDefault();
      setSidebarVisible(prev => !prev);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const resolvePortLabel = useCallback((portId: string) => {
    const nodeId = portId.split('.')[0];
    const node = layoutedGraph?.children?.find(n => n.id === nodeId);
    const port = node?.ports?.find(p => p.id === portId);
    return {
      nodeName: node?.labels?.[0]?.text || nodeId,
      portLabel: port?.meta?.label || portId
    };
  }, [layoutedGraph]);

  const renderAddressMapSection = () => (
    <section className="p-3 bg-white/90 backdrop-blur-lg rounded-xl border border-slate-200 shadow-sm">
      <div className="flex items-center justify-between mb-2">
        <h4 className="text-[12px] font-black text-slate-700 uppercase tracking-widest">Address Map</h4>
        <button onClick={() => setAddressMapVisible(false)} className="text-xs font-black text-slate-700 hover:text-slate-900">Close</button>
      </div>
      <button
        onClick={exportAddressMapCsv}
        disabled={addressMap.masters.length === 0 || addressMap.slaves.length === 0}
        className="text-xs font-black text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-2.5 py-1 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed mb-2"
      >
        Export CSV
      </button>
      {addressMap.masters.length > 0 && addressMap.slaves.length > 0 ? (
        <div className="overflow-auto max-h-[calc(100vh-10rem)]">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr>
                <th className="border border-slate-300 bg-slate-800 text-white p-2 text-left">Slave / Master</th>
                {addressMap.masters.map(master => (
                  <th key={master} className="border border-slate-300 bg-slate-800 text-white p-2 text-left">{master}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {addressMap.slaves.map(slave => (
                <tr key={slave} className="odd:bg-white even:bg-slate-100">
                  <td className="border border-slate-300 p-2 text-slate-700 font-semibold">{slave}</td>
                  {addressMap.masters.map(master => (
                    <td key={`${slave}:${master}`} className="border border-slate-300 p-2 text-slate-700">{addressMap.matrix[slave]?.[master] || '-'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="text-sm text-slate-400 font-bold">No address map entries detected.</div>
      )}
    </section>
  );

  const renderSelectionSection = () => {
    if (selectedNode) {
      return (
        <section className="p-3 bg-white rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between gap-3 mb-3">
            <div className="min-w-0">
              <h3 className="text-sm font-black text-slate-800 truncate">{selectedNode.labels?.[0]?.text}</h3>
              <p className="text-xs text-slate-500 font-bold uppercase truncate">{selectedNode.meta?.kind}</p>
            </div>
            <button onClick={() => setSelectedNodeId(null)} className="p-1.5 hover:bg-slate-100 rounded-md text-slate-400 shrink-0">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </div>

          {selectedNode.meta?.parameters ? (
            <div>
              <h4 className="text-[12px] font-black text-slate-400 uppercase tracking-widest mb-2">Parameters</h4>
              <div className="space-y-1.5">
                {(selectedNode.meta.parameters as any[]).map((p, i) => (
                  <div key={i} className="flex flex-col gap-1 pb-1.5 border-b border-slate-100">
                    <span className="text-xs font-bold text-slate-500 truncate">{p.name}</span>
                    <span className="text-xs font-mono font-semibold text-slate-800 truncate bg-slate-50 p-1.5 rounded leading-tight">{p.value}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="text-xs font-bold text-slate-400">No parameters available.</div>
          )}
        </section>
      );
    }

    if (selectedEdge) {
      const src = resolvePortLabel(selectedEdge.sources[0]);
      const dst = resolvePortLabel(selectedEdge.targets[0]);

      return (
        <section className="p-3 bg-white rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between gap-3 mb-3">
            <div className="min-w-0">
              <h3 className="text-sm font-black text-slate-800 truncate">Net Details</h3>
              <p className="text-xs text-slate-500 font-bold uppercase truncate">{selectedEdge.meta?.['edge.type'] || selectedEdge.labels?.[0]?.text || 'Net'}</p>
            </div>
            <button onClick={() => setSelectedEdgeId(null)} className="p-1.5 hover:bg-slate-100 rounded-md text-slate-400 shrink-0">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </div>

          <div className="space-y-3">
            <section className="p-2 bg-slate-50 rounded-lg border border-slate-100">
              <h4 className="text-[12px] font-black text-slate-400 uppercase tracking-widest mb-2">Type</h4>
              <div className="flex items-center gap-3">
                <div className="w-4 h-4 rounded-full shrink-0" style={{ backgroundColor: selectedEdge.meta?.['edge.color'] || '#475569' }}></div>
                <span className="text-xs font-black text-slate-700 truncate">{selectedEdge.meta?.['edge.type'] || selectedEdge.labels?.[0]?.text || 'Unknown'}</span>
              </div>
            </section>

            <section className="p-2 bg-slate-50 rounded-lg border border-slate-100">
              <h4 className="text-[12px] font-black text-slate-400 uppercase tracking-widest mb-2">Endpoints</h4>
              <div className="space-y-3">
                <div>
                  <div className="text-xs font-bold text-slate-400 uppercase">Source</div>
                  <div className="text-xs font-black text-slate-700 truncate">{src.nodeName}</div>
                  <div className="text-xs text-slate-500 truncate">{src.portLabel}</div>
                </div>
                <div>
                  <div className="text-xs font-bold text-slate-400 uppercase">Destination</div>
                  <div className="text-xs font-black text-slate-700 truncate">{dst.nodeName}</div>
                  <div className="text-xs text-slate-500 truncate">{dst.portLabel}</div>
                </div>
              </div>
            </section>

            <section className="p-2 bg-slate-50 rounded-lg border border-slate-100">
              <h4 className="text-[12px] font-black text-slate-400 uppercase tracking-widest mb-2">Data Width</h4>
              <div className="text-xs font-black text-slate-700 truncate">
                {selectedEdge.meta?.['data.width'] || selectedEdge.meta?.['width'] || selectedEdge.meta?.['edge.width'] || 'Unknown'}
              </div>
            </section>
          </div>
        </section>
      );
    }

    return null;
  };

  const hasAddressMap = addressMapVisible && !loading;

  return (
    <div onDragOver={handleDragOver} onDrop={handleDrop} className="flex flex-col h-screen overflow-hidden bg-[radial-gradient(circle_at_top_left,#f0f9ff_0%,#eef2ff_42%,#f8fafc_100%)] font-sans text-slate-800">
      <header className="no-print sticky top-0 bg-white/75 backdrop-blur-xl border-b border-slate-200/80 px-4 py-2 flex items-center justify-end shadow-sm z-10">
        {error && (
          <div className="mr-auto max-w-[50rem] rounded-xl border border-red-200 bg-red-50/95 px-3 py-2 text-sm font-bold text-red-700 shadow-sm">
            {error}
          </div>
        )}

        <div className="flex items-center gap-2">
          {!isVsCode && (
            <>
              <label className="flex items-center gap-2 text-sm font-bold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 px-4 py-2 rounded-xl cursor-pointer transition-all active:scale-[0.99] shadow-sm">
                Import Qsys
                <input ref={fileInputRef} type="file" className="hidden" accept=".json,.qsys" onChange={handleFileUpload} />
              </label>
            </>
          )}
          <button onClick={exportToDrawIo} disabled={!layoutedGraph} className="flex items-center gap-2 text-sm font-bold text-emerald-900 bg-emerald-100 hover:bg-emerald-200 border border-emerald-200 px-4 py-2 rounded-xl shadow-sm transition-all active:scale-[0.99] disabled:opacity-50">
            Export Draw.io
          </button>
          <button onClick={() => setAddressMapVisible(v => { const next = !v; if (next) setSidebarVisible(false); return next; })} disabled={!layoutedGraph} className="flex items-center gap-2 text-sm font-bold text-sky-900 bg-sky-100 hover:bg-sky-200 border border-sky-200 px-4 py-2 rounded-xl shadow-sm transition-all active:scale-[0.99] disabled:opacity-50">
            {addressMapVisible ? 'Hide Address Map' : 'Address Map'}
          </button>
          <button
            onClick={() => setEditEnabled(prev => !prev)}
            className={`flex items-center gap-2 text-sm font-bold border px-4 py-2 rounded-xl shadow-sm transition-all active:scale-[0.99] ${
              editEnabled
                ? 'text-emerald-900 bg-emerald-100 hover:bg-emerald-200 border-emerald-200'
                : 'text-amber-900 bg-amber-100 hover:bg-amber-200 border-amber-200'
            }`}
          >
            {editEnabled ? 'Editing: On' : 'Editing: Off'}
          </button>
          <button onClick={() => setSidebarVisible(prev => !prev)} className="flex items-center gap-2 text-sm font-bold text-slate-800 bg-white hover:bg-slate-50 border border-slate-200 px-4 py-2 rounded-xl shadow-sm transition-all active:scale-[0.99]">
            {sidebarVisible ? 'Hide Sidebar' : 'Show Sidebar'}
          </button>
        </div>
      </header>

      <div className="flex flex-1 min-w-0 min-h-0 overflow-hidden relative">
        {/* Left Sidebar */}
        {!addressMapVisible && (
          <aside 
            className={`no-print w-96 bg-white/86 backdrop-blur-xl border-r border-slate-200/80 p-4 flex flex-col gap-4 shadow-xl overflow-y-auto absolute left-0 top-0 h-full z-50 transition-transform duration-300 ease-in-out ${sidebarVisible ? 'translate-x-0' : '-translate-x-full'}`}
          >
          {renderSelectionSection()}

          <section>
            <h3 className="text-[13px] font-black text-slate-400 uppercase tracking-widest mb-3">Layout Options</h3>
            <div className="space-y-3">
              <div>
                <label className="text-sm font-bold text-slate-500 mb-1.5 block">Algorithm</label>
                <select value={options.algorithm} onChange={(e) => updateOptions({ algorithm: e.target.value as LayoutAlgorithm })} className="w-full bg-white border border-slate-200 rounded-xl p-2 text-sm font-bold outline-none focus:ring-2 focus:ring-cyan-500/50">
                  <option value="layered">Layered (Standard)</option>
                  <option value="vertical_custom">Vertical (Quartus-Like)</option>
                  <option value="mrtree">Mr. Tree</option>
                  <option value="force">Force Directed</option>
                  <option value="radial">Radial</option>
                </select>
              </div>

              <div>
                <label className="text-sm font-bold text-slate-500 mb-1.5 block">Direction</label>
                <select value={options.direction} onChange={(e) => updateOptions({ direction: e.target.value as LayoutDirection })} className="w-full bg-white border border-slate-200 rounded-xl p-2 text-sm font-bold outline-none focus:ring-2 focus:ring-cyan-500/50">
                  <option value="DOWN">Top to Bottom</option>
                  <option value="RIGHT">Left to Right</option>
                  <option value="UP">Bottom to Top</option>
                  <option value="LEFT">Right to Left</option>
                </select>
              </div>
              
                <button 
                  onClick={triggerReroute}
                  disabled={!originalGraph}
                  className="w-full py-2 bg-cyan-100 hover:bg-cyan-200 text-cyan-900 text-sm font-black rounded-xl transition-colors flex items-center justify-center gap-2 border border-cyan-200 disabled:opacity-50"
                >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                Auto-Reroute Nets
              </button>

              <label className="flex items-center gap-3 p-2 rounded-lg hover:bg-slate-50 cursor-pointer border border-transparent hover:border-slate-100 transition-all">
                <input
                  type="checkbox"
                  checked={showParameters}
                  onChange={toggleParameters}
                  className="w-5 h-5 rounded text-indigo-600 border-slate-300 focus:ring-indigo-500"
                />
                <span className="text-sm font-black text-slate-700 uppercase tracking-tight">Show Parameters</span>
              </label>
              <label className="flex items-center gap-3 p-2 rounded-lg hover:bg-slate-50 cursor-pointer border border-transparent hover:border-slate-100 transition-all">
                <input
                  type="checkbox"
                  checked={hideUnconnected}
                  onChange={() => setHideUnconnected(v => !v)}
                  className="w-5 h-5 rounded text-indigo-600 border-slate-300 focus:ring-indigo-500"
                />
                <span className="text-sm font-black text-slate-700 uppercase tracking-tight">Hide Unconnected Modules</span>
              </label>
            </div>
          </section>

          <section className="flex-1">
            <h3 className="text-[13px] font-black text-slate-400 uppercase tracking-widest mb-3">Legend & Filters</h3>
            <div className="space-y-2">
              {visibleKindList.map((label) => (
                <label key={label} className="flex items-center gap-3 p-2 rounded-lg hover:bg-slate-50 cursor-pointer group">
                  <input
                    type="checkbox"
                    checked={visibleKinds[label]}
                    onChange={() => toggleVisibility(label)}
                    className="w-5 h-5 rounded text-indigo-600 border-slate-300 focus:ring-indigo-500"
                  />
                  <div className="w-4 h-4 rounded-full shrink-0" style={{ backgroundColor: getKindColor(label) }}></div>
                  <span className={`text-sm font-bold ${visibleKinds[label] ? 'text-slate-700' : 'text-slate-400 line-through'}`}>{label}</span>
                </label>
              ))}
              {visibleKindList.length === 0 && (
                <div className="text-sm text-slate-400 font-bold">No connection types detected yet.</div>
              )}
            </div>
          </section>

          {hiddenNodeIds.size > 0 && (
            <section className="bg-rose-50 p-4 rounded-xl border border-rose-100">
              <button 
                onClick={restoreAllNodes}
                className="w-full py-2 bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold rounded-xl transition-colors"
              >
                Restore {hiddenNodeIds.size} Hidden Blocks
              </button>
            </section>
          )}

        </aside>
        )}

        {/* Main Workspace */}
        <main className="flex-1 min-w-0 min-h-0 relative bg-transparent overflow-hidden flex">
          <div className="flex-1 min-w-0 min-h-0 h-full p-8">
            <div className="w-full h-full min-w-0 min-h-0 bg-white/90 border border-slate-200/80 rounded-2xl shadow-xl overflow-hidden">
              <ElkRenderer 
                graph={layoutedGraph} 
                showParameters={showParameters} 
                selectedNodeId={selectedNodeId}
                selectedEdgeId={selectedEdgeId}
                isEditEnabled={editEnabled}
                onDeleteNode={handleDeleteNode}
                onNodeMove={handleNodeMove}
                onSelectNode={(id) => {
                  setSelectedNodeId(id);
                  if (id) setSelectedEdgeId(null);
                }}
                onSelectEdge={(id) => {
                  setSelectedEdgeId(id);
                  if (id) setSelectedNodeId(null);
                }}
              />
            </div>
          </div>

          {hasAddressMap && (
            <section className="no-print absolute inset-0 z-40 bg-white overflow-hidden p-2">
              <div className="h-[calc(100vh-1rem)] max-w-[100%] mx-auto">
                <div className="h-full w-full overflow-auto">
                  {renderAddressMapSection()}
                </div>
              </div>
            </section>
          )}




          {loading && (
             <div className="absolute inset-0 bg-white/60 backdrop-blur-[2px] flex items-center justify-center z-30">
                <div className="animate-pulse flex flex-col items-center gap-4">
                  <div className="w-16 h-16 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin"></div>
                  <span className="text-lg font-black text-indigo-700 tracking-tighter uppercase">Rerouting...</span>
                </div>
             </div>
          )}


        </main>
      </div>
    </div>
  );
};

export default App;
