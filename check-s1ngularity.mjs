#!/usr/bin/env node
// Checks for exposure to the August 2025 "s1ngularity" Nx compromise.
//
//   node check-s1ngularity.mjs [lockfile ...]
//
// 1. Lockfiles: package-lock.json / npm-shrinkwrap.json (parsed as JSON),
//    yarn.lock and pnpm-lock.yaml (matched as text). Defaults to any of those
//    found in the current directory.
// 2. This machine: the files the payload left behind.
//
// No dependencies, no network calls, read-only. Exit code 1 if anything is found.
// Affected versions: GHSA-cxm3-wv7p-598c (https://github.com/nrwl/nx/security/advisories/GHSA-cxm3-wv7p-598c).

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

const AFFECTED = {
  'nx': ['20.9.0', '20.10.0', '20.11.0', '20.12.0', '21.5.0', '21.6.0', '21.7.0', '21.8.0'],
  '@nx/devkit': ['20.9.0', '21.5.0'],
  '@nx/js': ['20.9.0', '21.5.0'],
  '@nx/workspace': ['20.9.0', '21.5.0'],
  '@nx/node': ['20.9.0', '21.5.0'],
  '@nx/eslint': ['21.5.0'],
  '@nx/key': ['3.2.0'],
  '@nx/enterprise-cloud': ['3.2.0'],
};

const DEFAULT_LOCKFILES = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml'];

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

function checkNpmLock(text) {
  const hits = [];
  const lock = JSON.parse(text);
  // lockfileVersion 2/3: "packages": { "node_modules/a/node_modules/nx": { "version": ... } }
  for (const [path, meta] of Object.entries(lock.packages ?? {})) {
    const i = path.lastIndexOf('node_modules/');
    if (i === -1) continue;
    const name = meta.name ?? path.slice(i + 'node_modules/'.length);
    if (AFFECTED[name]?.includes(meta.version)) hits.push(`${name}@${meta.version} (${path})`);
  }
  // lockfileVersion 1: nested "dependencies" tree
  const walk = (deps, trail) => {
    for (const [name, meta] of Object.entries(deps ?? {})) {
      if (AFFECTED[name]?.includes(meta.version)) hits.push(`${name}@${meta.version} (${[...trail, name].join(' > ')})`);
      walk(meta.dependencies, [...trail, name]);
    }
  };
  if (!lock.packages) walk(lock.dependencies, []);
  return hits;
}

function checkYarnLock(text) {
  const hits = [];
  // Entry header lines start at column 0; the resolved version follows on an indented line.
  const blocks = text.split(/\n(?=\S)/);
  for (const block of blocks) {
    const header = block.split('\n')[0];
    const version = block.match(/^\s+version:?\s+"?([^"\s]+)"?/m)?.[1];
    if (!version) continue;
    for (const [name, versions] of Object.entries(AFFECTED)) {
      if (versions.includes(version) && new RegExp(`(^|[\\s",])"?${escape(name)}@`).test(header)) {
        hits.push(`${name}@${version}`);
      }
    }
  }
  return hits;
}

function checkPnpmLock(text) {
  const hits = [];
  for (const [name, versions] of Object.entries(AFFECTED)) {
    for (const v of versions) {
      // v6+: "nx@21.5.0:" or "/nx@21.5.0:" (optionally followed by "(peer@x)"); v5: "/nx/21.5.0:"
      const re = new RegExp(`^\\s+['"]?/?${escape(name)}(@|/)${escape(v)}(\\(|['"]?:)`, 'm');
      if (re.test(text)) hits.push(`${name}@${v}`);
    }
  }
  return hits;
}

function checkLockfile(file) {
  const text = readFileSync(file, 'utf8');
  const name = basename(file);
  if (name.endsWith('.json')) return checkNpmLock(text);
  if (name === 'yarn.lock') return checkYarnLock(text);
  if (name.startsWith('pnpm-lock')) return checkPnpmLock(text);
  throw new Error(`don't know how to read ${file}`);
}

function checkHost() {
  const hits = [];
  if (process.platform === 'win32') return hits; // the payload exited on Windows
  for (const f of ['/tmp/inventory.txt', '/tmp/inventory.txt.bak']) {
    if (existsSync(f)) hits.push(`${f} exists (list of files the payload asked an AI CLI to find)`);
  }
  for (const rc of ['.bashrc', '.zshrc']) {
    const f = join(homedir(), rc);
    if (existsSync(f) && /^\s*sudo shutdown -h 0\s*$/m.test(readFileSync(f, 'utf8'))) {
      hits.push(`${f} contains "sudo shutdown -h 0" (added by the payload; remove the line)`);
    }
  }
  return hits;
}

const args = process.argv.slice(2);
const lockfiles = args.length ? args : DEFAULT_LOCKFILES.filter((f) => existsSync(f));
let found = false;

if (!lockfiles.length) console.log('No lockfile given or found in this directory; checking this machine only.');
for (const file of lockfiles) {
  const hits = [...new Set(checkLockfile(file))];
  console.log(hits.length ? `AFFECTED  ${file}` : `clean     ${file}`);
  for (const h of hits) console.log(`  - ${h}`);
  found ||= hits.length > 0;
}

const host = checkHost();
console.log(host.length ? 'AFFECTED  this machine' : 'clean     this machine (no payload artifacts found)');
for (const h of host) console.log(`  - ${h}`);
found ||= host.length > 0;

if (found) {
  console.log('\nSee "If you were affected" in README.md: rotate every credential the payload could read.');
}
console.log('\nA clean result is not proof: the payload\'s files may have been deleted, and the second wave\n' +
  'used stolen GitHub tokens from other people\'s machines. Also check your GitHub account for\n' +
  'repositories named s1ngularity-repository*.');
process.exit(found ? 1 : 0);
