import { test } from "node:test";
import assert from "node:assert/strict";
import { connectionUrl, platformName } from "../src/links.ts";

test("connection URLs", () => {
  assert.equal(connectionUrl({ type: "github", id: "1", name: "octo cat" }), "https://github.com/octo%20cat");
  assert.equal(connectionUrl({ type: "steam", id: "765", name: "x" }), "https://steamcommunity.com/profiles/765");
  assert.equal(connectionUrl({ type: "mastodon", id: "1", name: "@me@example.social" }), "https://example.social/@me");
  assert.equal(connectionUrl({ type: "mastodon", id: "1", name: "broken" }), null);
  assert.equal(connectionUrl({ type: "xbox", id: "1", name: "gamer" }), null);
});

test("platform names fall back to the type", () => {
  assert.equal(platformName("twitter"), "X");
  assert.equal(platformName("newthing"), "newthing");
});
