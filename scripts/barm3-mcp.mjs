#!/usr/bin/env node
// BARM3 MCP başlatıcısı: gerekirse bağımlılıkları kurar ve kodu derler, sonra sunucuyu aynı süreçte başlatır.
// stdout MCP protokolüne ayrıldığı için kurulum/derleme çıktısı stderr'e yönlendirilir.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const log = (msg) => process.stderr.write(`[barm3] ${msg}\n`);

function run(args) {
  const res = spawnSync('npm', args, { cwd: root, stdio: ['ignore', 2, 2], shell: process.platform === 'win32' });
  if (res.status !== 0) {
    log(`npm ${args.join(' ')} başarısız (çıkış kodu ${res.status}).`);
    process.exit(1);
  }
}

/** Klasördeki en yeni dosyanın zamanı (node_modules ve dist hariç). */
function newest(dir) {
  let t = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const p = path.join(dir, entry.name);
    t = Math.max(t, entry.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return t;
}

const outputs = ['packages/shared/dist/index.js', 'packages/server/dist/index.js', 'packages/web/dist/index.html'].map((f) =>
  path.join(root, f),
);
const sources = ['packages/shared', 'packages/server/src', 'packages/web/src', 'packages/web/index.html', 'package.json'].map((f) =>
  path.join(root, f),
);

if (!existsSync(path.join(root, 'node_modules', '@modelcontextprotocol', 'sdk'))) {
  log('Bağımlılıklar kuruluyor (npm install)...');
  run(['install', '--no-audit', '--no-fund']);
}

const built = outputs.every((f) => existsSync(f)) ? Math.min(...outputs.map((f) => statSync(f).mtimeMs)) : 0;
const changed = Math.max(...sources.map((s) => (statSync(s).isDirectory() ? newest(s) : statSync(s).mtimeMs)));
if (changed > built) {
  log(built ? 'Kaynak kod değişmiş, yeniden derleniyor...' : 'İlk derleme yapılıyor...');
  run(['run', 'build']);
}

await import(pathToFileURL(path.join(root, 'packages/server/dist/index.js')).href);
