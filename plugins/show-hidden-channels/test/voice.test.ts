import { test } from "node:test";
import assert from "node:assert/strict";
import { filterHidden, VoiceIndex } from "../src/voice.ts";

const index = () => {
  const changes: string[] = [];
  return { v: new VoiceIndex((guild, channel) => changes.push(`${guild}/${channel}`)), changes };
};

test("READY_SUPPLEMENTAL seeds servers and replaces stale calls", () => {
  const { v, changes } = index();
  v.handle("voiceStateUpdate", { guild_id: "9", user_id: "old", channel_id: "c0" });
  v.handle("readySupplemental", { guilds: [{ id: "1", voice_states: [{ user_id: "a", channel_id: "c1" }] }] });
  assert.deepEqual(changes, ["9/c0", "9/c0", "1/c1"]);
  assert.deepEqual(v.usersIn("c1"), ["a"]);
  assert.deepEqual(v.usersIn("c0"), []);
});

test("joins, moves, leaves and batches", () => {
  const { v } = index();
  v.handle("voiceStateUpdateBatch", [
    { guild_id: "1", user_id: "a", channel_id: "c1" },
    { guild_id: "1", user_id: "b", channel_id: "c1" },
  ]);
  v.handle("voiceStateUpdate", { guild_id: "1", user_id: "a", channel_id: "c2" });
  v.handle("voiceStateUpdate", { guild_id: "1", user_id: "b", channel_id: null });
  assert.deepEqual(v.usersIn("c1"), []);
  assert.deepEqual(v.usersIn("c2"), ["a"]);
});

test("passive deltas apply to their server only; deletes end calls unless unavailable", () => {
  const { v } = index();
  v.handle("guildCreate", { id: "1", voice_states: [{ user_id: "a", channel_id: "c1" }] });
  v.handle("voiceStateUpdate", { guild_id: "2", user_id: "z", channel_id: "c9" });
  v.handle("passiveUpdateV2", { guild_id: "1", updated_voice_states: [{ user_id: "b", channel_id: "c1" }], removed_voice_states: ["a", "z"] });
  assert.deepEqual(v.usersIn("c1"), ["b"]);
  assert.deepEqual(v.usersIn("c9"), ["z"]);
  v.handle("guildDelete", { id: "1", unavailable: true });
  assert.deepEqual(v.usersIn("c1"), ["b"]);
  v.handle("guildDelete", { id: "1" });
  assert.deepEqual(v.usersIn("c1"), []);
});

test("filters keep voice channels and their categories", () => {
  const hidden = [
    { id: "cat", type: 4 },
    { id: "cat2", type: 4 },
    { id: "text", type: 0, parent_id: "cat" },
    { id: "vc", type: 2, parent_id: "cat" },
    { id: "empty", type: 13, parent_id: "cat2" },
  ];
  const users = (id: string) => (id === "vc" ? ["u"] : []);
  assert.equal(filterHidden(hidden, "all", users).length, 5);
  assert.deepEqual(filterHidden(hidden, "voice", users).map((c) => c.id), ["cat", "cat2", "vc", "empty"]);
  assert.deepEqual(filterHidden(hidden, "voiceWithUsers", users).map((c) => c.id), ["cat", "vc"]);
});
