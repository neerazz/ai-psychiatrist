import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Frontend lives in web/; built into web/dist and served by Fastify in prod.
// In dev, this server proxies /api and /ws to the Fastify backend on PORT.
const PORT = process.env.PORT ?? "8787";

export default defineConfig({
  root: "web",
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: `http://127.0.0.1:${PORT}`, changeOrigin: true },
      "/ws": { target: `ws://127.0.0.1:${PORT}`, ws: true },
    },
  },
});