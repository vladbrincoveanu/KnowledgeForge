import type { Edge, Node } from 'reactflow';

// Reserve a horizontal corridor through the middle of the external systems.
// Each column connects to the central service down its own left gutter.
export function layoutContextLevel(nodes: Node[], edges: Edge[] = []) {
  const people = nodes.filter((n) => n.data.type === 'person');
  const systems = nodes.filter((n) => n.data.type === 'system');
  const external = nodes.filter(
    (n) => !['person', 'system'].includes(n.data.type),
  );
  const result: Node[] = [];
  const pitch = 144;

  function place(node: Node, x: number, centerY: number) {
    result.push({
      ...node,
      position: { x, y: centerY - 52 },
      className: 'context-node',
      style: { width: 248, height: 104 },
    });
  }
  function placeColumn(column: Node[], x: number) {
    column.forEach((node, i) =>
      place(node, x, (i - (column.length - 1) / 2) * pitch),
    );
  }
  placeColumn(people, 0);
  placeColumn(systems, 375);
  const useColumns = external.length > 6 && systems.length === 1;
  if (!useColumns) {
    placeColumn(external, 750);
  } else {
    const columns = Math.max(2, Math.round(Math.sqrt(external.length / 2)));
    const rows = Math.ceil(external.length / columns);
    external.forEach((node, index) => {
      const col = index % columns;
      const row = Math.floor(index / columns);
      const above = Math.ceil(rows / 2);
      const distance = row - above + 0.5;
      place(node, 750 + col * 320, distance * pitch);
    });
  }

  return {
    nodes: result,
    edges: useColumns
      ? edges.map((edge) =>
          edge.source === systems[0].id
            ? { ...edge, data: { ...edge.data, columnRoute: true } }
            : edge,
        )
      : edges,
  };
}
