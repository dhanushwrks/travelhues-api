import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Enough of the database's REST side to read tables page by page. Tables that are not in `rows` are empty. */
export async function fakeDatabase(rows: Record<string, Record<string, unknown>[]>) {
  const state = { broken: '', asked: [] as string[] };
  const server = createServer((request, response) => {
    const url = new URL(request.url!, 'http://x');
    const table = url.pathname.replace('/rest/v1/', '');
    state.asked.push(table);
    if (table === state.broken) {
      response.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ code: 'PGRST205', message: `Could not find the table 'public.${table}' in the schema cache` }));
      return;
    }
    const all = [...(rows[table] ?? [])];
    const order = url.searchParams.get('order');
    // Without an order a database may answer with any rows: here each page starts at the first one.
    if (order) all.sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const from = order ? Number(url.searchParams.get('offset') ?? 0) : 0;
    const part = all.slice(from, from + Number(url.searchParams.get('limit') ?? 1000));
    response
      .writeHead(part.length < all.length ? 206 : 200, { 'content-type': 'application/json', 'content-range': `${part.length ? `${from}-${from + part.length - 1}` : '*'}/${all.length}` })
      .end(JSON.stringify(part));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { state, rows, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise((done) => server.close(done)) };
}
