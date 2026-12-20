// The world pipeline runs in Node (build, dev server, tests) and reads the map data from disk.
// The project has no Node type definitions, so declare the one function it uses.
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
}
