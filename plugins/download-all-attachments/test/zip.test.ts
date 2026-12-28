import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, uniqueNames, zip } from "../src/zip.ts";

test("crc32 matches the standard check value", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
});

test("uniqueNames suffixes duplicates case-insensitively", () => {
  assert.deepEqual(uniqueNames(["a.png", "A.png", "a.png", "b"]), ["a.png", "A_1.png", "a_2.png", "b"]);
});

test("zip output passes Python's zipfile CRC check", () => {
  const dir = mkdtempSync(join(tmpdir(), "zip-test-"));
  try {
    const files = [
      { name: "hello.txt", data: new TextEncoder().encode("hello") },
      { name: "émoji 🎉.bin", data: Uint8Array.from([0, 1, 2, 255]) },
    ];
    writeFileSync(join(dir, "out.zip"), zip(files));
    const script = [
      "import json, sys, zipfile",
      "z = zipfile.ZipFile(sys.argv[1])",
      "assert z.testzip() is None",
      "print(json.dumps({n: list(z.read(n)) for n in z.namelist()}))",
    ].join("\n");
    const out = JSON.parse(execFileSync("python", ["-I", "-c", script, join(dir, "out.zip")], { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } }));
    assert.deepEqual(out, { "hello.txt": [104, 101, 108, 108, 111], "émoji 🎉.bin": [0, 1, 2, 255] });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
