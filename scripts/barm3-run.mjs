#!/usr/bin/env node
// BARM3 araç çağrılarını MCP bağlantısı olmadan çalıştırır: sunucuyu başlatır, adımları sırayla çağırır, kapatır.
// MCP istemcisi BARM3'e bağlanamayan ajanlar (ör. uzak ortamlar) ve tekrar üretilebilir betikler için.
//
//   node scripts/barm3-run.mjs adimlar.json [--out klasör] [--keep-going]
//   echo '[["get_model_info", {}]]' | node scripts/barm3-run.mjs -
//
// adimlar.json: [["araç_adı", {parametreler}], ...]. Model her değişiklikte workspace/projects'e kaydedildiği için
// sonraki çalıştırma open_project ile kaldığı yerden devam eder (undo geçmişi süreçler arasında taşınmaz).
// render_view / view_texture görüntüleri --out klasörüne (varsayılan workspace/renders) PNG olarak yazılır.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const input = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--out');
if (!input) {
  console.error('Kullanım: node scripts/barm3-run.mjs adimlar.json [--out klasör] [--keep-going]');
  process.exit(2);
}
if (!existsSync(path.join(root, 'node_modules', '@modelcontextprotocol', 'sdk'))) {
  console.error('Bağımlılıklar kurulu değil: önce proje kökünde `npm install` çalıştır.');
  process.exit(2);
}

const steps = JSON.parse(readFileSync(input === '-' ? 0 : input, 'utf8'));
const workspace = process.env.BARM3_WORKSPACE ?? path.join(root, 'workspace');
const outDir = path.resolve(option('--out') ?? path.join(workspace, 'renders'));

const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(root, 'scripts', 'barm3-mcp.mjs')],
  env: { ...process.env, BARM3_WORKSPACE: workspace },
  stderr: 'inherit',
});
const client = new Client({ name: 'barm3-run', version: '0.1.0' });
await client.connect(transport);

let failed = 0;
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '');
for (const [i, [tool, params]] of steps.entries()) {
  const res = await client.callTool({ name: tool, arguments: params ?? {} }, undefined, { timeout: 180_000 });
  console.log(`## ${i + 1}. ${tool}${res.isError ? ' (HATA)' : ''}`);
  for (const [j, part] of res.content.entries()) {
    if (part.type === 'text') console.log(part.text);
    else if (part.type === 'image') {
      mkdirSync(outDir, { recursive: true });
      const file = path.join(outDir, `${stamp}-${String(i + 1).padStart(3, '0')}-${tool}${j ? `-${j}` : ''}.png`);
      writeFileSync(file, Buffer.from(part.data, 'base64'));
      console.log(`[görüntü] ${file}`);
    }
  }
  if (res.isError) {
    failed++;
    if (!flag('--keep-going')) break;
  }
}
await client.close();
process.exit(failed ? 1 : 0);
