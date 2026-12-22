#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ProjectStore } from './store.js';
import { ViewerBridge } from './viewer/bridge.js';
import { createMcpServer } from './server.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');

async function main() {
  const workspace = process.env.BARM3_WORKSPACE ?? path.join(repoRoot, 'workspace');
  const webDir = process.env.BARM3_WEB_DIR ?? path.join(repoRoot, 'packages/web/dist');
  const store = new ProjectStore(workspace);
  const bridge = new ViewerBridge(store, webDir);
  const port = await bridge.start(Number(process.env.BARM3_PORT ?? 3577));
  console.error(`[barm3] izleyici: http://localhost:${port}/  (workspace: ${workspace})`);

  const server = createMcpServer({ store, bridge });

  let closing = false;
  const shutdown = async () => {
    // SIGTERM ve stdin kapanışı art arda gelebilir: kapanış bir kez çalışsın
    if (closing) return;
    closing = true;
    store.flushSave();
    await store.save().catch(() => {});
    await bridge.close().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.stdin.on('close', shutdown);

  await server.connect(new StdioServerTransport());
}

main().catch((e) => {
  console.error('[barm3] başlatılamadı:', e);
  process.exit(1);
});
