import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const testDir = path.resolve("dist-test", "test");
const files = fs
  .readdirSync(testDir)
  .filter((f) => f.endsWith(".test.js"))
  .sort();

for (const file of files) {
  await import(pathToFileURL(path.join(testDir, file)).href);
}
