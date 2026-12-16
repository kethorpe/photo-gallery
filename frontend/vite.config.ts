import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The app lives under /projects/flickr/ so the same build works on its own CloudFront
// address and when the resume site forwards that path to it.
const MOUNT = "/projects/flickr";
const API = "http://localhost:3001";

export default defineConfig({
  base: `${MOUNT}/`,
  plugins: [react()],
  // amazon-cognito-identity-js expects a Node-style `global`.
  define: { global: "globalThis" },
  server: {
    proxy: {
      // CloudFront removes the prefix before the API sees it. Do the same here.
      [`${MOUNT}/api`]: { target: API, rewrite: (p) => p.slice(MOUNT.length) },
      // The local API serves stored photos at the same path production does.
      [`${MOUNT}/photos`]: API,
    },
  },
});
