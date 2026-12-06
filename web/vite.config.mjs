import { defineConfig } from "vite";
import { api } from "./api.mjs";
export default defineConfig({
  server:{host:"localhost",strictPort:true},
  plugins:[{name:"releaseproof-testnet-only",configureServer(server){server.middlewares.use(api);}}],
});
