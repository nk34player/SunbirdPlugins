import { test } from "node:test";
import assert from "node:assert/strict";
import { sortPending, when } from "../src/sort.ts";

test("pending requests go newest first after friends", () => {
  const list = [
    { id: "a", type: 3, since: "2026-01-01T00:00:00Z" },
    { id: "f", type: 1, since: "2020-01-01T00:00:00Z" },
    { id: "b", type: 4, since: "2026-06-01T00:00:00Z" },
    { id: "c", type: 3 },
  ];
  assert.deepEqual(sortPending(list).map((r) => r.id), ["f", "b", "a", "c"]);
});

test("when formats UTC and tolerates missing dates", () => {
  assert.equal(when({ type: 3, since: "2026-12-28T10:05:09.123+00:00" }), "2026-12-28 10:05 UTC");
  assert.equal(when({ type: 3 }), "unknown date");
});
