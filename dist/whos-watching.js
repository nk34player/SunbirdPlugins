// @description Shows who is watching your stream in a panel above your account row (Desktop)
// @version 0.1.0
// @author Fres, thororen (Equicord WhosWatching), Sunbird port
// @platform desktop
// @permissions gateway
"use strict";
(() => {
  // plugins/whos-watching/src/index.ts
  var settings = phoenix.settings.define({
    notify: { type: "switch", title: "Notify when someone starts watching", default: true }
  });
  var pad = (id) => id.padStart(20, "0");
  var owner = (key) => key?.split(":").at(-1);
  var viewers = [];
  var panel;
  async function names(ids) {
    if (ids.length === 0) return [];
    const rows = await phoenix.stores.sql(
      `SELECT k, coalesce(json_extract(v, '$.global_name'), json_extract(v, '$.username')) AS name FROM users WHERE k IN (${ids.map(() => "?").join(",")})`,
      ...ids.map(pad)
    );
    const byId = new Map(rows.map((r) => [r.k.replace(/^0+/, ""), r.name]));
    return ids.map((id) => byId.get(id) ?? id);
  }
  async function draw(ids) {
    if (ids === null) {
      panel?.update(null);
      return;
    }
    const list = await names(ids);
    const view = {
      title: ids.length ? `${ids.length} watching your stream` : "No one is watching your stream",
      subtitle: list.join(", ") || void 0
    };
    if (panel) panel.update(view);
    else panel = phoenix.ui.addUserPanel(view);
  }
  function onStream(payload, ended) {
    const event = payload;
    const me = phoenix.here?.().userId;
    if (!me || owner(event.stream_key) !== me) return;
    if (ended) {
      viewers = [];
      void draw(null);
      return;
    }
    const next = (event.viewer_ids ?? []).map(String);
    const joined = next.filter((id) => !viewers.includes(id));
    viewers = next;
    draw(next).catch((error) => phoenix.log.warn("drawing viewers failed", error));
    if (settings.notify && joined.length) {
      names(joined).then((n) => phoenix.ui.notify({ title: "Watching your stream", body: n.join(", ") })).catch(() => {
      });
    }
  }
  var events = [["streamCreate", false], ["streamUpdate", false], ["streamDelete", true]];
  var hooked = 0;
  for (const [name, ended] of events) {
    const sig = phoenix.gateway[name];
    if (!sig) continue;
    phoenix.on(sig, (p) => onStream(p, ended));
    hooked++;
  }
  if (hooked === 0) phoenix.log.warn("this Discord build has no stream gateway events to watch");
  phoenix.onUnload(() => panel?.());
})();
