import { test } from "node:test";
import assert from "node:assert/strict";
import { escapeBullets, withoutOnboarding } from "../src/tweaks.ts";

test("bullets at line starts are escaped, others left alone", () => {
  assert.equal(escapeBullets("- a\n  * b\n+ c\nx - y"), "\\- a\n  \\* b\n\\+ c\nx - y");
});

test("onboarding answers get enabled:false", () => {
  assert.equal(withoutOnboarding('{"guild_id":"1","enabled":true,"prompts":[]}'), '{"guild_id":"1","enabled":false,"prompts":[]}');
  assert.equal(withoutOnboarding("[]"), null);
  assert.equal(withoutOnboarding("nope"), null);
});
