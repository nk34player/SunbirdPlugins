// Port of Equicord's NewPluginsManager, pointed at Sunbird: the bundled plugin list and the
// official catalog registry. The first run only remembers what exists.
import { added, type Listed, merge } from "./catalog.ts";

const SOURCES = ["https://assets.sunbird.tools/plugins/index.json", "https://plugins.sunbird.tools/index.json"];

async function check(manual: boolean) {
  const indexes = await Promise.all(
    SOURCES.map(async (url) => {
      const res = await phoenix.fetch(url);
      if (!res.ok) throw new Error(`${url} answered ${res.status}`);
      return res.json();
    }),
  );
  const current = merge(...indexes);
  const known = phoenix.storage.get<string[]>("known");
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
    durationMs: 0,
  });
}

const run = (manual: boolean) =>
  check(manual).catch((error) => {
    phoenix.log.warn("checking for new plugins failed", error);
    if (manual) phoenix.ui.toast(`Check failed: ${String(error)}`);
  });

phoenix.settings.define({
  check: { type: "button", title: "Check now", onPress: () => void run(true) },
});

phoenix.commands.register({
  name: "newplugins",
  description: "Lists the plugins added to Sunbird since the last announcement",
  execute(_args, ctx) {
    const last = phoenix.storage.get<Listed[]>("lastNew") ?? [];
    ctx.reply(last.length ? last.map((p) => `• ${p.name}: ${p.description}`).join("\n") : "No new plugins yet");
  },
});

void run(false);
