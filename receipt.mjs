#!/usr/bin/env node
// Fetches a memory's receipt (free) and has Memoria's own tool check it.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { Memoria } from './memoria.mjs';

const id = process.argv[2] ?? '';
if (!/^mem-[0-9a-f]+$/.test(id)) {
  console.log('Usage: node receipt.mjs <memory id>');
  process.exit(1);
}
try {
  const [receipt] = await new Memoria().call('get_receipt', { memory_id: id });
  fs.writeFileSync('receipt.json', JSON.stringify(receipt, null, 2) + '\n');
  console.log(`Saved receipt.json (${receipt.status})\n\n> npx -y memoria-agent receipt verify receipt.json`);
  process.exitCode = spawnSync('npx -y memoria-agent receipt verify receipt.json', { shell: true, stdio: 'inherit' }).status ?? 1;
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
