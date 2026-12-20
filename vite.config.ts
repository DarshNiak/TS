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

// map tiles: made by the world pipeline from src/data/navsari.ts and src/data/real/<map>.json, for
// every map. Served on the fly by the dev server and written to dist/tiles/<map>/ by the build
// (one JSON file per 1 km tile, plus index.json).
const MAP_IDS = ['navsari', 'amalsad'];
const worldTiles = {
  name: 'world-tiles',
  async configureServer(server: any) {
    server.middlewares.use(async (req: any, res: any, next: any) => {
      const m = /\/tiles\/(\w+)\/(index|(-?\d+)_(-?\d+))\.json/.exec(req.url ?? '');
      if (!m || !MAP_IDS.includes(m[1])) return next();
      const data = await server.ssrLoadModule('/src/data/navsari.ts');
      const mod = await server.ssrLoadModule('/src/world/tiles.ts');
      data.useMap(m[1]);
      const body = m[2] === 'index' ? mod.makeIndex() : mod.makeTile(Number(m[3]), Number(m[4]));
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(body));
    });
  },
  async generateBundle(this: any) {
    const { useMap } = await import('./src/data/navsari');
    const { makeIndex, makeTile } = await import('./src/world/tiles');
    for (const id of MAP_IDS) {
      useMap(id as any);
      const index = makeIndex();
      this.emitFile({ type: 'asset', fileName: `tiles/${id}/index.json`, source: JSON.stringify(index) });
      for (const [tx, tz] of index.tiles) {
        this.emitFile({ type: 'asset', fileName: `tiles/${id}/${tx}_${tz}.json`, source: JSON.stringify(makeTile(tx, tz)) });
      }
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
