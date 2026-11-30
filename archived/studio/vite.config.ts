import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname)
    }
  },
  server: {
    host: "0.0.0.0",
    port: 3001,
    proxy: {
      "/vosk-transcribe": {
        target: "http://127.0.0.1:4317",
        changeOrigin: true
      },
      "/tts": {
        target: "http://127.0.0.1:4317",
        changeOrigin: true,
      }
    }
  },
  preview: {
    host: "0.0.0.0",
    port: 3001
  },
  build: {
    outDir: "out",
    emptyOutDir: true
  }
});