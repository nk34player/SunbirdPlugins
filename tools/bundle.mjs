// Bundles plugins/<name>/src/index.ts into dist/<name>.js, opened by the `// @` header lines
// Sunbird reads, built from plugins/<name>/manifest.ts the same way Sunbird's own
// web/tools/bundle-plugins.ts does. Usage: node tools/bundle.mjs [name ...]
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = new URL("../", import.meta.url);
const only = process.argv.slice(2);

const banner = (m) =>
  [
    `description ${m.description}`,
    `version ${m.version}`,
    `author ${m.author}`,
    m.platform && `platform ${[m.platform].flat().join(",")}`,
    m.enabled === false && "enabled false",
    m.warning && `warning ${m.warning}`,
    m.minSunbird && `min-sunbird ${m.minSunbird}`,
    m.minDiscord && `min-discord ${m.minDiscord}`,
    m.restart && "restart",
    m.permissions?.length && `permissions ${m.permissions.join(" ")}`,
  ]
    .flatMap((field) => (field ? [`// @${field.replace(/[\r\n\u2028\u2029]+/g, " ")}`] : []))
    .join("\n");

let built = 0;
for (const name of readdirSync(new URL("plugins/", root)).sort()) {
  const entry = new URL(`plugins/${name}/src/index.ts`, root);
  if (!existsSync(entry) || (only.length > 0 && !only.includes(name))) continue;
  const manifest = (await import(new URL(`plugins/${name}/manifest.ts`, root).href)).default;
  await build({
    entryPoints: [fileURLToPath(entry)],
    outfile: fileURLToPath(new URL(`dist/${name}.js`, root)),
    bundle: true,
    format: "iife",
    target: "es2023",
    logLevel: "warning",
    // Unminified, so Edit Code in Sunbird stays readable. Module comments hold repo-relative paths.
    legalComments: "none",
    banner: { js: banner(manifest) },
  });
  built++;
}
console.log(`bundled ${built} plugin(s) into dist/`);
