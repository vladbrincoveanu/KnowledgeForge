// Public, credential-free GitHub archive relay. Only the browser reads source files.
import { once } from 'node:events';

const limit = 150 * 1024 * 1024;

export default async function github(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const fail = (status, message) => res.status(status).json({ message });
  if (req.method !== 'GET') return fail(405, 'Use GET.');
  const repo =
    new URL(req.url, 'https://localhost').searchParams.get('repo') || '';
  if (
    !/^[\w-]{1,39}\/[\w.-]{1,100}$/.test(repo) ||
    /^\.+$/.test(repo.split('/')[1])
  ) {
    return fail(400, 'Enter a public GitHub repository.');
  }
  const controller = new AbortController();
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(105000),
  ]);
  res.once('close', () => controller.abort());
  try {
    const upstream = await fetch(
      'https://codeload.github.com/' + repo + '/zip/HEAD',
      {
        redirect: 'error',
        signal,
        headers: { 'User-Agent': 'KnowledgeForge-Workspace' },
      },
    );
    if (!upstream.ok || !upstream.body) {
      return fail(
        upstream.status === 404 ? 404 : 502,
        'Cannot read this public repository. Check the URL or choose Local Folder.',
      );
    }
    if (Number(upstream.headers.get('content-length')) > limit) {
      controller.abort();
      return fail(
        413,
        'Archive exceeds 150 MB. Choose a smaller local project folder.',
      );
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="repository.zip"',
    );
    // Keep the GET contract while streaming beyond the buffered response limit.
    let bytes = 0;
    for await (const chunk of upstream.body) {
      bytes += chunk.length;
      if (bytes > limit) {
        controller.abort();
        res.destroy();
        return;
      }
      if (!res.write(chunk)) await once(res, 'drain', { signal });
    }
    res.end();
  } catch {
    if (res.destroyed) return;
    if (res.headersSent) return res.destroy();
    return fail(502, 'GitHub did not respond. Retry or select a local folder.');
  }
}
