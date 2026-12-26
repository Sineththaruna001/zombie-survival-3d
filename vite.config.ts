import { defineConfig } from "vitest/config";

export default defineConfig({
  build: {
    // Three.js alone is larger than Vite's default 500 kB warning limit.
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: { manualChunks: { three: ["three"] } }
    }
  },
  test: { include: ["tests/unit/**/*.test.ts"] }
});
