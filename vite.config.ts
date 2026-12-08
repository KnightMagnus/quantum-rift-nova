/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  // world and station generation tests run ~2 s locally but can pass 5 s on shared CI runners
  test: { testTimeout: 20_000 },
});
