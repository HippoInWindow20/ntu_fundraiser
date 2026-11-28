import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";

// mongodb -> whatwg-url -> tr46 does require("punycode/"): the trailing slash means the userland
// package, not the deprecated node builtin. The Cloudflare plugin would otherwise treat it as an
// external builtin, so resolve it to the package file before anything else sees it.
const punycodeFile = path.resolve(import.meta.dirname, "node_modules/punycode/punycode.js");
const punycode = {
  name: "resolve-userland-punycode",
  enforce: "pre",
  resolveId: (id: string) => (id === "punycode/" ? punycodeFile : null),
} satisfies Plugin;

export default defineConfig({
  plugins: [punycode, react(), tailwindcss(), cloudflare()],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src/web") },
  },
  environments: {
    // The Worker environment (named after wrangler.jsonc "name").
    ntu_fundraiser: {
      optimizeDeps: { rolldownOptions: { plugins: [punycode] } },
    },
  },
});
