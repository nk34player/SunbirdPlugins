// @description Shows the owner crown in servers where Discord hides it
// @version 0.1.0
// @author D3SOX, Nickyux (Equicord ForceOwnerCrown), Sunbird port
// @permissions gateway
"use strict";
(() => {
  // plugins/force-owner-crown/src/index.ts
  var GOLD = 4293964338;
  var CROWN = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M5 18h14l1.5-9-4.5 3.5L12 6l-4 6.5L3.5 9 5 18Zm0 2h14v1.5H5V20Z"/></svg>';
  var ADMINISTRATOR = 1n << 3n;
  var pad = (id) => id.padStart(20, "0");
  var hiddenOwner = /* @__PURE__ */ new Map();
  var loading = /* @__PURE__ */ new Set();
  var removers = [];
  function hidesCrown(rolesJson) {
    try {
      const roles = JSON.parse(rolesJson ?? "[]");
      return roles.some((r) => r.hoist && (BigInt(r.permissions ?? "0") & ADMINISTRATOR) !== 0n);
    } catch {
      return false;
    }
  }
  function load(guildId) {
    if (loading.has(guildId)) return;
    loading.add(guildId);
    phoenix.stores.sql(
      "SELECT CAST(json_extract(v, '$.properties.owner_id') AS TEXT) AS owner, json_extract(v, '$.roles') AS roles FROM guilds WHERE k = ?",
      pad(guildId)
    ).then(([row]) => {
      const owner = row?.owner && hidesCrown(row.roles) ? row.owner : null;
      hiddenOwner.set(guildId, owner);
      if (owner) for (const remover of removers) remover.update?.(owner);
    }).catch((error) => phoenix.log.warn("reading a server from the cache failed", error)).finally(() => loading.delete(guildId));
  }
  function render(ctx) {
    const guildId = ctx.guildId ?? phoenix.here?.().guildId;
    if (!guildId) return null;
    if (!hiddenOwner.has(guildId)) {
      load(guildId);
      return null;
    }
    if (hiddenOwner.get(guildId) !== ctx.userId) return null;
    return { text: "\u{1F451}", color: GOLD, icons: [{ svg: CROWN, color: GOLD }] };
  }
  for (const add of [phoenix.ui.addMemberDecoration, phoenix.ui.addMessageHeaderDecoration]) {
    if (add) removers.push(add({ render }));
  }
  if (removers.length === 0) phoenix.log.warn("this runtime has no member or header decorations");
  function forget(payload) {
    const p = payload;
    const guildId = p?.guild_id ?? p?.id;
    if (!guildId) return;
    const before = hiddenOwner.get(guildId);
    hiddenOwner.delete(guildId);
    for (const remover of removers) before ? remover.update?.(before) : remover.update?.();
  }
  for (const name of ["guildUpdate", "guildRoleCreate", "guildRoleUpdate", "guildRoleDelete"]) {
    const sig = phoenix.gateway[name];
    if (sig) phoenix.on(sig, forget);
  }
})();
