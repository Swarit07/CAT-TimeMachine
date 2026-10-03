import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    // React Three Fiber registers the whole three.js namespace for its JSX catalogue, so three
    // cannot be tree-shaken below ~760 kB (≈190 kB gzip). It ships as its own long-lived chunk;
    // the limit sits just above it so any other oversized chunk still warns.
    chunkSizeWarningLimit: 800,
    rolldownOptions: {
      output: {
        codeSplitting: { groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]/ }] },
      },
    },
  },
});
