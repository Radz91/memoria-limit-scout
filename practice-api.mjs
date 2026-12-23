// The practice Orders API. It takes a JSON list of orders and has a limit that it never explains:
// a request with too many rows is refused with HTTP 413. It keeps its own count of what happened,
// so the demo does not have to believe the agent.
import http from 'node:http';
import { pathToFileURL } from 'node:url';

export function startPracticeApi({ port = 0, limit = 37, delay = 0 } = {}) {
  let stats;
  const reset = () => { stats = { requests: 0, refused: 0, ids: [] }; };
  reset();
  const server = http.createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET' && req.url === '/stats') {
      return send(200, { requests: stats.requests, refused: stats.refused, rows: stats.ids.length, unique: new Set(stats.ids).size });
    }
    if (req.method === 'POST' && req.url === '/reset') { reset(); return send(200, {}); }
    if (req.method !== 'POST' || req.url !== '/orders') return send(404, { error: 'Not found' });
    let body = '';
    for await (const chunk of req) body += chunk;
    let rows;
    try { rows = JSON.parse(body); } catch { return send(400, { error: 'Not JSON' }); }
    if (!Array.isArray(rows)) return send(400, { error: 'Send a list of orders' });
    if (delay) await new Promise((r) => setTimeout(r, delay));
    stats.requests++;
    if (rows.length > limit) { stats.refused++; return send(413, { error: 'Payload too large' }); }
    stats.ids.push(...rows.map((r) => r.id));
    send(200, { accepted: rows.length });
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${server.address().port}`,
      close: () => new Promise((done) => { server.close(done); server.closeAllConnections(); }),
    }));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const limit = Number(process.argv[2] ?? 37);
  const api = await startPracticeApi({ port: 4870, limit });
  console.log(`Practice Orders API: POST ${api.url}/orders (hidden limit: ${limit} rows). Stop it with Ctrl+C.`);
}
