import { createHash, timingSafeEqual } from 'node:crypto';

const headers = {
  'Cache-Control': 'private, no-store',
  'Content-Type': 'application/json',
  'X-Content-Type-Options': 'nosniff',
};
const limit = 512 * 1024;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

function status(code, extraHeaders) {
  return new Response(null, { status: code, headers: { ...headers, ...extraHeaders } });
}

function authorized(request, token) {
  const actual = Buffer.from(request.headers.get('Authorization') ?? '');
  const expected = Buffer.from('Bearer ' + token);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

async function readEnvelope(request) {
  if (Number(request.headers.get('Content-Length')) > limit) return status(413);
  try {
    const body = request.body;
    let bytes;
    if (typeof body === 'string') {
      if (Buffer.byteLength(body) > limit) return status(413);
      bytes = Buffer.from(body);
    } else if (ArrayBuffer.isView(body) || body instanceof ArrayBuffer) {
      if (body.byteLength > limit) return status(413);
      bytes = ArrayBuffer.isView(body)
        ? Buffer.from(body.buffer, body.byteOffset, body.byteLength)
        : Buffer.from(body);
    } else if (body?.[Symbol.asyncIterator]) {
      const chunks = [];
      let size = 0;
      for await (const part of body) {
        size += typeof part === 'string' ? Buffer.byteLength(part) : part.byteLength;
        if (size > limit) return status(413);
        chunks.push(typeof part === 'string' ? Buffer.from(part) : part);
      }
      bytes = Buffer.concat(chunks, size);
    } else if (typeof request.arrayBuffer === 'function') {
      const buffer = await request.arrayBuffer();
      if (buffer.byteLength > limit) return status(413);
      bytes = Buffer.from(buffer);
    } else {
      // Makers also documents request.json() for its Node handler adapter.
      const parsed = typeof request.json === 'function' ? await request.json() : body;
      if (!parsed || typeof parsed !== 'object') return status(400);
      const json = JSON.stringify(parsed);
      if (Buffer.byteLength(json) > limit) return status(413);
      bytes = Buffer.from(json);
    }
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (data?.format !== 'zhixing-sealed-v1' ||
        typeof data.nonce !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(data.nonce) ||
        typeof data.ciphertext !== 'string' || !/^[A-Za-z0-9_-]{22,}$/.test(data.ciphertext) ||
        data.ciphertext.length % 4 === 1) return status(400);
    return JSON.stringify({ format: data.format, nonce: data.nonce, ciphertext: data.ciphertext });
  } catch {
    return status(400);
  }
}

export async function route(request, openStore, keys, objectName = 'latest.json', publishRead = false) {
  if (!tokenPattern.test(keys.read ?? '') || !tokenPattern.test(keys.write ?? '') ||
      keys.read === keys.write) return status(503);
  const method = request.method;
  if (method !== 'GET' && method !== 'PUT') return status(405, { Allow: 'GET, PUT' });
  if (!authorized(request, method === 'GET' ? keys.read : keys.write) &&
      !(publishRead && method === 'GET' && authorized(request, keys.write))) return status(401);
  try {
    if (method === 'GET') {
      const value = await openStore().get(objectName, { type: 'text', consistency: 'strong' });
      if (value == null) return status(404);
      const revision = createHash('sha256').update(JSON.parse(value).ciphertext).digest('hex');
      const etag = '"' + revision + '"';
      if (new URL(request.url ?? '/', 'https://relay.invalid').searchParams.get('known') === revision)
        return status(204, {ETag:etag});
      if (request.headers.get('If-None-Match') === etag) return status(304, {ETag: etag});
      return new Response(value, {headers:{...headers, ETag:etag}});
    }
    const envelope = await readEnvelope(request);
    if (envelope instanceof Response) return envelope;
    await openStore().set(objectName, envelope);
    return status(204);
  } catch {
    return status(503);
  }
}

export function wikiObject(url) {
  const parts = new URL(url, 'https://relay.invalid').searchParams.getAll('part');
  if (parts.length !== 1) return null;
  if (parts[0] === 'head') return 'wiki-head.json';
  const match = /^([0-7])-([ab])-(0|[1-9][0-9]{0,2})$/.exec(parts[0]);
  return match && Number(match[3]) < 144 ? 'wiki-' + parts[0] + '.json' : null;
}
