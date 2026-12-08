import { defineConfig } from 'vitest/config';

// Separado do vite.config.js: o plugin PWA não é necessário (nem compatível) nos testes.
// Rode os testes com `npm test` (scripts/vitest.mjs), que corrige um problema do Vitest no Windows.
export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['fake-indexeddb/auto'],
  },
});
