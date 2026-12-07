import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/flow/**/*.test.ts"],
    environment: "node",
    // 日付の計算を日本時間で確かめる
    env: { TZ: "Asia/Tokyo" },
  },
});
