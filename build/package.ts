// Deployable module folder (`foundry-server deploy package/wayfinder`): the files the release workflow zips
// (.github/workflows/main.yml), from the build in `dist/` (`pnpm run package` builds first).
import fs from "fs";
import path from "path";
import moduleJSON from "../module.json" with { type: "json" };

const OUT = path.join("package", moduleJSON.id);
const FILES = ["module.json", "README.md", "LICENSE.md", "CHANGELOG.md", "dist", "languages", "toolclips"];

fs.rmSync(OUT, { recursive: true, force: true });
for (const file of FILES) {
    fs.cpSync(file, path.join(OUT, file), { recursive: true });
}

console.log(`${OUT}: ${moduleJSON.id} ${moduleJSON.version}`);
