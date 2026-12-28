import { test } from "node:test";
import assert from "node:assert/strict";
import { findTables, render, replaceTables, width } from "../src/table.ts";

const SOURCE = ["Before", "| Name | Qty | Note |", "|:-----|----:|:----:|", "| **apple** | 3 | a\\|b |", "| kiwi | 12 |", "After"].join("\n");

test("finds a table and its alignment", () => {
  const t = findTables(SOURCE)[0]!;
  assert.equal(t.start, 1);
  assert.equal(t.end, 5);
  assert.deepEqual(t.align, ["left", "right", "center"]);
  assert.deepEqual(t.rows, [["**apple**", "3", "a|b"], ["kiwi", "12", ""]]);
});

test("renders aligned box-drawing text", () => {
  const [t] = findTables(SOURCE);
  assert.equal(
    render(t!),
    [
      "┌───────┬─────┬──────┐",
      "│ Name  │ Qty │ Note │",
      "├───────┼─────┼──────┤",
      "│ apple │   3 │ a|b  │",
      "│ kiwi  │  12 │      │",
      "└───────┴─────┴──────┘",
    ].join("\n"),
  );
});

test("replaceTables keeps surrounding text and skips code fences", () => {
  const out = replaceTables(SOURCE)!;
  assert.ok(out.startsWith("Before\n```\n┌"));
  assert.ok(out.endsWith("┘\n```\nAfter"));
  assert.equal(replaceTables("```\n| a | b |\n|---|---|\n```"), null);
  assert.equal(replaceTables("no | table here"), null);
});

test("wide characters count double", () => {
  assert.equal(width("ab"), 2);
  assert.equal(width("日本"), 4);
  assert.equal(width("🎉"), 2);
});
