import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { defineConfig } from "vitest/config";

/** Leaves .br and .gz versions next to the built files, which the server sends instead. */
const compressFiles = {
  name: "compress-files",
  closeBundle() {
    for (const entry of readdirSync("dist", { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(js|css|html|svg|glb)$/.test(entry.name)) continue;
      const path = `${entry.parentPath}/${entry.name}`;
      const content = readFileSync(path);
      writeFileSync(`${path}.br`, brotliCompressSync(content));
      writeFileSync(`${path}.gz`, gzipSync(content, { level: 9 }));
    }
  }
};

export default defineConfig(({ command, isSsrBuild }) => ({
  plugins: command === "build" && !isSsrBuild ? [compressFiles] : [],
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
