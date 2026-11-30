import path from "node:path";
import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  main: {
    build: {
      outDir: "dist-electron",
      lib: {
        entry: path.resolve(__dirname, "electron/main.ts")
      }
    },
    resolve: {
      alias: {
        "@main": path.resolve(__dirname, "electron")
      }
    }
  },
  preload: {
    build: {
      outDir: "dist-electron",
      emptyOutDir: false,
      lib: {
        entry: path.resolve(__dirname, "electron/preload.ts")
      }
    }
  },
  renderer: {
    root: ".",
    plugins: [react()],
    build: {
      outDir: "dist",
      rollupOptions: {
        input: path.resolve(__dirname, "index.html")
      }
    },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "src")
      }
    },
    server: {
      strictPort: true,
      port: 3000
    }
  }
});
