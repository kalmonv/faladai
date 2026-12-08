import { defineConfig } from 'vitest/config';

// Separado do vite.config.js: o plugin PWA não é necessário (nem compatível) nos testes.
export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['fake-indexeddb/auto'],
  },
});
