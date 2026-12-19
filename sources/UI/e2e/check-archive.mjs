import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Writable } from 'node:stream';
import github from '../api/github.mjs';

function response() {
  let bytes = 0;
  let writes = 0;
  const stream = new Writable({
    highWaterMark: 1024,
    write(chunk, _, done) {
      writes++;
      bytes += chunk.length;
      done();
    },
  });
  return Object.assign(stream, {
    setHeader() {},
    status(status) {
      return { json: ({ message }) => ({ status, message }) };
    },
    count: () => ({ bytes, writes }),
  });
}

test('invalid repository paths are rejected before contacting GitHub', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', () => {
    throw Error('unexpected network request');
  });
  for (const repo of [
    'bad/../path',
    'a/..',
    'owner/secret?token=bad',
    'https://other.invalid',
  ]) {
    const result = await github(
      { method: 'GET', url: '/api/github?repo=' + encodeURIComponent(repo) },
      response(),
    );
    assert.equal(result.status, 400);
  }
  assert.equal(request.mock.callCount(), 0);
});

test('the public relay streams larger ZIPs and respects backpressure', async (t) => {
  const chunk = new Uint8Array(1024 * 1024);
  const request = t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (let n = 0; n < 6; n++) controller.enqueue(chunk);
            controller.close();
          },
        }),
      ),
  );
  const out = response();
  await github({ method: 'GET', url: '/api/github?repo=acme%2Fshop' }, out);
  assert.deepEqual(out.count(), { bytes: 6 * chunk.byteLength, writes: 6 });
  const [url, opts] = request.mock.calls[0].arguments;
  assert.equal(url, 'https://codeload.github.com/acme/shop/zip/HEAD');
  assert.equal(opts.redirect, 'error');
  assert.deepEqual(Object.keys(opts.headers), ['User-Agent']);
});

test('oversized upstream responses fail before sending archive bytes', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response('oversized', {
        headers: { 'Content-Length': String(151 * 1024 ** 2) },
      }),
  );
  const out = response();
  const result = await github(
    { method: 'GET', url: '/api/github?repo=acme%2Fshop' },
    out,
  );
  assert.equal(result.status, 413);
  assert.equal(out.count().bytes, 0);
});

test('only an exact GitHub commit may override HEAD', async (t) => {
  const request = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response('ok'),
  );
  const get = (revision) =>
    github(
      {
        method: 'GET',
        url: '/api/github?repo=acme%2Fshop&revision=' + revision,
      },
      response(),
    );
  for (const value of [
    '',
    'HEAD',
    'main%2Fsrc',
    'a'.repeat(39),
    'z'.repeat(40),
  ]) {
    assert.equal((await get(value)).status, 400);
  }
  const pin = 'b'.repeat(40);
  await get(pin);
  assert.equal(request.mock.callCount(), 1);
  assert.equal(
    request.mock.calls[0].arguments[0],
    'https://codeload.github.com/acme/shop/zip/' + pin,
  );
});
