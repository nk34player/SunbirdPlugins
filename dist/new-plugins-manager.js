// @description Notifies you when new plugins appear in Sunbird's catalog, listed again with /newplugins
// @version 0.1.0
// @author Sqaaakoi (Equicord NewPluginsManager), Sunbird port
// @permissions http
"use strict";
(() => {
  // plugins/new-plugins-manager/src/catalog.ts
  function merge(...indexes) {
    const byName = /* @__PURE__ */ new Map();
    for (const index of indexes) {
      const list = Array.isArray(index) ? index : index?.plugins;
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (typeof item?.name !== "string" || byName.has(item.name)) continue;
        byName.set(item.name, { name: item.name, description: String(item.description ?? "") });
      }
    }
    return [...byName.values()];
  }
  var added = (current, known) => {
    const seen = new Set(known);
    return current.filter((p) => !seen.has(p.name));
  };

  // plugins/new-plugins-manager/src/index.ts
  var SOURCES = ["https://assets.sunbird.tools/plugins/index.json", "https://plugins.sunbird.tools/index.json"];
  async function check(manual) {
    const indexes = await Promise.all(
      SOURCES.map(async (url) => {
        const res = await phoenix.fetch(url);
        if (!res.ok) throw new Error(`${url} answered ${res.status}`);
        return res.json();
      })
    );
    const current = merge(...indexes);
    const known = phoenix.storage.get("known");
    phoenix.storage.set("known", current.map((p) => p.name));
    if (!known) {
      if (manual) phoenix.ui.toast(`Remembered ${current.length} plugins; new ones will be announced`);
      return;
    }
    const fresh = added(current, known);
    if (fresh.length === 0) {
      if (manual) phoenix.ui.toast("No new plugins");
      return;
    }
    phoenix.storage.set("lastNew", fresh);
    phoenix.ui.notify({
      title: `${fresh.length} new Sunbird plugin${fresh.length === 1 ? "" : "s"}`,
      body: fresh.map((p) => p.name).join(", "),
      durationMs: 0
    });
  }
  var run = (manual) => check(manual).catch((error) => {
    phoenix.log.warn("checking for new plugins failed", error);
    if (manual) phoenix.ui.toast(`Check failed: ${String(error)}`);
  });
  phoenix.settings.define({
    check: { type: "button", title: "Check now", onPress: () => void run(true) }
  });
  phoenix.commands.register({
    name: "newplugins",
    description: "Lists the plugins added to Sunbird since the last announcement",
    execute(_args, ctx) {
      const last = phoenix.storage.get("lastNew") ?? [];
      ctx.reply(last.length ? last.map((p) => `\u2022 ${p.name}: ${p.description}`).join("\n") : "No new plugins yet");
    }
  });
  void run(false);
})();
