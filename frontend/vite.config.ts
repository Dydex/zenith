import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // One page; most of the bundle is viem and the contract ABIs, which every section needs at once.
  build: { target: "es2022", sourcemap: true, chunkSizeWarningLimit: 1000 },
});
