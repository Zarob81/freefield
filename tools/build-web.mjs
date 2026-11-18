import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceWeb = path.join(root, "web");
const output = path.join(root, "dist");
const apiBase = String(process.env.FREEFIELD_API_BASE_URL || "").trim().replace(/\/$/, "");

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(sourceWeb, output, { recursive: true });

const appRoot = path.join(root, "apps");
const apps = [];
for (const entry of await readdir(appRoot, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  try {
    const manifest = JSON.parse(await readFile(path.join(appRoot, entry.name, "app.json"), "utf8"));
    const prompt = (manifest.inputs || []).find((input) => input.id === "prompt");
    apps.push({
      id: manifest.id,
      name: manifest.name,
      section: manifest.section,
      summary: manifest.summary,
      status: manifest.status,
      inputs: (manifest.inputs || []).map(({ id, type, label, required, default: defaultValue }) => ({ id, type, label, required, default: defaultValue })),
      test: manifest.test ? { prompt: manifest.test.prompt } : undefined,
      prompt: prompt?.default || manifest.test?.prompt || "",
      cover: `examples/${encodeURIComponent(manifest.id)}/card.jpg`,
    });
  } catch {
    // Ignore folders without a valid app manifest.
  }
}
apps.sort((a, b) => `${a.section}:${a.name}`.localeCompare(`${b.section}:${b.name}`));
await writeFile(path.join(output, "apps.json"), JSON.stringify({ apps }, null, 2) + "\n", "utf8");
await writeFile(path.join(output, "config.js"), `window.FREEFIELD_CONFIG = Object.freeze({apiBase: ${JSON.stringify(apiBase)}});\n`, "utf8");

console.log(`Prepared ${apps.length} Freefield presets for static hosting.`);
