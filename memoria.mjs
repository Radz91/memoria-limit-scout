// A small Memoria client: MCP over HTTP, no packages needed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const URL_DEFAULT = 'https://www.memoriaagent.site/mcp';

// The key comes from MEMORIA_API_KEY, or from the file that `memoria-agent init` writes.
export function findKey() {
  if (process.env.MEMORIA_API_KEY) return process.env.MEMORIA_API_KEY.trim();
  try {
    const file = path.join(os.homedir(), '.memoria', 'config.json');
    return JSON.parse(fs.readFileSync(file, 'utf8')).apiKey?.trim() || null;
  } catch {
    return null;
  }
}

export class Memoria {
  #key; #url; #session; #id = 0;

  constructor(key = findKey(), url = process.env.MEMORIA_URL || URL_DEFAULT) {
    if (!key) throw new Error('No Memoria key found. Put yours in MEMORIA_API_KEY.');
    this.#key = key;
    this.#url = url;
  }

  async #post(message) {
    const res = await fetch(this.#url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.#key}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(this.#session ? { 'mcp-session-id': this.#session } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', ...message }),
      signal: AbortSignal.timeout(60_000),
    });
    this.#session = res.headers.get('mcp-session-id') ?? this.#session;
    const text = await res.text();
    if (!res.ok) {
      throw new Error(res.status === 401 ? 'Memoria refused the key.' : `Memoria answered HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    // The answer is plain JSON, or the same JSON inside an event stream.
    const events = text.split(/\r?\n\r?\n/).map((event) =>
      event.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('\n'));
    const answers = (events.some(Boolean) ? events : [text]).filter((t) => t.trim()).map((t) => JSON.parse(t));
    return answers.find((a) => a.id === message.id) ?? null;
  }

  async call(tool, args = {}) {
    if (!this.#id) {
      await this.#post({ id: ++this.#id, method: 'initialize', params: {
        protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'limit-scout', version: '1.0.0' } } });
      await this.#post({ method: 'notifications/initialized' });
    }
    const id = ++this.#id;
    const answer = await this.#post({ id, method: 'tools/call', params: { name: tool, arguments: args } });
    const parts = (answer?.result?.content ?? []).map((c) => c.text);
    if (!answer || answer.error || answer.result?.isError) {
      throw new Error(`${tool} failed: ${answer?.error?.message ?? parts.join(' ') ?? 'no answer'}`);
    }
    return parts.map((t) => JSON.parse(t)).flat(); // one part per result
  }
}
