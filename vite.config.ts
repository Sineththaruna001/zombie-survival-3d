import { defineConfig } from "vitest/config";

export default defineConfig(({ isSsrBuild }) => ({
  // While developing, `npm run dev:server` runs the online games.
  server: { proxy: { "/ws": { target: "ws://localhost:8080", ws: true } } },
  build: {
    copyPublicDir: !isSsrBuild,
    // For the top-level await in main.ts.
    target: "es2022",
    // Three.js alone is larger than Vite's default 500 kB warning limit.
    chunkSizeWarningLimit: 900,
    rollupOptions: isSsrBuild ? {} : { output: { manualChunks: { three: ["three"] } } }
  },
  test: { include: ["tests/unit/**/*.test.ts"] }
}));
