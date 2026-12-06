import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { api } from "./api.mjs";
export default defineConfig({
  build:{rollupOptions:{input:{index:fileURLToPath(new URL("./index.html",import.meta.url)),review:fileURLToPath(new URL("./review.html",import.meta.url))}}},
  server:{host:"localhost",strictPort:true},
  plugins:[{name:"releaseproof-testnet-only",configureServer(server){server.middlewares.use(api);}}],
});
