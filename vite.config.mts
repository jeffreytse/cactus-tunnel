import { defineConfig } from "vite";
import pkg from "./package.json";

export default defineConfig({
  root: "public",
  build: {
    outDir: "../dist/public",
    emptyOutDir: false,
    rollupOptions: {
      output: {
        entryFileNames: "js/bundle.[hash].min.js",
        chunkFileNames: "js/[name].[hash].js",
        assetFileNames: (assetInfo) => {
          const name = assetInfo.name ?? "";
          if (/\.(png|jpg|jpeg|gif|svg|ico|webp)$/.test(name)) return "img/[name][extname]";
          if (/\.css$/.test(name)) return "css/[name][extname]";
          return "assets/[name][extname]";
        },
      },
    },
  },
  worker: {
    format: "es",
    rollupOptions: {
      output: { entryFileNames: "js/[name].[hash].min.js" },
    },
  },
  plugins: [
    {
      name: "inject-app-version",
      transformIndexHtml(html: string) {
        return html.replace(/__APP_VERSION__/g, pkg.version);
      },
    },
  ],
});
