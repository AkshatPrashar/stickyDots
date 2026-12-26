import { defineConfig } from 'vite';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

const TARGETS = {
  content: 'StickyDotContent',
  background: 'StickyDotBackground',
  popup: 'StickyDotPopup',
};

// Use Vite's --mode flag to build each entry into a single self-contained IIFE file.
// This avoids import statements in dist/content.js and works on Windows, macOS, and Linux.
export default defineConfig(({ mode }) => {
  const target = mode in TARGETS ? mode : 'content';
  const isContent = target === 'content';

  return {
    // Copy public/ (manifest.json, popup.html) only during the first build.
    publicDir: isContent ? 'public' : false,
    build: {
      outDir: 'dist',
      // Empty dist/ only during the first build so later builds keep earlier files.
      emptyOutDir: isContent,
      sourcemap: false,
      minify: false,
      lib: {
        entry: resolve(__dirname, `src/${target}.js`),
        name: TARGETS[target],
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
