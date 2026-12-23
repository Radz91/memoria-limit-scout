#!/usr/bin/env node
// Runs the same command twice, in two separate processes, against the practice Orders API.
//
//   node demo.mjs                uses your Memoria account: 2 actions the first time
//   node demo.mjs --offline      uses a local stand-in, no key needed
//   node demo.mjs --name shop    another API name, to start again from an empty memory
//   node demo.mjs --slow         with pauses, for recording
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { startPracticeApi } from './practice-api.mjs';
import { findKey } from './memoria.mjs';

const { values: opt } = parseArgs({ options: {
  offline: { type: 'boolean' }, slow: { type: 'boolean' }, name: { type: 'string', default: 'practice-orders-api' } } });
const here = import.meta.dirname;
const color = process.env.FORCE_COLOR || (process.stdout.isTTY && !process.env.NO_COLOR);
const head = (text) => console.log(`\n${color ? `\x1b[36m${text}\x1b[0m` : text}`);
const pause = (seconds) => (opt.slow ? new Promise((r) => setTimeout(r, seconds * 1000)) : null);

const env = { ...process.env };
if (color) { env.FORCE_COLOR = '1'; delete env.NO_COLOR; }
let standIn;
if (opt.offline) {
  standIn = await (await import('./test/stand-in.mjs')).startStandIn();
  Object.assign(env, { MEMORIA_URL: standIn.url, MEMORIA_API_KEY: standIn.key });
  head('OFFLINE: a local stand-in plays the part of Memoria. Nothing is saved or signed.');
} else if (!findKey()) {
  console.error('No Memoria key found. Put yours in MEMORIA_API_KEY, or try it without a key: npm run demo:offline');
  process.exit(1);
}

// One session: a new process in its own new, empty folder.
async function session() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'limit-scout-'));
  await fetch(`${api.url}/reset`, { method: 'POST' });
  const child = spawn(process.execPath, [path.join(here, 'scout.mjs'), path.join(here, 'orders.csv'),
    '--to', `${api.url}/orders`, '--name', opt.name], { cwd: folder, env, stdio: ['ignore', 'pipe', 'inherit'] });
  const ended = once(child, 'exit');
  let output = '';
  for await (const chunk of child.stdout.setEncoding('utf8')) { process.stdout.write(chunk); output += chunk; }
  const [code] = await ended;
  const files = fs.readdirSync(folder).length;
  fs.rmdirSync(folder);
  if (code !== 0) throw new Error('The session failed.');
  console.log(`\nProcess ${child.pid} has ended. Files it left behind: ${files}`);
  return { ...(await (await fetch(`${api.url}/stats`)).json()), id: /mem-[0-9a-f]+/.exec(output)?.[0] };
}

const api = await startPracticeApi({ delay: opt.slow ? 500 : 0 });
try {
  await pause(2);
  head('SESSION 1');
  const first = await session();
  await pause(7);
  head('SESSION 2: the same command, in a new process');
  await pause(2);
  const second = await session();
  await pause(7);
  head('WHAT THE API COUNTED');
  console.log('             requests   refused   orders received');
  for (const [name, s] of [['Session 1', first], ['Session 2', second]]) {
    console.log(`${name}  ${String(s.requests).padStart(11)}${String(s.refused).padStart(10)}   ${s.rows} (${s.rows - s.unique} duplicates)`);
  }
  if (!opt.offline && second.id) console.log(`\nCheck the receipt:  node receipt.mjs ${second.id}`);
  await pause(8);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await api.close();
  await standIn?.close();
}
