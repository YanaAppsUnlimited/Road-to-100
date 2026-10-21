import { defineConfig } from "vite";
import { readFileSync } from "node:fs";

// Publishes src/va-rules.json at /va-rules.json, so installed copies of the app (web, iPhone, Android)
// can pick up new VA rates without a new app release.
const rulesFile = new URL("./src/va-rules.json", import.meta.url);
function publishRules() {
  return {
    name: "publish-va-rules",
    configureServer(server) {
      server.middlewares.use("/va-rules.json", (req, res) => {
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", "no-store");
        res.end(readFileSync(rulesFile));
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "va-rules.json", source: readFileSync(rulesFile, "utf8") });
    }
  };
}

export default defineConfig({
  plugins: [publishRules()],
  build: { target: "es2020", outDir: "dist" }
});
