// Build step for the Prisma Compute Service.
//
// The Komari backend is written in Go. Compute builds Services with a JS
// package manager, so a Go toolchain is usually not available there, and the
// embedded frontend artifacts (web/public/defaultTheme/) are generated from
// the separate komari-web repository (see web/public/readme.md).
//
// When a Go toolchain, a C compiler (go-sqlite3 uses cgo) and the frontend
// artifacts are all present, this script compiles the real backend into
// dist/komari; the start entry (server/index.mjs) then runs and proxies it.
// Otherwise the build output is just the JS entry, and the build succeeds
// without the backend.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const themeDir = path.join(root, 'web', 'public', 'defaultTheme');
const requiredArtifacts = ['komari-theme.json', 'dist.tar.zst'];

function hasCommand(command) {
  return spawnSync(command, ['--version'], { stdio: 'ignore' }).status === 0;
}

const goPresent = hasCommand('go');
const ccPresent = Boolean(process.env.CC) || hasCommand('cc') || hasCommand('gcc');
const artifactsPresent = requiredArtifacts.every((file) => existsSync(path.join(themeDir, file)));

if (goPresent && ccPresent && artifactsPresent) {
  mkdirSync(path.join(root, 'dist'), { recursive: true });
  execFileSync('go', ['build', '-o', 'dist/komari', '.'], { cwd: root, stdio: 'inherit' });
  console.log('build: compiled the Komari backend to dist/komari');
} else {
  const reasons = [];
  if (!goPresent) reasons.push('no Go toolchain on this machine');
  if (!ccPresent) reasons.push('no C compiler for go-sqlite3 (cgo)');
  if (!artifactsPresent) {
    reasons.push('web/public/defaultTheme/ is not generated (build komari-web and pack it, see web/public/readme.md)');
  }
  console.log(`build: Go backend not compiled — ${reasons.join('; ')}.`);
  console.log('build: the Service entry (server/index.mjs) is the build output.');
}
