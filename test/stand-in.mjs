// A stand-in for Memoria, for tests and for `npm run demo:offline`. It keeps memories in this
// process only and signs nothing. It is not Memoria.
import http from 'node:http';
import { randomBytes } from 'node:crypto';

export function startStandIn({ key = 'mem_test', stream = true } = {}) {
  const memories = [], calls = [];
  const tools = {
    list_projects: () => [{ projects: ['default', ...new Set(memories.map((m) => m.project))] }],
    find_memory: (a) => memories.filter((m) => m.project === a.project && m.topic.includes(a.topic)),
    save_memory: (a) => {
      const memory = { verification: 'verified', memory_id: `mem-${randomBytes(16).toString('hex')}`, stale: false, outcomes: [], ...a };
      memories.push(memory);
      return [memory];
    },
    update_memory: (a) => {
      const memory = memories.find((m) => m.memory_id === a.memory_id);
      Object.assign(memory, { note: a.new_note, reason: a.reason, valid_until: a.valid_until, stale: false });
      return [memory];
    },
    record_outcome: (a) => { memories.find((m) => m.memory_id === a.memory_id).outcomes.push(a); return [a]; },
  };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    if (req.headers.authorization !== `Bearer ${key}`) { res.writeHead(401); return res.end('Unauthorized'); }
    const { id, method, params } = JSON.parse(body);
    if (!id) { res.writeHead(202); return res.end(); }
    let result = {};
    if (method === 'tools/call') {
      calls.push(params.name);
      result = { content: tools[params.name](params.arguments).map((r) => ({ type: 'text', text: JSON.stringify(r) })), isError: false };
    }
    const answer = JSON.stringify({ jsonrpc: '2.0', id, result });
    res.writeHead(200, { 'content-type': stream ? 'text/event-stream' : 'application/json', 'mcp-session-id': 'test' });
    res.end(stream ? `event: message\r\ndata: ${answer}\r\n\r\n` : answer);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${server.address().port}/mcp`, key, memories, calls,
    close: () => new Promise((done) => { server.close(done); server.closeAllConnections(); }),
  })));
}
