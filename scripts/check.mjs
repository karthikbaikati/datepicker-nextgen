#!/usr/bin/env node
/**
 * Typecheck a specific set of files without pulling in the rest of the project.
 * Used during development so an in-progress module can be validated in isolation.
 *
 *   node scripts/check.mjs src/core/constraints.ts src/core/presets.ts
 *
 * With no arguments it typechecks the whole project.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';

const files = process.argv.slice(2);
const root = resolve(import.meta.dirname, '..');
// The compiler that the lockfile pins, run directly. `npx tsc` would offer to
// download an unrelated package named `tsc` when TypeScript is not installed.
const tsc = resolve(root, 'node_modules/typescript/bin/tsc');

if (!existsSync(tsc)) {
  console.error('TypeScript is not installed. Run `npm ci` first.');
  process.exit(1);
}

if (files.length === 0) {
  run(['--noEmit', '-p', 'tsconfig.json']);
  process.exit(0);
}

const base = JSON.parse(readFileSync(resolve(root, 'tsconfig.json'), 'utf8'));
const tmp = resolve(root, `tsconfig.check.${process.pid}.json`);
writeFileSync(
  tmp,
  JSON.stringify({ compilerOptions: base.compilerOptions, files: files.map((f) => resolve(root, f)) }, null, 2),
);

try {
  run(['--noEmit', '-p', tmp]);
} finally {
  try {
    unlinkSync(tmp);
  } catch {
    /* already gone */
  }
}

function run(args) {
  try {
    execFileSync(process.execPath, [tsc, ...args], { cwd: root, stdio: 'inherit' });
    console.log('\n✔ typecheck clean');
  } catch {
    console.error('\n✖ typecheck failed');
    process.exitCode = 1;
  }
}
