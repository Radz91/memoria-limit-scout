#!/usr/bin/env node
// Limit Scout: sends rows from a CSV file to an API in batches.
//
// It asks Memoria first. If it already knows the API's batch limit, it uses it from the first
// request. If not, it finds the limit by trying, and saves it for the next session.
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { Memoria } from './memoria.mjs';

const MAX_BATCH = 10_000;
const DAYS_VALID = 90;
const useColor = process.env.FORCE_COLOR || (process.stdout.isTTY && !process.env.NO_COLOR);
const color = (code) => (text) => (useColor ? `\x1b[${code}m${text}\x1b[0m` : text);
const green = color(32), red = color(31), bold = color(1), dim = color(90);
const line = (label, text) => console.log(`${bold(label.padEnd(8))} ${text}`);
const day = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

export const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
export const lesson = (api, size) => `Send at most ${size} rows per request to ${api}.`;

// Memory is data, not instructions: only a number in exactly this sentence, about exactly this
// API, with a valid signature, is used. Everything else in the memory is ignored.
export function readLesson(memory, api) {
  if (memory?.verification !== 'verified' || memory.topic !== `api-limits/${api}`) return null;
  const size = Number(/^Send at most (\d{1,5}) rows per request to /.exec(memory.note)?.[1]);
  return memory.note === lesson(api, size) && size >= 1 && size <= MAX_BATCH ? size : null;
}

export function readCsv(text) {
  const [head, ...lines] = text.trim().split(/\r?\n/).map((l) => l.split(','));
  return lines.map((cells) => Object.fromEntries(head.map((h, i) => [h, cells[i]])));
}

// Sends every row exactly once. `known` is the remembered limit, or 0.
export async function sendAll(rows, post, known = 0, show = () => {}) {
  let sent = 0, good = 0, bad = Infinity, requests = 0, refused = 0;
  while (sent < rows.length) {
    const left = rows.length - sent;
    let size;
    if (known && bad === Infinity) size = known;                     // remembered
    else if (bad === Infinity) size = MAX_BATCH;                     // nothing known: try everything
    else if (bad - good <= 1) size = good;                           // found it
    else size = Math.floor((good + bad) / 2);                        // look between the two
    if (size < 1) throw new Error('The API refuses even a single row.');
    size = Math.min(size, left);
    const status = await post(rows.slice(sent, sent + size));
    requests++;
    if (status === 413) { refused++; bad = Math.min(bad, size); }
    else if (status >= 200 && status < 300) { sent += size; good = Math.max(good, size); }
    else throw new Error(`The API answered HTTP ${status}. ${sent} of ${rows.length} rows were sent.`);
    show(size, status);
  }
  return { sent, good, bad, requests, refused };
}

async function main() {
  const { values: opt, positionals } = parseArgs({ allowPositionals: true, options: {
    to: { type: 'string' }, name: { type: 'string' }, 'no-memory': { type: 'boolean' } } });
  if (!positionals[0] || !opt.to) {
    console.log('Usage: node scout.mjs <rows.csv> --to <url> [--name <api name>] [--no-memory]');
    process.exitCode = 1;
    return;
  }
  const target = new URL(opt.to);
  const api = slug(opt.name ?? target.host);
  if (!api) throw new Error('Give --name at least one letter or number.');
  const project = `limits-${api}`;
  const rows = readCsv(fs.readFileSync(positionals[0], 'utf8'));
  line('Task', `send ${rows.length} rows to ${api}   ${dim(`(process ${process.pid})`)}`);

  // 1. Remember. list_projects is free, so an API that is new to the agent costs nothing to look up.
  let memory = null, known = 0;
  const memoria = opt['no-memory'] ? null : new Memoria();
  if (!memoria) line('Memory', 'switched off');
  else if (!(await memoria.call('list_projects'))[0].projects.includes(project)) line('Memory', 'nothing about this API yet');
  else {
    const found = await memoria.call('find_memory', {
      query: `How many rows per request does ${api} accept?`, topic: `api-limits/${api}`, project, limit: 5 });
    memory = found.find((m) => readLesson(m, api)) ?? null;
    known = memory && !memory.stale ? readLesson(memory, api) : 0;
    if (memory) {
      line('Memory', `${memory.memory_id}  ${green(memory.verification)}${memory.stale ? red('  out of date, checking again') : ''}`);
      line('', `"${memory.note}"`);
      line('', dim(`Why: ${memory.reason}`));
    } else line('Memory', 'nothing usable about this API');
  }

  // 2. Act.
  if (known) line('Act', `start with ${bold(String(known))} rows per request`);
  else line('Act', 'find the limit by trying');
  const result = await sendAll(rows, async (batch) => {
    const res = await fetch(target, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(batch) });
    await res.arrayBuffer();
    return res.status;
  }, known, (size, status) => console.log(`         ${String(size).padStart(4)} rows  ${status === 413 ? red('refused (413)') : green('accepted')}`));

  // 3. Learn. Only save what was measured: a size that worked and a larger one that was refused.
  if (memoria && result.refused && result.good) {
    const reason = `Measured on ${day()}: ${result.good} rows accepted, ${result.bad} rows refused with HTTP 413.`;
    if (memory) {
      const held = readLesson(memory, api) === result.good; // only its end date had passed
      await memoria.call('record_outcome', { memory_id: memory.memory_id, result: held ? 'success' : 'failure', note: reason });
      await memoria.call('update_memory', { memory_id: memory.memory_id, new_note: lesson(api, result.good), reason, valid_until: day(DAYS_VALID) });
      line('Updated', `${memory.memory_id}: "${lesson(api, result.good)}"`);
    } else {
      const [saved] = await memoria.call('save_memory', {
        note: lesson(api, result.good), reason, topic: `api-limits/${api}`, project, confidence: 'high',
        source: `Limit Scout, tested against ${target.origin}${target.pathname}`, valid_until: day(DAYS_VALID) });
      line('Learned', `"${saved.note}"`);
      line('Saved', `${saved.memory_id}  ${saved.verification === 'verified' ? green('verified') : red(saved.verification)}`);
    }
  } else if (memoria && known) {
    await memoria.call('record_outcome', { memory_id: memory.memory_id, result: 'success', note: `Sent ${result.sent} rows with no refused request.` });
    line('Outcome', 'told Memoria that this memory helped');
  }
  line('Done', `${result.sent} of ${rows.length} rows sent, ${result.requests} requests, ${result.refused ? red(`${result.refused} refused`) : green('0 refused')}`);
}

if (import.meta.main ?? process.argv[1]?.endsWith('scout.mjs')) {
  main().catch((err) => { console.error(`${red('Stopped')}  ${err.message}`); process.exitCode = 1; });
}
