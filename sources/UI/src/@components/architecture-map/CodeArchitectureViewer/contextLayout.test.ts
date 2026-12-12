import { describe, expect, it } from 'vitest';
import { layoutContextLevel } from './contextLayout';

const node = (type: string, id = type) => ({
  id,
  data: { type },
  position: { x: 0, y: 0 },
});

describe('Context layout', () => {
  it('keeps actors, the system and its dependencies in order', () => {
    const [actor, system, storage] = layoutContextLevel([
      node('database'),
      node('person'),
      node('system'),
    ]).nodes;
    expect(actor.position.x).toBeLessThan(system.position.x);
    expect(system.position.x).toBeLessThan(storage.position.x);
  });
  it('fits a large integration map into columns without covering its central connections', () => {
    const external = Array.from({ length: 18 }, (_, i) =>
      node('external_system', String(i)),
    );
    const {
      nodes: [system, ...layout],
      edges,
    } = layoutContextLevel(
      [node('system'), ...external],
      [{ id: 'charge', source: 'system', target: '0' }],
    );
    expect(edges[0].data.columnRoute).toBe(true);
    expect(new Set(layout.map((n) => n.position.x)).size).toBe(3);
    const sizes = layout.map(({ position: p }) => [p.x, p.y]);
    expect(new Set(sizes.map((pair) => pair.join(','))).size).toBe(
      external.length,
    );
    for (const n of layout)
      expect(Math.abs(n.position.y - system.position.y)).toBeGreaterThan(52);
  });
});
