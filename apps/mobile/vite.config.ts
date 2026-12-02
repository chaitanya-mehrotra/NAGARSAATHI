import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Relative asset paths so the bundle loads from the Capacitor WebView.
  base: "./",
  // One bundle is fine for an app loaded from the phone itself.
  build: { chunkSizeWarningLimit: 1000 },
  server: {
    // In the browser the app talks to the local API through this proxy (same origin).
    proxy: { "/api": process.env.API_PROXY_TARGET || "http://127.0.0.1:8000" },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./tests/setup.ts"],
    restoreMocks: true,
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
  },
});
