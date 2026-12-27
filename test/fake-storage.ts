import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Enough of Supabase Storage to keep a backup in memory. */
export async function fakeStorage(bucket: string) {
  const files = new Map<string, Buffer>();
  const calls: string[] = [];
  const state = { down: false };
  const server = createServer(async (request, response) => {
    const parts: Buffer[] = [];
    for await (const part of request) parts.push(part as Buffer);
    const body = Buffer.concat(parts);
    const answer = (status: number, value: unknown) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    const path = decodeURIComponent(new URL(request.url!, 'http://x').pathname);
    calls.push(`${request.method} ${path}`);
    if (state.down) return answer(500, { message: 'storage is down' });
    const root = `/storage/v1/object/${bucket}`;
    if (request.method === 'POST' && path === `/storage/v1/object/list/${bucket}`) {
      const { prefix, limit, offset } = JSON.parse(body.toString());
      const inside = [...files.keys()].filter((name) => name.startsWith(`${prefix}/`)).map((name) => name.slice(prefix.length + 1));
      const rows = [...new Set(inside.map((name) => name.split('/')[0]))].sort().map((name) => {
        const file = files.get(`${prefix}/${name}`);
        return file ? { name, id: name, metadata: { size: file.length } } : { name, id: null, metadata: null };
      });
      return answer(200, rows.slice(offset, offset + limit));
    }
    if (request.method === 'DELETE' && path === root) {
      for (const name of JSON.parse(body.toString()).prefixes) files.delete(name);
      return answer(200, []);
    }
    const name = path.slice(root.length + 1);
    if (request.method === 'POST' && path.startsWith(`${root}/`)) {
      const form = await new Response(body, { headers: { 'content-type': request.headers['content-type']! } }).formData();
      const file = [...form.values()].find((value) => typeof value !== 'string') as File;
      if (file.type !== 'application/octet-stream') return answer(400, { statusCode: '415', error: 'invalid_mime_type', message: `mime type ${file.type} is not supported` });
      files.set(name, Buffer.from(await file.arrayBuffer()));
      return answer(200, { Key: `${bucket}/${name}`, Id: name });
    }
    const file = files.get(name);
    if (request.method === 'GET' && file) return response.writeHead(200, { 'content-type': 'application/octet-stream' }).end(file);
    answer(400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    files,
    calls,
    state,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise((done) => server.close(done)),
  };
}
