import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadGitHubTree, selectSources } from './githubTree';
import { scanInTab } from './session';

const sha = 'abcdef1234'.repeat(4);
const file = (path: string, size = 640) => ({
  path,
  mode: '100644',
  type: 'blob',
  size,
});
const request = (tree: ReturnType<typeof file>[], truncated = false) =>
  new Response(JSON.stringify({ sha, tree, truncated }));
afterEach(() => vi.unstubAllGlobals());

describe('large GitHub projects', () => {
  it('switches from a rejected archive to the public tree without an upload', async () => {
    const postMessage = vi.fn(function (this: {
      onmessage: (e: unknown) => void;
    }) {
      this.onmessage({ data: { error: 'worker reached' } });
    });
    vi.stubGlobal(
      'Worker',
      class {
        postMessage = postMessage;
        terminate() {}
      },
    );
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('too large', { status: 413 })),
    );
    await expect(
      scanInTab(
        'https://github.com/acme/orders',
        undefined,
        new AbortController().signal,
        vi.fn(),
      ),
    ).rejects.toThrow('worker reached');
    expect(postMessage).toHaveBeenCalledWith({
      repo: 'acme/orders',
      archive: undefined,
    });
  });
  it('covers separate packages, skips generated files and caps requests', () => {
    const tree = [
      ...Array.from({ length: 1000 }, (_, i) => file('api/src/s' + i + '.ts')),
      file('api/src/index.ts'),
      file('api/package.json'),
      file('web/package.json'),
      file('web/src/main.tsx'),
      file('compose.yaml'),
      file('tests/helper.py'),
      file('vendor/lib.go'),
      file('api/.env'),
      file('../main.js'),
      file('data.json'),
      file('api/oversized.ts', 2 ** 22),
      { ...file('link.ts'), mode: '120000' },
    ];
    const result = selectSources(tree);
    expect(result.eligible).toBe(1003);
    expect(result.download).toHaveLength(129);
    expect(result.download.map((f) => f.path)).toEqual(
      expect.arrayContaining([
        'compose.yaml',
        'api/src/index.ts',
        'web/src/main.tsx',
      ]),
    );
    expect(result.manifests.sort()).toEqual([
      'api/package.json',
      'web/package.json',
    ]);
    expect(result.download.some((f) => f.path.includes('oversized'))).toBe(
      false,
    );
  });
  it('pins paths to one revision, omits credentials and counts incomplete reads', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(
        request(
          [file('package.json'), file('src/a #.ts', 5), file('src/b.ts', 3)],
          true,
        ),
      )
      .mockImplementation(async (url: string) =>
        url.endsWith('/src/a%20%23.ts')
          ? new Response('hello')
          : new Response('missing', { status: 404 }),
      );
    vi.stubGlobal('fetch', f);
    const input = await loadGitHubTree('acme/orders', vi.fn());
    expect(input.coverage).toMatchObject({
      revision: sha,
      tree_truncated: true,
      eligible_sources: 2,
      read_failures: 1,
    });
    expect(Object.keys(input.files)).toEqual(
      expect.arrayContaining(['package.json', 'src/a #.ts']),
    );
    expect(f).toHaveBeenCalledWith(
      'https://raw.githubusercontent.com/acme/orders/' +
        sha +
        '/src/a%20%23.ts',
      expect.objectContaining({ credentials: 'omit' }),
    );
  });
  it('reports throttling and unreadable content without returning an empty success', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response('', { status: 403 }))
        .mockResolvedValueOnce(request([file('main.ts')]))
        .mockResolvedValueOnce(new Response('', { status: 503 })),
    );
    await expect(loadGitHubTree('acme/orders', vi.fn())).rejects.toThrow(
      /rate limit/i,
    );
    await expect(loadGitHubTree('acme/orders', vi.fn())).rejects.toThrow(
      /read/i,
    );
  });
});
