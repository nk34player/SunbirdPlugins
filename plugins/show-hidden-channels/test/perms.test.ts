import { test } from "node:test";
import assert from "node:assert/strict";
import { ADMINISTRATOR, basePermissions, channelPermissions, lockedView, VIEW_CHANNEL, viewers, withoutLockedView, type Role } from "../src/perms.ts";

const G = "100";
const roles: Role[] = [
  { id: G, name: "@everyone", permissions: VIEW_CHANNEL, position: 0 },
  { id: "1", name: "Mods", permissions: 0n, position: 2 },
  { id: "2", name: "Admins", permissions: ADMINISTRATOR, position: 3 },
  { id: "3", name: "Members", permissions: 0n, position: 1 },
];
const staffOnly = [
  { id: G, type: 0, allow: 0n, deny: VIEW_CHANNEL },
  { id: "1", type: 0, allow: VIEW_CHANNEL, deny: 0n },
  { id: "42", type: 1, allow: VIEW_CHANNEL, deny: 0n },
];

const sees = (myRoles: string[], me: string | null, owner = false) =>
  (channelPermissions(basePermissions(G, roles, myRoles, owner), staffOnly, G, myRoles, me) & VIEW_CHANNEL) !== 0n;

test("@everyone deny hides, role allow and member allow show", () => {
  assert.equal(sees([], "7"), false);
  assert.equal(sees(["3"], "7"), false);
  assert.equal(sees(["1"], "7"), true);
  assert.equal(sees([], "42"), true);
});

test("administrators and the owner see everything", () => {
  assert.equal(sees(["2"], "7"), true);
  assert.equal(sees([], "7", true), true);
});

test("member deny wins over role allow", () => {
  const overwrites = [...staffOnly, { id: "9", type: 1, allow: 0n, deny: VIEW_CHANNEL }];
  const base = basePermissions(G, roles, ["1"], false);
  assert.equal(channelPermissions(base, overwrites, G, ["1"], "9") & VIEW_CHANNEL, 0n);
});

test("lockedView lets the channel be seen but not used", () => {
  const raw = [
    { id: G, type: 0, allow: "0", deny: VIEW_CHANNEL.toString() },
    { id: "7", type: 1, allow: (1n << 11n).toString(), deny: "0" },
  ];
  const patched = lockedView(raw, "7");
  assert.equal(patched.length, 2);
  const overwrites = patched.map((o) => ({ id: o.id, type: o.type, allow: BigInt(o.allow), deny: BigInt(o.deny) }));
  const perms = channelPermissions(basePermissions(G, roles, [], false), overwrites, G, [], "7");
  assert.notEqual(perms & VIEW_CHANNEL, 0n);
  assert.equal(perms & (1n << 11n), 0n, "sending stays denied even though the member had it");
  assert.equal(lockedView([], "7").length, 1);
});

test("withoutLockedView recognizes the plugin's own overwrite", () => {
  const raw = [{ id: G, type: 0, allow: "0", deny: VIEW_CHANNEL.toString() }];
  assert.deepEqual(withoutLockedView(lockedView(raw, "7"), "7"), raw);
  assert.equal(withoutLockedView(raw, "7"), null);
  assert.equal(withoutLockedView([{ id: "7", type: 1, allow: VIEW_CHANNEL.toString(), deny: "0" }], "7"), null);
});

test("viewers lists roles highest first and allowed members", () => {
  const v = viewers(G, roles, staffOnly);
  assert.deepEqual(v.roles.map((r) => r.name), ["Admins", "Mods"]);
  assert.deepEqual(v.members, ["42"]);
});
