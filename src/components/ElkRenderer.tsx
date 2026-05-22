
import React, { useEffect, useRef, useState, useMemo } from 'react';
import { ElkNode, ElkEdge, ElkPort } from '../types';

interface ElkRendererProps {
  graph: ElkNode | null;
  showParameters: boolean;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  isEditEnabled: boolean;
  onDeleteNode: (id: string) => void;
  onNodeMove: (id: string, dx: number, dy: number) => void;
  onSelectNode: (id: string | null) => void;
  onSelectEdge: (id: string | null) => void;
}

const ElkRenderer: React.FC<ElkRendererProps> = ({ 
  graph, 
  showParameters, 
  selectedNodeId,
  selectedEdgeId,
  isEditEnabled,
  onDeleteNode, 
  onNodeMove,
  onSelectNode,
  onSelectEdge
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const viewportRef = useRef<SVGGElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  
  const [dragState, setDragState] = useState<{
    nodeId: string;
    lastX: number;
    lastY: number;
    hasMoved: boolean;
  } | null>(null);

  useEffect(() => {
    if (isEditEnabled) return;
    if (!dragState) return;
    setDragState(null);
  }, [isEditEnabled, dragState]);

  const getSVGCoords = (e: React.MouseEvent | MouseEvent) => {
    if (!svgRef.current || !viewportRef.current) return { x: 0, y: 0 };
    const svg = svgRef.current;
    const viewport = viewportRef.current;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const transformed = pt.matrixTransform(viewport.getScreenCTM()!.inverse());
    return { x: transformed.x, y: transformed.y };
  };

  const handleMouseDown = (e: React.MouseEvent, node: ElkNode) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (!isEditEnabled) {
      onSelectNode(node.id);
      return;
    }
    const coords = getSVGCoords(e);
    
    setDragState({
      nodeId: node.id,
      lastX: coords.x,
      lastY: coords.y,
      hasMoved: false
    });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!dragState) return;
    
    const coords = getSVGCoords(e);
    const dx = coords.x - dragState.lastX;
    const dy = coords.y - dragState.lastY;

    if (dx !== 0 || dy !== 0) {
      onNodeMove(dragState.nodeId, dx, dy);
      setDragState({
        ...dragState,
        lastX: coords.x,
        lastY: coords.y,
        hasMoved: true
      });
    }
  };

  const handleMouseUp = (e: React.MouseEvent) => {
    if (dragState) {
      if (!dragState.hasMoved) {
        onSelectNode(dragState.nodeId);
      }
      setDragState(null);
    }
  };

  const handleSvgClick = (e: React.MouseEvent) => {
    if (e.target === svgRef.current) {
      onSelectNode(null);
      onSelectEdge(null);
    }
  };

  // Build a map of all port positions for junction detection
  const portPositions = useMemo(() => {
    const positions = new Map<string, { x: number; y: number; side: string; w: number; h: number }>();
    graph?.children?.forEach(node => {
      const nodeX = node.x || 0;
      const nodeY = node.y || 0;
      const nodeW = node.width || 0;
      const nodeH = node.height || 0;
      
      // Group ports by side
      const portsBySide = { WEST: [] as ElkPort[], EAST: [] as ElkPort[], NORTH: [] as ElkPort[], SOUTH: [] as ElkPort[] };
      node.ports?.forEach(port => {
        const side = (port.properties?.['org.eclipse.elk.port.side'] || 'EAST') as keyof typeof portsBySide;
        portsBySide[side].push(port);
      });

      // Calculate positions for each port based on its side
      Object.entries(portsBySide).forEach(([side, ports]) => {
        ports.forEach((port, index) => {
          const pw = port.width || 0;
          const ph = port.height || 0;
          const hasElkCoords = typeof port.x === 'number' && typeof port.y === 'number';

          if (hasElkCoords) {
            positions.set(port.id, {
              x: nodeX + (port.x || 0) + pw / 2,
              y: nodeY + (port.y || 0) + ph / 2,
              side,
              w: pw,
              h: ph
            });
            return;
          }

          const inset = 2;
          let adjustedX = 0;
          let adjustedY = 0;

          if (side === "WEST") {
            adjustedX = inset;
            const portSpacing = ports.length > 1 ? (nodeH - 20) / (ports.length + 1) : nodeH / 2;
            adjustedY = (index + 1) * portSpacing - ph / 2;
          } else if (side === "EAST") {
            adjustedX = Math.max(inset, nodeW - pw - inset);
            const portSpacing = ports.length > 1 ? (nodeH - 20) / (ports.length + 1) : nodeH / 2;
            adjustedY = (index + 1) * portSpacing - ph / 2;
          } else if (side === "NORTH") {
            adjustedY = inset;
            const portSpacing = ports.length > 1 ? (nodeW - 20) / (ports.length + 1) : nodeW / 2;
            adjustedX = (index + 1) * portSpacing - pw / 2;
          } else if (side === "SOUTH") {
            adjustedY = Math.max(inset, nodeH - ph - inset);
            const portSpacing = ports.length > 1 ? (nodeW - 20) / (ports.length + 1) : nodeW / 2;
            adjustedX = (index + 1) * portSpacing - pw / 2;
          }

          // Clamp to bounds
          adjustedX = Math.max(inset, Math.min(adjustedX, nodeW - pw - inset));
          adjustedY = Math.max(inset, Math.min(adjustedY, nodeH - ph - inset));

          positions.set(port.id, {
            x: nodeX + adjustedX + pw / 2,
            y: nodeY + adjustedY + ph / 2,
            side,
            w: pw,
            h: ph
          });
        });
      });
    });
    return positions;
  }, [graph]);

  // Group edges by source port to detect fan-out (one source to multiple targets)
  const edgesBySource = useMemo(() => {
    const groups = new Map<string, ElkEdge[]>();
    graph?.edges?.forEach(edge => {
      const sourceId = edge.sources[0];
      if (!groups.has(sourceId)) {
        groups.set(sourceId, []);
      }
      groups.get(sourceId)!.push(edge);
    });
    return groups;
  }, [graph]);

  const edgesByTarget = useMemo(() => {
    const groups = new Map<string, ElkEdge[]>();
    graph?.edges?.forEach(edge => {
      const targetId = edge.targets[0];
      if (!groups.has(targetId)) {
        groups.set(targetId, []);
      }
      groups.get(targetId)!.push(edge);
    });
    return groups;
  }, [graph]);

  const getEdgeKindKey = (edge: ElkEdge) =>
    String(edge.meta?.['edge.type'] || edge.labels?.[0]?.text || 'unknown').toLowerCase();

  const isAvalonMemoryMapped = (edge: ElkEdge) => {
    const connectionKind = String(edge.meta?.['connection.kind'] || '').toLowerCase();
    const edgeKind = getEdgeKindKey(edge);
    return (connectionKind === 'avalon' || edgeKind === 'avalon' || edgeKind.includes('avalon_mm'))
      && !edgeKind.includes('streaming');
  };

  const shouldAnimateAsFanout = (edge: ElkEdge) => {
    const edgeKind = getEdgeKindKey(edge);
    return edgeKind !== 'external' && !isAvalonMemoryMapped(edge);
  };

  const selectedFanoutContext = useMemo(() => {
    if (!selectedEdgeId) return null;

    const selectedEdge = graph?.edges?.find(edge => edge.id === selectedEdgeId);
    if (!selectedEdge || !shouldAnimateAsFanout(selectedEdge)) return null;

    const sourceId = selectedEdge?.sources?.[0];
    if (!sourceId) return null;
    const selectedKind = getEdgeKindKey(selectedEdge);

    const siblings = (edgesBySource.get(sourceId) || [])
      .filter(edge => shouldAnimateAsFanout(edge) && getEdgeKindKey(edge) === selectedKind);
    const uniqueTargets = new Set(
      siblings
        .map(edge => edge.targets?.[0])
        .filter((targetId): targetId is string => Boolean(targetId))
    );

    return uniqueTargets.size > 1 ? { sourceId, kindKey: selectedKind } : null;
  }, [graph, selectedEdgeId, edgesBySource]);

  const orderedEdges = useMemo(() => {
    const edges = graph?.edges || [];
    if (!selectedEdgeId) return edges;

    return [...edges].sort((a, b) => {
      const aSelected =
        a.id === selectedEdgeId ||
        (!!selectedFanoutContext && a.sources?.[0] === selectedFanoutContext.sourceId && getEdgeKindKey(a) === selectedFanoutContext.kindKey);
      const bSelected =
        b.id === selectedEdgeId ||
        (!!selectedFanoutContext && b.sources?.[0] === selectedFanoutContext.sourceId && getEdgeKindKey(b) === selectedFanoutContext.kindKey);

      return Number(aSelected) - Number(bSelected);
    });
  }, [graph, selectedEdgeId, selectedFanoutContext]);

  const portInfoById = useMemo(() => {
    const map = new Map<string, { nodeName: string; portName: string }>();
    graph?.children?.forEach(node => {
      const nodeName = node.labels?.[0]?.text || node.id;
      node.ports?.forEach(port => {
        const portName = String(port.meta?.label || port.id);
        map.set(port.id, { nodeName, portName });
      });
    });
    return map;
  }, [graph]);

  const sourcePortIds = useMemo(() => {
    const ids = new Set<string>();
    graph?.edges?.forEach(edge => {
      const id = edge.sources?.[0];
      if (id) ids.add(id);
    });
    return ids;
  }, [graph]);

  const targetPortIds = useMemo(() => {
    const ids = new Set<string>();
    graph?.edges?.forEach(edge => {
      const id = edge.targets?.[0];
      if (id) ids.add(id);
    });
    return ids;
  }, [graph]);

  const hasEdgeFanOut = (edge: ElkEdge) => {
    const siblingEdges = edgesBySource.get(edge.sources?.[0]) || [];
    const uniqueTargets = new Set(siblingEdges.map(e => e.targets?.[0]).filter(Boolean));
    return uniqueTargets.size > 1;
  };

  const hasEdgeFanIn = (edge: ElkEdge) => {
    const siblingEdges = edgesByTarget.get(edge.targets?.[0]) || [];
    const uniqueSources = new Set(siblingEdges.map(e => e.sources?.[0]).filter(Boolean));
    return uniqueSources.size > 1;
  };

  const dedupeJunctions = (junctions: Array<{ x: number; y: number }>) => {
    const seen = new Set<string>();
    return junctions.filter((point) => {
      const key = `${Math.round(point.x * 10) / 10}:${Math.round(point.y * 10) / 10}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };

  const collectSectionJunctions = (edge: ElkEdge) => {
    const hasFanOut = hasEdgeFanOut(edge);
    const hasFanIn = hasEdgeFanIn(edge);
    if (!hasFanOut && !hasFanIn) return [];

    const junctions: Array<{ x: number; y: number }> = [];
    edge.sections?.forEach((section: any) => {
      const points = [section?.startPoint, ...(section?.bendPoints || []), section?.endPoint]
        .filter((point: any) => typeof point?.x === 'number' && typeof point?.y === 'number');
      if (points.length < 3) return;

      if (hasFanOut) {
        junctions.push({ x: points[1].x, y: points[1].y });
      }

      if (isRightAlignedLayout && points.length > 3 && (hasFanOut || hasFanIn)) {
        const targetBranch = points[points.length - 2];
        junctions.push({ x: targetBranch.x, y: targetBranch.y });
      }
    });

    return dedupeJunctions(junctions);
  };

  // Calculate per-edge lateral offset so parallel edges between the same
  // node-pair are visually separated (each net type gets its own lane).
  // We group by SOURCE-NODE + TARGET-NODE (not port positions) because all
  // ports on the same node share the same node-X, making naive Y-band
  // grouping produce all-zero offsets → completely overlapping wires.
  const wireChannels = useMemo(() => {
    const channels = new Map<string, number>();
    const channelSpacing = 30; // px between adjacent parallel nets (pair-level)
    const fanoutSpacing = 14;  // small local spread for fan-out at source

    // 1) Pair-level grouping (inter-node corridor lanes)
    const pairGroups = new Map<string, ElkEdge[]>();
    graph?.edges?.forEach(edge => {
      const srcNode = edge.sources[0].split('.')[0];
      const tgtNode = edge.targets[0].split('.')[0];
      const pairKey = [srcNode, tgtNode].sort().join('||');
      if (!pairGroups.has(pairKey)) pairGroups.set(pairKey, []);
      pairGroups.get(pairKey)!.push(edge);
    });

    const pairOffsets = new Map<string, number>();
    pairGroups.forEach((edges, pairKey) => {
      const count = edges.length;
      const sorted = [...edges].sort((a, b) => {
        const ya = portPositions.get(a.sources[0])?.y ?? 0;
        const yb = portPositions.get(b.sources[0])?.y ?? 0;
        return ya - yb;
      });
      sorted.forEach((edge, i) => {
        const offset = (i - (count - 1) / 2) * channelSpacing;
        pairOffsets.set(edge.id, offset);
      });
    });

    // 2) Fan-out grouping at source port to separate siblings near the node
    const fanoutGroups = new Map<string, ElkEdge[]>();
    graph?.edges?.forEach(edge => {
      const sourcePort = edge.sources[0];
      if (!fanoutGroups.has(sourcePort)) fanoutGroups.set(sourcePort, []);
      fanoutGroups.get(sourcePort)!.push(edge);
    });

    const fanoutOffsets = new Map<string, number>();
    fanoutGroups.forEach(edges => {
      const count = edges.length;
      if (count <= 1) return;
      const sorted = [...edges].sort((a, b) => {
        const ta = portPositions.get(a.targets[0])?.y ?? 0;
        const tb = portPositions.get(b.targets[0])?.y ?? 0;
        return ta - tb;
      });
      sorted.forEach((edge, i) => {
        const offset = (i - (count - 1) / 2) * fanoutSpacing;
        fanoutOffsets.set(edge.id, offset);
      });
    });

    // Combine pair and fanout offsets for final channel offset
    graph?.edges?.forEach(edge => {
      const p = pairOffsets.get(edge.id) ?? 0;
      const f = fanoutOffsets.get(edge.id) ?? 0;
      channels.set(edge.id, p + f);
    });

    return channels;
  }, [graph, portPositions]);

  // Node bounding-box obstacles (with margin) used by the fallback router
  const nodeObstacles = useMemo(() => {
    const margin = 14;
    return (graph?.children || []).map(node => ({
      x1: (node.x || 0) - margin,
      y1: (node.y || 0) - margin,
      x2: (node.x || 0) + (node.width  || 0) + margin,
      y2: (node.y || 0) + (node.height || 0) + margin,
    }));
  }, [graph]);

  const padding = 48;
  const contentBounds = useMemo(() => {
    if (!graph) {
      return { minX: 0, minY: 0, maxX: 800, maxY: 600 };
    }

    let minX = 0;
    let minY = 0;
    let maxX = typeof graph.width === 'number' ? graph.width : 0;
    let maxY = typeof graph.height === 'number' ? graph.height : 0;

    graph.children?.forEach((node) => {
      const x = node.x || 0;
      const y = node.y || 0;
      const w = node.width || 0;
      const h = node.height || 0;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + w);
      maxY = Math.max(maxY, y + h);
    });

    graph.edges?.forEach((edge) => {
      edge.sections?.forEach((section: any) => {
        const points = [section?.startPoint, ...(section?.bendPoints || []), section?.endPoint]
          .filter((point: any) => typeof point?.x === 'number' && typeof point?.y === 'number');
        points.forEach((point: any) => {
          minX = Math.min(minX, point.x);
          minY = Math.min(minY, point.y);
          maxX = Math.max(maxX, point.x);
          maxY = Math.max(maxY, point.y);
        });
      });
    });

    return { minX, minY, maxX, maxY };
  }, [graph]);

  const contentWidth = Math.max(1, Math.ceil(contentBounds.maxX - contentBounds.minX));
  const contentHeight = Math.max(1, Math.ceil(contentBounds.maxY - contentBounds.minY));
  const originX = padding - contentBounds.minX;
  const originY = padding - contentBounds.minY;
  const viewBox = `0 0 ${contentWidth + 2 * padding} ${contentHeight + 2 * padding}`;
  const edgeCount = graph?.edges?.length || 0;
  const denseEdgeMode = edgeCount > 140;
  const ultraDenseEdgeMode = edgeCount > 320;
  const isRightAlignedLayout = graph?.meta?.['layout.algorithm'] === 'vertical_custom';

  useEffect(() => {
    if (!graph || !isRightAlignedLayout) return;
    const container = scrollContainerRef.current;
    if (!container) return;

    const frameId = window.requestAnimationFrame(() => {
      container.scrollLeft = Math.max(0, container.scrollWidth - container.clientWidth);
    });

    return () => window.cancelAnimationFrame(frameId);
  }, [graph, isRightAlignedLayout, contentWidth, contentHeight]);

  if (!graph) {
    return (
      <div className="flex items-center justify-center h-full bg-[#0b1120] text-slate-400">
        <div className="text-center">
          <svg className="w-16 h-16 mx-auto mb-4 opacity-20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1" d="M9 13h6m-3-3v6m5 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
          <p className="font-black text-2xl text-slate-200">No Design Loaded</p>
          <p className="text-lg text-slate-500">Import a .qsys or .json file to begin visualization</p>
        </div>
      </div>
    );
  }

  const renderPort = (port: ElkPort, node: ElkNode) => {
    const side = port.properties?.['org.eclipse.elk.port.side'] || 'WEST';
    const color = port.meta?.['interface.color'] || '#94a3b8';
    const labelText = port.meta?.label || port.id;
    const pw = port.width || 0;
    const ph = port.height || 0;
    
    // Use the same computed center used by edge routing so ports and nets always align.
    const pos = portPositions.get(port.id);
    let adjustedX = (port.x || 0);
    let adjustedY = (port.y || 0);
    if (pos) {
      adjustedX = pos.x - (node.x || 0) - pw / 2;
      adjustedY = pos.y - (node.y || 0) - ph / 2;
    }
    
    // Position text labels closer to the port
    let tx = adjustedX + pw / 2;
    let ty = adjustedY + ph / 2;
    let anchor: "start" | "middle" | "end" = "middle";

    if (side === "WEST") {
      tx = adjustedX + pw + 6;
      anchor = "start";
    } else if (side === "EAST") {
      tx = adjustedX - 6;
      anchor = "end";
    } else if (side === "NORTH") {
      tx = adjustedX + pw / 2;
      ty = adjustedY + ph + 14;
      anchor = "middle";
    } else if (side === "SOUTH") {
      tx = adjustedX + pw / 2;
      ty = adjustedY - 6;
      anchor = "middle";
    }

    const isSourcePort = sourcePortIds.has(port.id);
    const isTargetPort = targetPortIds.has(port.id);
    const portRole: 'output' | 'input' | 'unknown' =
      isSourcePort && !isTargetPort ? 'output' :
      isTargetPort && !isSourcePort ? 'input' :
      isSourcePort ? 'output' :
      isTargetPort ? 'input' :
      'unknown';

    const outsideDirection = side === 'WEST' ? 'left' : side === 'EAST' ? 'right' : side === 'NORTH' ? 'up' : 'down';
    const inwardDirection = side === 'WEST' ? 'right' : side === 'EAST' ? 'left' : side === 'NORTH' ? 'down' : 'up';
    const glyphDirection =
      portRole === 'output' ? outsideDirection :
      portRole === 'input' ? inwardDirection :
      outsideDirection;

    const midX = adjustedX + pw / 2;
    const midY = adjustedY + ph / 2;
    const inset = Math.max(2, Math.min(pw, ph) * 0.16);

    let trianglePoints = '';
    let barX1 = adjustedX;
    let barY1 = adjustedY;
    let barX2 = adjustedX;
    let barY2 = adjustedY + ph;

    if (glyphDirection === 'left') {
      trianglePoints = `${adjustedX},${midY} ${adjustedX + pw - inset},${adjustedY} ${adjustedX + pw - inset},${adjustedY + ph}`;
      barX1 = adjustedX + pw - 1;
      barY1 = adjustedY + 1;
      barX2 = adjustedX + pw - 1;
      barY2 = adjustedY + ph - 1;
    } else if (glyphDirection === 'right') {
      trianglePoints = `${adjustedX + pw},${midY} ${adjustedX + inset},${adjustedY} ${adjustedX + inset},${adjustedY + ph}`;
      barX1 = adjustedX + 1;
      barY1 = adjustedY + 1;
      barX2 = adjustedX + 1;
      barY2 = adjustedY + ph - 1;
    } else if (glyphDirection === 'up') {
      trianglePoints = `${midX},${adjustedY} ${adjustedX},${adjustedY + ph - inset} ${adjustedX + pw},${adjustedY + ph - inset}`;
      barX1 = adjustedX + 1;
      barY1 = adjustedY + ph - 1;
      barX2 = adjustedX + pw - 1;
      barY2 = adjustedY + ph - 1;
    } else {
      trianglePoints = `${midX},${adjustedY + ph} ${adjustedX},${adjustedY + inset} ${adjustedX + pw},${adjustedY + inset}`;
      barX1 = adjustedX + 1;
      barY1 = adjustedY + 1;
      barX2 = adjustedX + pw - 1;
      barY2 = adjustedY + 1;
    }

    return (
      <g key={port.id}>
        <polygon
          points={trianglePoints}
          fill={color}
          stroke="#020617"
          strokeWidth="1.4"
        />
        <line
          x1={barX1}
          y1={barY1}
          x2={barX2}
          y2={barY2}
          stroke="#020617"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
        <text
          x={tx}
          y={ty}
          textAnchor={anchor}
          dominantBaseline="middle"
          fill="#e2e8f0"
          pointerEvents="none"
          style={{ fontSize: '13px', fontWeight: '800', fontFamily: 'Inter, sans-serif' }}
        >
          {labelText}
        </text>
      </g>
    );
  };

  const renderNode = (node: ElkNode) => {
    const params = (node.meta?.parameters || []) as {name: string, value: string}[];
    const displayParams = showParameters && params.length > 0 && (node.height || 0) > 180; 
    const isDragging = dragState?.nodeId === node.id;
    const isSelected = selectedNodeId === node.id;
    const nodeKind = String(node.meta?.kind || '');

    let nodeFill = '#1e293b';
    if (node.id === '__external_input__') {
      nodeFill = '#172554';
    } else if (node.id === '__external_output__') {
      nodeFill = '#431407';
    } else if (nodeKind.startsWith('altera_')) {
      nodeFill = '#1e3a8a';
    }

    return (
      <g 
        key={node.id} 
        transform={`translate(${node.x || 0}, ${node.y || 0})`}
        onMouseDown={(e) => handleMouseDown(e, node)}
        className="select-none"
      >
        <rect
          width={node.width}
          height={node.height}
          rx="12"
          fill={nodeFill}
          stroke={isSelected ? "#22d3ee" : isDragging ? "#67e8f9" : "#475569"}
          strokeWidth={isSelected || isDragging ? "4" : "3"}
          style={isSelected ? { filter: 'drop-shadow(0 0 14px rgba(34, 211, 238, 0.45))' } : {}}
          className={`transition-all ${isDragging ? 'opacity-90' : 'shadow-md'} ${isEditEnabled ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'} hover:stroke-cyan-300`}
        />
        
        {node.labels?.[0] && (
          <text
            x={node.width! / 2}
            y={28}
            textAnchor="middle"
            dominantBaseline="middle"
            fill="#f8fafc"
            pointerEvents="none"
            style={{ fontSize: '18px', fontWeight: '900', fontFamily: 'Inter, sans-serif' }}
          >
            {node.labels[0].text}
          </text>
        )}

        {node.meta?.kind && (
            <text
              x={node.width! / 2}
              y={46}
              textAnchor="middle"
              dominantBaseline="middle"
              fill="#cbd5e1"
              pointerEvents="none"
              style={{ fontSize: '12px', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.05em' }}
            >
              {node.meta.kind}
            </text>
        )}

        {displayParams && (
          <g transform={`translate(${(node.width || 360) - 24}, 78)`} pointerEvents="none">
            {params.slice(0, 10).map((p, i) => (
              <text
                key={i}
                x={0}
                y={i * 21}
                textAnchor="end"
                fill="#f8fafc"
                style={{ fontSize: '14px', fontWeight: '700', fontFamily: 'monospace' }}
              >
                <tspan fill="#38bdf8">{p.name}:</tspan> {p.value}
              </text>
            ))}
          </g>
        )}

        {isEditEnabled && (
          <g 
            className="cursor-pointer group/del" 
            onClick={(e) => {
              e.stopPropagation();
              onDeleteNode(node.id);
            }}
            transform={`translate(${node.width! - 36}, 12)`}
          >
            <circle r="13" cx="13" cy="13" fill="#7f1d1d" className="group-hover/del:fill-red-500 transition-colors" />
            <path 
              d="M8 8L18 18M18 8L8 18" 
              stroke="#fecaca"
              strokeWidth="2" 
              strokeLinecap="round" 
              className="group-hover/del:stroke-white transition-colors"
            />
          </g>
        )}

        {node.ports?.map(port => renderPort(port, node))}
        {node.children?.map(renderNode)}
      </g>
    );
  };

  const renderEdge = (edge: ElkEdge) => {
    const edgeColor = edge.meta?.['edge.color'] || '#475569';
    const markerId = `arrow-${edge.id}`;
    const selectedMarkerId = `arrow-selected-${edge.id}`;
    const hasSections = !!(edge.sections && edge.sections.length > 0);
    
    const sourcePos = portPositions.get(edge.sources[0]);
    const targetPos = portPositions.get(edge.targets[0]);

    const getAnchor = (p: { x: number; y: number; side: string; w: number; h: number }) => {
      return { x: p.x, y: p.y, side: p.side };
    };

    const sourcePortId = edge.sources?.[0] || '';
    const targetPortId = edge.targets?.[0] || '';
    const sourceInfo = portInfoById.get(sourcePortId);
    const targetInfo = portInfoById.get(targetPortId);
    const sourceLabel = sourceInfo ? `${sourceInfo.nodeName}.${sourceInfo.portName}` : sourcePortId;
    const targetLabel = targetInfo ? `${targetInfo.nodeName}.${targetInfo.portName}` : targetPortId;
    const sourceEndpoint = String(edge.meta?.['connection.start'] || sourceLabel);
    const edgeType = String(edge.meta?.['edge.type'] || edge.labels?.[0]?.text || 'Unknown');
    const rawNetName = String(edge.meta?.['connection.name'] || edge.meta?.['connection.id'] || '');
    const netName = rawNetName && rawNetName !== 'undefined' ? rawNetName : `${sourceEndpoint} -> ${targetLabel}`;
    const tooltipText = `Net: ${netName}\nType: ${edgeType}\nSource: ${sourceEndpoint}`;
    
    const hasFanOut = hasEdgeFanOut(edge);
    const hasFanIn = hasEdgeFanIn(edge);
    
    // Get channel offset for this edge
    const channelOffset = wireChannels.get(edge.id) || 0;
    
    // Generate schematic-style orthogonal path with obstacle avoidance and
    // per-edge lane separation.
    //
    // Every independent edge between the same source→target node pair receives
    // a unique channelOffset (computed in wireChannels).  That offset is used
    // as the BASE for the routing search, so parallel nets always land in
    // different columns/rows of the inter-node corridor.
    //
    // Search order:
    //   1. H-V-H  with midX = midpoint + channelOffset  (+ small sweep if blocked)
    //   2. V-H-V  with midY = midpoint + channelOffset
    //   3. Wide box-detour for retrograde / feedback edges
    //   4. Unchecked fallback
    const createSchematicPath = (
      src: { x: number; y: number; side: string },
      tgt: { x: number; y: number; side: string }
    ): { path: string; junctions: { x: number; y: number }[] } => {
      const baseOffset = 40;
      const junctions: { x: number; y: number }[] = [];
      const routeMinX = contentBounds.minX + 8;
      const routeMaxX = contentBounds.maxX - 8;
      const routeMinY = contentBounds.minY + 8;
      const routeMaxY = contentBounds.maxY - 8;
      const clamp = (value: number, min: number, max: number) => {
        if (max <= min) return value;
        return Math.max(min, Math.min(max, value));
      };
      const clampX = (value: number) => clamp(value, routeMinX, routeMaxX);
      const clampY = (value: number) => clamp(value, routeMinY, routeMaxY);

      // Exit stub from source
      let sx = src.x, sy = src.y;
      if      (src.side === 'EAST')  sx += baseOffset;
      else if (src.side === 'WEST')  sx -= baseOffset;
      else if (src.side === 'NORTH') sy -= baseOffset;
      else if (src.side === 'SOUTH') sy += baseOffset;

      // Entry stub to target
      let tx = tgt.x, ty = tgt.y;
      if      (tgt.side === 'EAST')  tx += baseOffset;
      else if (tgt.side === 'WEST')  tx -= baseOffset;
      else if (tgt.side === 'NORTH') ty -= baseOffset;
      else if (tgt.side === 'SOUTH') ty += baseOffset;

      sx = clampX(sx);
      tx = clampX(tx);
      sy = clampY(sy);
      ty = clampY(ty);

      if (hasFanOut) {
        junctions.push({ x: sx, y: sy });
      }

      // ── Obstacle helpers ─────────────────────────────────────────────────
      const segIntersectsRect = (
        v: {x:number;y:number}, w: {x:number;y:number},
        r: {x1:number;y1:number;x2:number;y2:number}
      ): boolean => {
        if (v.x >= r.x1 && v.x <= r.x2 && v.y >= r.y1 && v.y <= r.y2) return true;
        if (w.x >= r.x1 && w.x <= r.x2 && w.y >= r.y1 && w.y <= r.y2) return true;
        const cross = (p1:any,p2:any,p3:any,p4:any) => {
          const o = (a:any,b:any,c:any) => (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
          return o(p1,p2,p3)*o(p1,p2,p4)<0 && o(p3,p4,p1)*o(p3,p4,p2)<0;
        };
        const {x1,y1,x2,y2} = r;
        return cross(v,w,{x:x1,y:y1},{x:x2,y:y1})
            || cross(v,w,{x:x2,y:y1},{x:x2,y:y2})
            || cross(v,w,{x:x2,y:y2},{x:x1,y:y2})
            || cross(v,w,{x:x1,y:y2},{x:x1,y:y1});
      };

      const A = {x: sx, y: sy};
      const B = {x: tx, y: ty};

      const is3SegClear = (m1: {x:number;y:number}, m2: {x:number;y:number}) =>
        !nodeObstacles.some(r =>
          segIntersectsRect(A, m1, r) || segIntersectsRect(m1, m2, r) || segIntersectsRect(m2, B, r)
        );

      // ── Routing search ────────────────────────────────────────────────────
      // Fine search offsets around the preferred column (step = 20 px).
      // The first candidate IS the channelOffset itself, followed by small
      // perturbations in case that column is blocked by a node.
      const step = 20;
      const fineShifts = [0, 1,-1, 2,-2, 3,-3, 5,-5, 8,-8, 12,-12, 18,-18, 25,-25, 35,-35];

      // 1. H-V-H: preferred midX = (sx+tx)/2 + channelOffset
      //    Each edge in a group has a distinct channelOffset → distinct column.
      const baseMidX = (sx + tx) / 2 + channelOffset;
      for (const s of fineShifts) {
        const midX = clampX(baseMidX + s * step);
        if (is3SegClear({x: midX, y: sy}, {x: midX, y: ty})) {
          return {
            path: `M ${src.x} ${src.y} L ${sx} ${sy} L ${midX} ${sy} L ${midX} ${ty} L ${tx} ${ty} L ${tgt.x} ${tgt.y}`,
            junctions,
          };
        }
      }

      // 2. V-H-V: preferred midY = (sy+ty)/2 + channelOffset
      const baseMidY = (sy + ty) / 2 + channelOffset;
      for (const s of fineShifts) {
        const midY = clampY(baseMidY + s * step);
        if (is3SegClear({x: sx, y: midY}, {x: tx, y: midY})) {
          return {
            path: `M ${src.x} ${src.y} L ${sx} ${sy} L ${sx} ${midY} L ${tx} ${midY} L ${tx} ${ty} L ${tgt.x} ${tgt.y}`,
            junctions,
          };
        }
      }

      // 3. Wide box-detour for EAST→WEST feedback (source right of target)
      if (src.side === 'EAST' && tgt.side === 'WEST' && tx <= sx) {
        const detour = 80 + Math.abs(channelOffset);
        const midY = clampY((sy + ty) / 2 + channelOffset);
        const rightDetourX = clampX(sx + detour);
        const leftDetourX = clampX(tx - detour);
        return {
          path: `M ${src.x} ${src.y} L ${sx} ${sy} L ${rightDetourX} ${sy} L ${rightDetourX} ${midY} L ${leftDetourX} ${midY} L ${leftDetourX} ${ty} L ${tx} ${ty} L ${tgt.x} ${tgt.y}`,
          junctions,
        };
      }

      // 4. Last resort: forced H-V-H at the preferred column (ignores obstacles)
      const fallbackMidX = clampX(baseMidX);
      return {
        path: `M ${src.x} ${src.y} L ${sx} ${sy} L ${fallbackMidX} ${sy} L ${fallbackMidX} ${ty} L ${tx} ${ty} L ${tgt.x} ${tgt.y}`,
        junctions,
      };
    };

    let sectionPath = '';
    let hasSectionPath = false;
    let sectionsAreOrthogonal = true;
    const sectionJunctions: Array<{ x: number; y: number }> = [];

    if (hasSections) {
      const sectionPaths: string[] = [];
      edge.sections!.forEach((section: any) => {
        const points = [section?.startPoint, ...(section?.bendPoints || []), section?.endPoint]
          .filter((point: any) => typeof point?.x === 'number' && typeof point?.y === 'number');
        if (points.length < 2) return;
        hasSectionPath = true;

        for (let i = 1; i < points.length; i += 1) {
          const prev = points[i - 1];
          const current = points[i];
          const horizontal = Math.abs(prev.y - current.y) <= 0.5;
          const vertical = Math.abs(prev.x - current.x) <= 0.5;
          if (!horizontal && !vertical) {
            sectionsAreOrthogonal = false;
            break;
          }
        }

        let d = `M ${points[0].x} ${points[0].y}`;
        for (let i = 1; i < points.length; i += 1) {
          d += ` L ${points[i].x} ${points[i].y}`;
        }
        sectionPaths.push(d);

        if ((hasFanOut || hasFanIn) && points.length > 2) {
          if (hasFanOut) {
            sectionJunctions.push({ x: points[1].x, y: points[1].y });
          }

          if (isRightAlignedLayout && points.length > 3) {
            const targetBranch = points[points.length - 2];
            sectionJunctions.push({ x: targetBranch.x, y: targetBranch.y });
          }
        }
      });
      sectionPath = sectionPaths.join(' ');
    }

    const renderPathGroup = (path: string, junctions: Array<{ x: number; y: number }> = []) => {
      const isSelectedEdge = selectedEdgeId === edge.id;
      const isFanoutTreeSegment =
        !!selectedFanoutContext &&
        selectedFanoutContext.sourceId === sourcePortId &&
        selectedFanoutContext.kindKey === getEdgeKindKey(edge);
      const isAnimatedNetSegment = isSelectedEdge || isFanoutTreeSegment;
      const isHighlightedNetSegment = isSelectedEdge || isFanoutTreeSegment;
      const flowDash = edge.isVector ? '16 10' : '10 8';
      const flowDuration = edge.isVector ? '0.9s' : '1.25s';
      const showMarkers = !denseEdgeMode;
      const showAnimatedFlow = isAnimatedNetSegment;
      const showHitArea = !denseEdgeMode;
      const showIsolationStroke = isRightAlignedLayout && !ultraDenseEdgeMode;
      const visibleJunctions = dedupeJunctions(junctions);
      const showJunctions = visibleJunctions.length > 0 && (isRightAlignedLayout || !denseEdgeMode || isAnimatedNetSegment);
      const baseStrokeWidth = ultraDenseEdgeMode
        ? (edge.isVector ? "2.1" : "1.2")
        : denseEdgeMode
          ? (edge.isVector ? "2.6" : "1.6")
          : (edge.isVector ? "3.5" : "2");
      const isolationStrokeWidth = denseEdgeMode
        ? (edge.isVector ? "6" : "4")
        : (edge.isVector ? "8" : "6");
      const baseOpacity = denseEdgeMode ? (isAnimatedNetSegment ? 1 : 0.72) : (isAnimatedNetSegment ? 1 : 0.55);

      return (
        <g key={edge.id}>
          {!denseEdgeMode && <title>{tooltipText}</title>}
          {showMarkers && (
            <defs>
              <marker id={markerId} markerWidth="14" markerHeight="14" refX="12" refY="7" markerUnits="userSpaceOnUse" orient="auto">
                <path d="M0,0 L14,7 L0,14 Z" fill={edgeColor} />
              </marker>
              <marker id={selectedMarkerId} markerWidth="14" markerHeight="14" refX="12" refY="7" markerUnits="userSpaceOnUse" orient="auto">
                <path d="M0,0 L14,7 L0,14 Z" fill="#22d3ee" />
              </marker>
            </defs>
          )}
          {showIsolationStroke && (
            <path
              d={path}
              fill="none"
              stroke="#0b1120"
              strokeWidth={isolationStrokeWidth}
              strokeLinejoin="round"
              strokeLinecap={denseEdgeMode ? 'butt' : 'round'}
              shapeRendering={denseEdgeMode ? 'crispEdges' : 'geometricPrecision'}
              opacity={0.96}
              pointerEvents="none"
            />
          )}
          <path
            d={path}
            fill="none"
            stroke={edgeColor}
            strokeWidth={baseStrokeWidth}
            markerEnd={showMarkers ? `url(#${markerId})` : undefined}
            strokeLinejoin="round"
            strokeLinecap={denseEdgeMode ? 'butt' : 'round'}
            shapeRendering={denseEdgeMode ? 'crispEdges' : 'geometricPrecision'}
            opacity={baseOpacity}
            pointerEvents={showHitArea ? undefined : 'visibleStroke'}
            onClick={
              showHitArea
                ? undefined
                : (e) => {
                    e.stopPropagation();
                    onSelectEdge(edge.id);
                  }
            }
          />
          {isHighlightedNetSegment && (
            <>
              {!denseEdgeMode && (
                <path
                  d={path}
                  fill="none"
                  stroke="#0f172a"
                  strokeWidth={edge.isVector ? "9" : "7"}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  opacity={0.95}
                />
              )}
              <path
                d={path}
                fill="none"
                stroke="#22d3ee"
                strokeWidth={denseEdgeMode ? (edge.isVector ? "4.5" : "3.5") : (edge.isVector ? "6" : "4.5")}
                markerEnd={showMarkers ? `url(#${selectedMarkerId})` : undefined}
                strokeLinejoin="round"
                strokeLinecap="round"
                shapeRendering={denseEdgeMode ? 'crispEdges' : 'geometricPrecision'}
                opacity={1}
              />
            </>
          )}
          {showAnimatedFlow && (
            <path
              d={path}
              fill="none"
              stroke="#f8fafc"
              strokeWidth={edge.isVector ? "2.2" : "1.8"}
              strokeDasharray={flowDash}
              strokeLinecap="round"
              opacity={1}
              className="net-flow-path"
              style={{ animationDuration: flowDuration }}
              pointerEvents="none"
            />
          )}
          {showHitArea && (
            <path
              d={path}
              fill="none"
              stroke="transparent"
              strokeWidth={edge.isVector ? "12" : "10"}
              onClick={(e) => {
                e.stopPropagation();
                onSelectEdge(edge.id);
              }}
            />
          )}
          {showJunctions && visibleJunctions.map((j, idx) => (
            <circle
              key={`junction-${idx}`}
              cx={j.x}
              cy={j.y}
              r={edge.isVector ? 5 : 4}
              fill={isHighlightedNetSegment ? '#22d3ee' : isAnimatedNetSegment ? '#f59e0b' : edgeColor}
              stroke="#0b1120"
              strokeWidth={edge.isVector ? 2 : 1.5}
              pointerEvents="none"
            />
          ))}
        </g>
      );
    };

    if (hasSectionPath && sectionsAreOrthogonal) {
      return renderPathGroup(sectionPath, sectionJunctions);
    }

    if (sourcePos && targetPos) {
      const sourceAnchor = getAnchor(sourcePos);
      const targetAnchor = getAnchor(targetPos);
      const { path, junctions } = createSchematicPath(sourceAnchor, targetAnchor);
      return renderPathGroup(path, junctions);
    }

    if (hasSectionPath) {
      return renderPathGroup(sectionPath, sectionJunctions);
    }

    return null;
  };

  const renderEdgeJunctionOverlay = (edge: ElkEdge) => {
    const junctions = collectSectionJunctions(edge);
    if (junctions.length === 0) return null;

    const sourcePortId = edge.sources?.[0] || '';
    const isSelectedEdge = selectedEdgeId === edge.id;
    const isFanoutTreeSegment =
      !!selectedFanoutContext &&
      selectedFanoutContext.sourceId === sourcePortId &&
      selectedFanoutContext.kindKey === getEdgeKindKey(edge);
    const isAnimatedNetSegment = isSelectedEdge || isFanoutTreeSegment;
    const shouldShow = isRightAlignedLayout || !denseEdgeMode || isAnimatedNetSegment;
    if (!shouldShow) return null;

    const edgeColor = edge.meta?.['edge.color'] || '#475569';
    const dotFill = isAnimatedNetSegment ? '#22d3ee' : edgeColor;
    const dotRadius = edge.isVector ? 5 : 4;

    return (
      <g key={`${edge.id}-junction-overlay`} pointerEvents="none">
        {junctions.map((j, idx) => (
          <circle
            key={`junction-overlay-${idx}`}
            cx={j.x}
            cy={j.y}
            r={dotRadius}
            fill={dotFill}
            stroke="#0b1120"
            strokeWidth={edge.isVector ? 2 : 1.5}
          />
        ))}
      </g>
    );
  };

  const canvasWidth = contentWidth + 2 * padding;
  const canvasHeight = contentHeight + 2 * padding;

  return (
    <div
      ref={scrollContainerRef}
      className="w-full h-full min-w-0 min-h-0 overflow-scroll bg-[#0b1120]"
      style={{ contain: 'layout paint size', willChange: 'scroll-position' }}
    >
      <div style={{ width: `${canvasWidth}px`, height: `${canvasHeight}px`, marginLeft: isRightAlignedLayout ? 'auto' : undefined }}>
        <svg
          id="main-elk-svg"
          ref={svgRef}
          className={`block ${dragState ? 'cursor-grabbing' : ''}`}
          width={canvasWidth}
          height={canvasHeight}
          viewBox={viewBox}
          xmlns="http://www.w3.org/2000/svg"
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          onClick={handleSvgClick}
        >
          <style>
            {`
              @keyframes netFlow {
                from { stroke-dashoffset: 24; }
                to { stroke-dashoffset: 0; }
              }
              .net-flow-path {
                animation-name: netFlow;
                animation-timing-function: linear;
                animation-iteration-count: infinite;
              }
            `}
          </style>
          <g className="svg-pan-zoom_viewport" ref={viewportRef}>
            <g transform={`translate(${originX}, ${originY})`}>
              {orderedEdges.map(renderEdge)}
              {orderedEdges.map(renderEdgeJunctionOverlay)}
              {graph.children?.map(renderNode)}
            </g>
          </g>
        </svg>
      </div>
    </div>
  );
};

export default ElkRenderer;
