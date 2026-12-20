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

// map tiles: made by the world pipeline from src/data/map.ts and src/data/real/amalsad.json.
// Served on the fly by the dev server and written to dist/tiles/ by the build (one JSON file per
// 1 km tile, plus index.json).
const worldTiles = {
  name: 'world-tiles',
  async configureServer(server: any) {
    server.middlewares.use(async (req: any, res: any, next: any) => {
      const m = /\/tiles\/(index|(-?\d+)_(-?\d+))\.json/.exec(req.url ?? '');
      if (!m) return next();
      const mod = await server.ssrLoadModule('/src/world/tiles.ts');
      const body = m[1] === 'index' ? mod.makeIndex() : mod.makeTile(Number(m[2]), Number(m[3]));
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(body));
    });
  },
  async generateBundle(this: any) {
    const { makeIndex, makeTile } = await import('./src/world/tiles');
    const index = makeIndex();
    this.emitFile({ type: 'asset', fileName: 'tiles/index.json', source: JSON.stringify(index) });
    for (const [tx, tz] of index.tiles) {
      this.emitFile({ type: 'asset', fileName: `tiles/${tx}_${tz}.json`, source: JSON.stringify(makeTile(tx, tz)) });
    }
  },
};

export default defineConfig({
  base: './',
  plugins: [versionFile, worldTiles],
  // three.js is split into its own chunk so game code updates don't re-download it
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    // Rapier ships its WebAssembly inlined (≈1.6 MB gzipped); it gets its own long-cached chunk
    chunkSizeWarningLimit: 4500,
    rollupOptions: { output: { manualChunks: (id: string) => (id.includes('node_modules/three') ? 'three' : id.includes('@dimforge') ? 'rapier' : undefined) } },
  },
  // the world tests build the whole real map (a few seconds here, longer on CI runners)
  test: { environment: 'node', include: ['tests/**/*.test.ts'], testTimeout: 60000 },
} as any);
