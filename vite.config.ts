import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// version.json beside the page, so a later build can offer "a new version is ready"
const VERSION = /VERSION = '([^']+)'/.exec(readFileSync('src/config.ts', 'utf8'))![1];
const versionFile = {
  name: 'version-json',
  generateBundle(this: any) {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: VERSION }) });
  },
};

export default defineConfig({
  base: './',
  plugins: [versionFile],
  // three.js is split into its own chunk so game code updates don't re-download it
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    // Rapier ships its WebAssembly inlined (≈1.6 MB gzipped); it gets its own long-cached chunk
    chunkSizeWarningLimit: 4500,
    rollupOptions: { output: { manualChunks: (id: string) => (id.includes('node_modules/three') ? 'three' : id.includes('@dimforge') ? 'rapier' : undefined) } },
  },
  test: { environment: 'node', include: ['tests/**/*.test.ts'], testTimeout: 60000 },
} as any);
