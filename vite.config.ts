import { defineConfig, type Plugin, type ResolvedConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { build } from 'esbuild'
import path from 'path'

/**
 * Custom Vite plugin to compile the service worker (src/sw.ts) into sw.js.
 *
 * The SW runs in a separate global scope and can't be part of the main Vite bundle.
 * This plugin uses esbuild to compile it as a standalone file:
 * - Dev: outputs to public/ so the dev server can serve it at /sw.js
 * - Build: emits to the dist/ output directory
 */
function serviceWorkerPlugin(): Plugin {
  const swEntry = path.resolve(__dirname, 'src/sw.ts');

  async function buildSW(outdir: string) {
    await build({
      entryPoints: [swEntry],
      outfile: path.join(outdir, 'sw.js'),
      bundle: true,
      format: 'esm',
      target: 'es2022',
      minify: false,
    });
  }

  return {
    name: 'service-worker',

    // Vite indexes publicDir before buildStart. Build during config resolution so
    // a clean dev server recognizes /sw.js as a public asset on its first start.
    async configResolved(config: ResolvedConfig) {
      if (config.command === 'serve') {
        await buildSW(path.resolve(__dirname, 'public'));
      }
    },

    // During production build, also emit sw.js to the output directory
    async writeBundle(options) {
      const outDir = options.dir || path.resolve(__dirname, 'dist');
      await buildSW(outDir);
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  define: {
    // The dev server, which the tests use too, and Netlify's previews and test site.
    'import.meta.env.VITE_HAS_DUMMY_SOURCE': JSON.stringify(
      command === 'serve' || ['deploy-preview', 'branch-deploy'].includes(process.env.CONTEXT ?? ''),
    ),
  },
  plugins: [react(), serviceWorkerPlugin()],
  css: {
    devSourcemap: true,
  },
  // Only a worker uses this. Found while the app is open, it would make the page reload.
  optimizeDeps: { include: ['libheif-js/libheif-wasm/libheif-bundle.mjs'] },
  build: {
    sourcemap: true,
  },
  server: {
    port: 5173,
    strictPort: true,  // Fail if port is in use instead of switching
    // Set by scripts/test-server.mjs. In development, `netlify dev` serves the functions.
    proxy: process.env.TEST_FUNCTIONS_URL ? { '/.netlify/functions': process.env.TEST_FUNCTIONS_URL } : undefined,
  },
}))
