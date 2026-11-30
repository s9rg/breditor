import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Match the mount source used by the tests, even in a checkout with no SDK build.
  resolve: {
    alias: [{
      find: /^@breditor\/editor$/,
      replacement: fileURLToPath(new URL("../../packages/breditor-editor/src/mount.ts", import.meta.url)),
    }],
  },
  test: { include: ["tests/**/*.test.ts"], environment: "jsdom" },
});
