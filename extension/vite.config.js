import { defineConfig } from 'vite';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Use Vite's --mode flag to build each entry into a single self-contained IIFE file.
// This avoids import statements in dist/content.js and works on Windows, macOS, and Linux.
export default defineConfig(({ mode }) => {
  const target = mode === 'background' ? 'background' : 'content';
  const isContent = target === 'content';

  return {
    // Copy public/ (manifest.json) only during the first build.
    publicDir: isContent ? 'public' : false,
    build: {
      outDir: 'dist',
      // Empty dist/ only during the first build so the second build doesn't delete content.js.
      emptyOutDir: isContent,
      sourcemap: false,
      minify: false,
      lib: {
        entry: resolve(__dirname, `src/${target}.js`),
        name: isContent ? 'StickyDotContent' : 'StickyDotBackground',
        formats: ['iife'],
        fileName: () => `${target}.js`,
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  };
});
