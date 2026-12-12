import React from "react";
import ReactFlow, {
  Node,
  Edge,
  Controls,
  Background,
  BackgroundVariant,
} from "reactflow";

interface GraphViewProps {
  nodes: Node[];
  edges: Edge[];
  onNodesChange: any;
  onEdgesChange: any;
  onNodeClick: any;
  onEdgeClick: any;
  nodeTypes: Record<string, any>;
  edgeTypes: Record<string, any>;
  selectedLevel: string;
}

export default function GraphView({
  nodes,
  edges,
  onNodesChange,
  onEdgesChange,
  onNodeClick,
  onEdgeClick,
  nodeTypes,
  edgeTypes,
  selectedLevel,
}: GraphViewProps) {
  if (nodes.length === 0) {
    return (
      <section aria-label="Architecture diagram" className="graph-container">
        <div className="empty-state">
          <p>No entities match the current filters</p>
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Architecture diagram" className="graph-container">
      <div style={{ width: "100%", height: "100%", minHeight: 0 }}>
        <ReactFlow
          key={`${selectedLevel}-${nodes.length}-${edges.length}`}
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeClick={onNodeClick}
          onEdgeClick={onEdgeClick}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          elementsSelectable
          edgesFocusable
          fitView
          fitViewOptions={{ padding: 0.1, minZoom: 0.1, maxZoom: 2 }}
          attributionPosition="bottom-right"
          minZoom={0.1}
          maxZoom={2.5}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={24}
            size={1.15}
            color="#d7dfeb"
          />
          <Controls />
        </ReactFlow>
      </div>
    </section>
  );
}
