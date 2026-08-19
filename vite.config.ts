import { defineConfig } from "vite-plus";

export default defineConfig({
  check: {
    fmt: true,
  },
  test: {
    passWithNoTests: false,
    include: ["**/*.{test,spec}.?(c|m)[jt]s?(x)"],
    exclude: ["**/node_modules/**", "**/coverage/**", "**/test-artifacts/**"],
  },
});
