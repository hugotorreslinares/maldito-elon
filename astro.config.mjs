import { defineConfig } from "astro/config";
import { AstroPWAIntegration } from "@vite-pwa/astro";

export default defineConfig({
  integrations: [
    AstroPWAIntegration({
      strategies: "buildSW",
      filename: "sw.js",
      registerType: "autoUpdate",
      injectRegister: false,
      manifest: {
        name: "Maldito Elon",
        short_name: "Maldito Elon",
        description:
          "Clicker idle: acumula $1 billón (1 trillion) como Elon Musk… antes de que el diablo venga por ti.",
        id: "/",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "portrait",
        background_color: "#0d1117",
        theme_color: "#0d1117",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      buildSW: {
        swSrc: "src/sw.js",
        globPatterns: ["**/*.{js,css,html,ico,png,jpg,mp3,svg,woff2}"],
        globIgnores: ["**/*vietnamese*"],
        inlineWorkboxRuntime: false,
      },
    }),
  ],
});
