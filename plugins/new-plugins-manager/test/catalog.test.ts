import { test } from "node:test";
import assert from "node:assert/strict";
import { added, merge } from "../src/catalog.ts";

test("merge reads both index shapes and keeps one entry per name", () => {
  const bundled = [{ name: "a", description: "A" }, { name: "b", description: "B" }];
  const registry = { plugins: [{ name: "c", description: "C1" }, { name: "c", description: "C0" }, { name: "a" }] };
  assert.deepEqual(merge(bundled, registry, null, { plugins: "bad" }), [
    { name: "a", description: "A" },
    { name: "b", description: "B" },
    { name: "c", description: "C1" },
  ]);
});

test("added returns only unknown names", () => {
  const current = merge([{ name: "a" }, { name: "b" }]);
  assert.deepEqual(added(current, ["a"]).map((p) => p.name), ["b"]);
});
