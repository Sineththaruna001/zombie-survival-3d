import { defineConfig } from "vitest/config";

export default defineConfig({
  build: {
    // For the top-level await in main.ts.
    target: "es2022",
    // Three.js alone is larger than Vite's default 500 kB warning limit.
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: { manualChunks: { three: ["three"] } }
    }
  },
  test: { include: ["tests/unit/**/*.test.ts"] }
});
