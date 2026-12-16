import { defineConfig } from "vite";
export default defineConfig({
  build: {
    rolldownOptions: {
      onwarn(warning, warn) {
        // This is a browser-only app. React Server Component boundaries are unused.
        if (warning.code === "MODULE_LEVEL_DIRECTIVE" && warning.message.includes("use client")) return;
        warn(warning);
      }
    }
  }
});
