// Public, credential-free GitHub archive relay. Only the browser reads source files.
const limit = 4 * 1024 * 1024;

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
  try {
    const upstream = await fetch(
      'https://codeload.github.com/' + repo + '/zip/HEAD',
      {
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
        headers: { 'User-Agent': 'KnowledgeForge-Workspace' },
      },
    );
    if (!upstream.ok || !upstream.body) {
      return fail(
        upstream.status === 404 ? 404 : 502,
        'Cannot read this public repository. Check the URL or choose Local Folder.',
      );
    }
    let bytes = 0;
    const chunks = [];
    for await (const chunk of upstream.body) {
      bytes += chunk.length;
      if (bytes > limit)
        return fail(
          413,
          'This repository exceeds 4 MB compressed. Use Local Folder to scan it in your browser.',
        );
      chunks.push(chunk);
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="repository.zip"',
    );
    return res.status(200).end(Buffer.concat(chunks));
  } catch {
    return fail(502, 'GitHub did not respond. Retry or select a local folder.');
  }
}
