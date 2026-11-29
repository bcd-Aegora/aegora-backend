#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = join(dirname(fileURLToPath(import.meta.url)), 'demo-smoke.mjs');
const child = spawn(process.execPath, [script], {
  stdio: 'inherit',
  env: { ...process.env, AEGORA_EXPECT_CHAIN_ANCHOR: '1' },
});
child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
