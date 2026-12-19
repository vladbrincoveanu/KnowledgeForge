import { describe, it, expect, vi, afterEach } from 'vitest';
import { buildMap, publicRepo, type SymbolInfo } from './map';
import { graphAnswer, answerInTab } from './questions';

describe('browser workspace', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('accepts public GitHub repository URLs only', () => {
    expect(publicRepo('https://github.com/acme/orders.git')).toBe(
      'acme/orders',
    );
    const pin = 'a'.repeat(40);
    expect(publicRepo('https://github.com/acme/orders/tree/' + pin)).toBe(
      'acme/orders',
    );
    for (const url of [
      'https://github.com/o/p/tree/main',
      'https://github.com/o/p/tree/' + pin + '/src',
      'https://github.com/org/project/issues',
      'http://github.com/o/p',
      'https://github.com/o/..',
      'https://user@github.com/org/project',
      'https://example.com/o/p',
      'https://github.com/o/p?token=x',
    ]) {
      expect(publicRepo(url)).toBeNull();
    }
  });
  it('maps source locations and unambiguous calls without carrying code', () => {
    const base = {
      language: 'javascript',
      kind: 'function',
      line: 1,
      source: 'api.js',
    };
    const symbols: SymbolInfo[] = [
      { ...base, name: 'pay', calls: ['receipt', 'receipt', 'unknown'] },
      { ...base, name: 'receipt', calls: [], line: 6 },
    ];
    const map = buildMap('checkout', symbols, new Map(), [], new Map(), 1, 0);
    expect(map.relationships.components).toMatchObject([
      { from: 'pay', to: 'receipt' },
    ]);
    expect(map.components[1].description).toBe('Defined in api.js L6');
    expect(JSON.stringify(map)).not.toContain('unknown');
  });
  it('does not link ambiguous symbols or assert calls across processes', () => {
    const node = {
      kind: 'function',
      language: 'go',
      source: 'main.go',
      line: 1,
      calls: [],
    };
    const items = [
      { ...node, name: 'main', calls: ['send', 'api'] },
      { ...node, name: 'send' },
      { ...node, name: 'send', source: 'alt.go' },
      { ...node, name: 'api', source: 'svc/api.go' },
    ];
    const unit = {
      name: 'svc',
      technology: 'Go',
      description: 'Go',
      container_type: 'service',
    };
    const map = buildMap(
      'checkout',
      items,
      new Map([['svc', unit]]),
      [],
      new Map(),
      3,
      0,
    );
    expect(map.relationships.components).toHaveLength(0);
    expect(new Set(map.components.map((n) => n.name)).size).toBe(4);
  });
  it('answers directional questions from selected edges', () => {
    const selection = {
      node: { name: 'checkout', incoming: ['store'], outgoing: ['mail'] },
    };
    expect(graphAnswer('What calls this?', selection)).toContain('store');
    expect(graphAnswer('What does it depend on?', selection)).toContain('mail');
    expect(
      graphAnswer('Which services depend on checkout?', selection),
    ).toContain('store');
    expect(graphAnswer('What does checkout depend on?', selection)).toContain(
      'mail',
    );
    expect(
      graphAnswer('Who uses this?', { node: { name: 'cache' } }),
    ).toContain('no incoming');
  });
  it('never initiates model downloads', async () => {
    const create = vi.fn();
    vi.stubGlobal('LanguageModel', {
      availability: async () => 'downloadable',
      create,
    });
    expect((await answerInTab({ message: 'Summarize this map' })).source).toBe(
      'graph',
    );
    expect(create).not.toHaveBeenCalled();
  });
  it('uses a ready on-device model and releases the session', async () => {
    const destroy = vi.fn();
    vi.stubGlobal('LanguageModel', {
      availability: async () => 'available',
      create: async () => ({ prompt: async () => 'Summary', destroy }),
    });
    expect(await answerInTab({ message: 'Summarize this map' })).toEqual({
      source: 'device',
      text: 'Summary',
    });
    expect(destroy).toHaveBeenCalledOnce();
  });
});
