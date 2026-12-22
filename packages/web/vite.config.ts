import { defineConfig } from 'vite';

// Geliştirme: `npm run dev:web` (5173) → WebSocket MCP sunucusuna (varsayılan 3577) yönlendirilir.
export default defineConfig({
  server: {
    proxy: {
      '/ws': { target: `ws://localhost:${process.env.BARM3_PORT ?? 3577}`, ws: true },
    },
  },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1200 },
});
