import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    target: 'es2022', // top-level await no main.js
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: (id) => (id.includes('node_modules/three') ? 'three' : id.includes('node_modules') ? 'vendor' : undefined),
      },
    },
  },
});
