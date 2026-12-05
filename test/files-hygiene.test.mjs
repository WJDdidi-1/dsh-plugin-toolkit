/**
 * Two `files` mistakes that install fine or read wrong: `"."` on its own, which
 * npm 8 through 11 treat as an empty list, and a list that also ships `test/`
 * or `.github/`. The first is a `doctor` failure that has to say why `"."`
 * loses files; the second is a notice `verify` prints after its `ok` line and
 * does not fail, because the package still installs.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { run } from '../lib/cli.mjs';
import { checkFilesList } from '../lib/doctor.mjs';
import { init } from '../lib/init.mjs';
import { nonRuntimeFiles } from '../lib/verify.mjs';

function recorder() {
  const lines = [];
  return {
    lines,
    log: (line) => lines.push(String(line)),
    error: (line) => lines.push(String(line)),
  };
}

/** The scaffold with its `files` list replaced. */
function scaffold(files) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-files-hygiene-')), 'plugin');
  init({ dir, name: 'files-hygiene', title: 'Files hygiene' });
  const manifestPath = path.join(dir, 'package.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.files = files;
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return dir;
}

const MISSING = 'files does not ship client.js, which package.json points at, so the installed plugin would be missing its own code';
const WHY = '"." on its own matches nothing in npm 8 through 11, so list the files explicitly or use "**/*"';
const panel = { main: 'index.js', exports: { '.': './index.js', './client': './client.js' } };

test('a bare "." in files explains why the declared files are missing', () => {
  assert.equal(checkFilesList({ ...panel, files: ['.'] }), `${MISSING}; ${WHY}`);
});

test('a list without a bare "." keeps the exact missing-file line', () => {
  assert.equal(checkFilesList({ ...panel, files: ['index.js'] }), MISSING);
});

test('a bare "." next to a complete list is not a failure', () => {
  assert.equal(checkFilesList({ ...panel, files: ['.', 'index.js', 'client.js'] }), null);
});

test('only paths that never run are named, and in pack order', () => {
  const packed = [
    'README.md',
    'client.js',
    'coverage/lcov.info',
    // A docs folder is shipped on purpose by many packages, so it is not named.
    'docs/internal-notes.md',
    'index.js',
    'latest/x.js',
    'my.test_utils.js',
    'src/panel.js',
    'src/panel.spec.ts',
    'test/panel.test.mjs',
    'testimony.js',
    'tests/a.js',
    '__tests__/b.js',
    '.github/workflows/ci.yml',
  ];
  assert.deepEqual(nonRuntimeFiles(packed), [
    'coverage/lcov.info',
    'src/panel.spec.ts',
    'test/panel.test.mjs',
    'tests/a.js',
    '__tests__/b.js',
    '.github/workflows/ci.yml',
  ]);
});

test('verify passes a plugin that ships its tests, and says so after the ok line', async () => {
  const dir = scaffold(['index.js', 'client.js', 'cordis.patch.yml', 'README.md', 'test', '.github']);
  const io = recorder();
  const code = await run(['verify', dir, '--no-mount'], io);
  assert.equal(code, 0, io.lines.join('\n'));
  assert.ok(io.lines.some((line) => line.startsWith('ok  packed ')), io.lines.join('\n'));
  const notice = io.lines.find((line) => line.startsWith('  ! also packed:'));
  assert.ok(notice, io.lines.join('\n'));
  assert.match(notice, /test\/panel\.test\.mjs/);
  assert.match(notice, /\.github\/workflows\/ci\.yml/);
  assert.match(notice, /remove them from "files" in package\.json/);
  assert.doesNotMatch(notice, /client\.js|index\.js|README\.md|cordis\.patch\.yml/);
});

test('the scaffold prints no notice', async () => {
  const dir = scaffold(['index.js', 'client.js', 'cordis.patch.yml', 'README.md']);
  const io = recorder();
  assert.equal(await run(['verify', dir, '--no-mount'], io), 0, io.lines.join('\n'));
  assert.deepEqual(io.lines.filter((line) => line.includes('also packed')), []);
});

test('doctor names the reason for a bare "." through the shipped CLI', async () => {
  const dir = scaffold(['.']);
  const io = recorder();
  assert.equal(await run(['doctor', dir], io), 1, io.lines.join('\n'));
  const line = io.lines.find((item) => item.includes('files list:'));
  assert.match(line, /^  ✗ files list: files does not ship client\.js, cordis\.patch\.yml, which package\.json points at, so the installed plugin would be missing its own code; "\." on its own matches nothing in npm 8 through 11, so list the files explicitly or use "\*\*\/\*"$/);
});
