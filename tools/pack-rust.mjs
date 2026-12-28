// Packs every Rust plugin (plugins/<name>/Cargo.toml) into dist/<name>.wasm with plugin-pack.
// Usage: node tools/pack-rust.mjs [name ...]
import { existsSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

const only = process.argv.slice(2);
const dirs = readdirSync("plugins")
  .filter((name) => existsSync(`plugins/${name}/Cargo.toml`) && (only.length === 0 || only.includes(name)))
  .map((name) => `plugins/${name}`);
if (dirs.length === 0) {
  console.log("no Rust plugins to pack");
  process.exit(0);
}
// One cargo run per plugin: a run over several unifies their dependencies' features, so each
// would carry the others' code (user-voice-show got petpet's JPEG, GIF and WebP decoders).
for (const dir of dirs) {
  const r = spawnSync("plugin-pack", [dir, "--out", "dist"], { stdio: "inherit", shell: false });
  if (r.error) throw r.error;
  if (r.status !== 0) process.exit(r.status ?? 1);
}
