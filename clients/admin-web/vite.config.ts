import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "./",
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "vendor-react",
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
            },
            {
              name: "vendor-router-query",
              test: /node_modules[\\/](react-router|react-router-dom|@tanstack)[\\/]/,
            },
            {
              name: "error-catalog",
              test: /src[\\/]domain[\\/]errorCatalog\.ts$/,
            },
          ],
        },
      },
    },
  },
  server: {
    port: 4173,
    host: "127.0.0.1",
    proxy: { "/api": { target: "http://127.0.0.1:8080", changeOrigin: false } },
  },
  preview: { port: 4173, host: "127.0.0.1" },
});
