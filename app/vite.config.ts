import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development, /api goes to `wrangler pages dev` (port 8791), which runs the functions with the model key.
export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@relate/relate-wasm'] },
  build: {
    outDir: 'build',
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('cytoscape') || id.includes('d3-')) return 'graph-vendor';
          if (id.includes('react') || id.includes('zustand')) return 'ui-vendor';
          return 'vendor';
        },
      },
    },
  },
  server: {
    proxy: { '/api': { target: process.env.XER_API ?? 'http://localhost:8791', changeOrigin: true } },
  },
});
