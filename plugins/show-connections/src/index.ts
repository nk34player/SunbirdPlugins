// Port of Equicord's ShowConnections. Profile sections draw plain text, so links open from the
// user menu's Open Connection row (Desktop) instead of the icons Equicord draws.
import { type Connection, connectionUrl, platformName } from "./links.ts";

const settings = phoenix.settings.define({
  verifiedOnly: { type: "switch", title: "Only verified connections", default: false },
});

/// User id to their connections, for this session.
const cache = new Map<string, Connection[]>();

async function connections(userId: string): Promise<Connection[]> {
  const cached = cache.get(userId);
  if (cached) return cached;
  const res = await phoenix.discord.get(`/users/${userId}/profile?with_mutual_guilds=false`);
  if (!res.ok) throw new Error(`Discord answered ${res.status}`);
  const list = res.json<{ connected_accounts?: Connection[] }>().connected_accounts ?? [];
  cache.set(userId, list);
  return list;
}

const shown = (list: Connection[]) => (settings.verifiedOnly ? list.filter((c) => c.verified) : list);
const line = (c: Connection) => `${platformName(c.type)}: ${c.name}${c.verified ? " ✓" : ""}`;

phoenix.ui.addProfileSection({
  title: "Connections",
  async render(ctx) {
    if (!ctx.userId) return null;
    try {
      const list = shown(await connections(ctx.userId));
      return list.length ? list.map(line).join("\n") : null;
    } catch (error) {
      phoenix.log.warn("loading connections failed", error);
      return null;
    }
  },
});

phoenix.ui.addMenuAction?.({
  target: "user",
  label: "Open Connection…",
  // Never awaited, so it hides the row only once the list is known to be empty.
  visible: (ctx) => (cache.get(ctx.userId ?? ctx.id) ?? [undefined]).length > 0,
  onPress(ctx) {
    const userId = ctx.userId ?? ctx.id;
    connections(userId)
      .then(async (all) => {
        const list = shown(all);
        if (list.length === 0) return phoenix.ui.toast("No connections to show");
        const picked = list[await phoenix.ui.choose({ title: "Connections", options: list.map(line) })];
        if (!picked) return;
        const url = connectionUrl(picked);
        if (url && phoenix.ui.openUrl) phoenix.ui.openUrl(url);
        else {
          phoenix.ui.copy(picked.name);
          phoenix.ui.toast(`Copied ${picked.name}`);
        }
      })
      .catch((error) => phoenix.ui.toast(`Could not load connections: ${String(error)}`));
  },
});
