import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    // JSDOM dialog workflows can exceed five seconds on shared CI runners.
    // Bound concurrency and keep a finite timeout without skipping assertions.
    maxWorkers: process.env.CI ? 2 : undefined,
    testTimeout: process.env.CI ? 20_000 : 5_000,
    setupFiles: ["./client/src/test/setup.ts"],
    css: false,
    include: [
      "client/src/**/*.test.{ts,tsx}",
      "shared/**/*.test.{ts,tsx}",
    ],
    // Installation profiles use node:test and run through xenia:profiles:test.
    exclude: ["node_modules/**", ".cache/**", "dist/**", "shared/xeniaInstallationProfile.test.ts"],
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets"),
    },
  },
});
