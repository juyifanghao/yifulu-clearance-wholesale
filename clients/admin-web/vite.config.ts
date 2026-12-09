import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [tailwindcss(), react()],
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
              name: "vendor-antd",
              test: /node_modules[\\/](antd|@ant-design|@rc-component|rc-[^\\/]+|@ctrl[\\/]tinycolor|scroll-into-view-if-needed|compute-scroll-into-view|throttle-debounce|clsx|classnames)[\\/]/,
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
