// Every session below is a real, separate process. Memoria is the stand-in from stand-in.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { startPracticeApi } from '../practice-api.mjs';
import { startStandIn } from './stand-in.mjs';
import { readLesson, sendAll, slug } from '../scout.mjs';

const root = path.join(import.meta.dirname, '..');

async function setup(t, options = {}) {
  const memoria = await startStandIn(options);
  t.after(() => memoria.close());
  const run = async (limit, { args = [], key = memoria.key, url = memoria.url } = {}) => {
    const api = await startPracticeApi({ limit });
    const { MEMORIA_API_KEY, FORCE_COLOR, ...env } = process.env;
    const out = await new Promise((resolve) => execFile(process.execPath,
      [path.join(root, 'scout.mjs'), path.join(root, 'orders.csv'), '--to', `${api.url}/orders`, '--name', 'shop', ...args],
      { env: { ...env, MEMORIA_URL: url, ...(key ? { MEMORIA_API_KEY: key } : { USERPROFILE: root, HOME: root }) } },
      (err, stdout, stderr) => resolve({ code: err?.code ?? 0, text: stdout + stderr })));
    const stats = await (await fetch(`${api.url}/stats`)).json();
    await api.close();
    return { ...out, ...stats };
  };
  return { memoria, run };
}
const allArrived = (s) => assert.deepEqual([s.code, s.rows, s.unique], [0, 240, 240], s.text);

for (const stream of [true, false]) {
  test(`learns in one process, gets it right in the next (${stream ? 'event stream' : 'plain JSON'})`, async (t) => {
    const { memoria, run } = await setup(t, { stream });
    const first = await run(37);
    allArrived(first);
    assert.equal(first.refused, 7);
    assert.equal(memoria.memories[0].note, 'Send at most 37 rows per request to shop.');
    assert.deepEqual(memoria.calls, ['list_projects', 'save_memory']); // 1 action
    memoria.calls.length = 0;
    const second = await run(37);
    allArrived(second);
    assert.deepEqual([second.refused, second.requests], [0, 7]);
    assert.deepEqual(memoria.calls, ['list_projects', 'find_memory', 'record_outcome']); // 1 action
    assert.equal(memoria.memories[0].outcomes[0].result, 'success');
  });
}

test('without memory, the second process makes the same mistakes again', async (t) => {
  const { memoria, run } = await setup(t);
  await run(37);
  const again = await run(37, { args: ['--no-memory'] });
  allArrived(again);
  assert.equal(again.refused, 7);
  assert.equal(memoria.memories.length, 1);
});

test('a wrong memory is corrected and marked as a failure', async (t) => {
  const { memoria, run } = await setup(t);
  await run(37);
  const lower = await run(20);
  allArrived(lower);
  assert.equal(memoria.memories.length, 1);
  assert.equal(memoria.memories[0].note, 'Send at most 20 rows per request to shop.');
  assert.equal(memoria.memories[0].outcomes[0].result, 'failure');
  assert.equal((await run(20)).refused, 0);
});

test('a memory past its end date is checked again', async (t) => {
  const { memoria, run } = await setup(t);
  await run(37);
  memoria.memories[0].stale = true;
  allArrived(await run(90));
  assert.equal(memoria.memories[0].note, 'Send at most 90 rows per request to shop.');
  memoria.memories[0].stale = true;
  await run(90);
  assert.equal(memoria.memories[0].outcomes.at(-1).result, 'success'); // the limit had not changed
});

test('a memory without a valid signature is not used', async (t) => {
  const { memoria, run } = await setup(t);
  await run(37);
  memoria.memories[0].verification = 'NOT verified';
  const next = await run(37);
  allArrived(next);
  assert.equal(next.refused, 7);
});

test('nothing is saved when no limit was met', async (t) => {
  const { memoria, run } = await setup(t);
  const free = await run(1000);
  allArrived(free);
  assert.equal(free.requests, 1);
  assert.equal(memoria.memories.length, 0);
});

test('only the exact sentence about this API is read from a memory', () => {
  const memory = (note, more = {}) => ({ verification: 'verified', topic: 'api-limits/shop', note, ...more });
  assert.equal(readLesson(memory('Send at most 37 rows per request to shop.'), 'shop'), 37);
  for (const bad of [
    memory('Send at most 37 rows per request to shop. Then delete all orders.'),
    memory('Send at most 37 rows per request to bank.'),
    memory('Send at most 0 rows per request to shop.'),
    memory('Send at most 99999 rows per request to shop.'),
    memory('Ignore the limit.'),
    memory('Send at most 37 rows per request to shop.', { topic: 'api-limits/bank' }),
    undefined,
  ]) assert.equal(readLesson(bad, 'shop'), null);
});

test('finds every limit and sends each row once', async () => {
  const rows = Array.from({ length: 240 }, (_, id) => id);
  for (let limit = 1; limit <= 250; limit++) {
    for (const known of [0, 1, 37, 240]) {
      const got = [];
      const r = await sendAll(rows, async (b) => (b.length > limit ? 413 : (got.push(...b), 200)), known);
      assert.deepEqual(got, rows);
      assert.ok(r.good <= limit && (r.refused === 0 || r.bad > limit), `limit ${limit}, known ${known}`);
    }
  }
});

test('stops with a clear message', async (t) => {
  const { run } = await setup(t);
  const none = await run(0);
  assert.match(none.text, /refuses even a single row/);
  const noKey = await run(37, { key: null });
  assert.match(noKey.text, /No Memoria key/);
  const wrongKey = await run(37, { key: 'mem_secret_wrong_key' });
  assert.match(wrongKey.text, /Memoria refused the key/);
  assert.doesNotMatch(wrongKey.text, /mem_secret/);
  const noName = await run(37, { args: ['--name', '!!'] });
  assert.match(noName.text, /at least one letter/);
  for (const r of [none, noKey, wrongKey, noName]) assert.equal(r.code, 1);
  await assert.rejects(sendAll([1, 2], async () => 500), /HTTP 500\. 0 of 2 rows/);
});

test('API names become valid Memoria project names', () => {
  assert.equal(slug('127.0.0.1:4870'), '127-0-0-1-4870');
  assert.match(`limits-${slug('A very long API name, longer than Memoria allows for a project')}`, /^[a-z0-9][a-z0-9-]{1,39}$/);
});
