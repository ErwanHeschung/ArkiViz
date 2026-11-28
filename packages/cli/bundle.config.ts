import { defineConfig } from 'vite';

/**
 * The CLI as one JavaScript file for npm (Node doesn't strip types inside node_modules): `npm run bundle -w arkiviz`.
 * @arkiviz/core goes in; the npm dependencies stay imports. Vite is only for `dev` in the ArkiViz repo, never loaded from npm.
 */
export default defineConfig({
  build: {
    ssr: 'main.ts',
    outDir: 'dist',
    target: 'node26',
    minify: false,
    rollupOptions: { external: ['vite'], output: { entryFileNames: 'arkiviz.js' } },
  },
  ssr: { noExternal: ['@arkiviz/core'] },
});
