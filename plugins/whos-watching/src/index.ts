// Port of Equicord's WhosWatching. Equicord fills the screenshare tooltip; Phoenix's can't be
// patched, so the viewers of your own stream show in a user panel above the account row, from
// the STREAM_CREATE / STREAM_UPDATE / STREAM_DELETE gateway events.

interface StreamEvent {
  stream_key?: string;
  viewer_ids?: (string | number)[];
}

const settings = phoenix.settings.define({
  notify: { type: "switch", title: "Notify when someone starts watching", default: true },
});

const pad = (id: string) => id.padStart(20, "0");
/// stream_key is `guild:<guild>:<channel>:<user>` or `call:<channel>:<user>`.
const owner = (key: string | undefined) => key?.split(":").at(-1);

let viewers: string[] = [];
let panel: Phoenix.UserPanelHandle | undefined;

async function names(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await phoenix.stores.sql<{ k: string; name: string | null }>(
    `SELECT k, coalesce(json_extract(v, '$.global_name'), json_extract(v, '$.username')) AS name FROM users WHERE k IN (${ids.map(() => "?").join(",")})`,
    ...ids.map(pad),
  );
  const byId = new Map(rows.map((r) => [r.k.replace(/^0+/, ""), r.name]));
  return ids.map((id) => byId.get(id) ?? id);
}

async function draw(ids: string[] | null) {
  if (ids === null) {
    panel?.update(null);
    return;
  }
  const list = await names(ids);
  const view: Phoenix.UserPanel = {
    title: ids.length ? `${ids.length} watching your stream` : "No one is watching your stream",
    subtitle: list.join(", ") || undefined,
  };
  if (panel) panel.update(view);
  else panel = phoenix.ui.addUserPanel(view);
}

function onStream(payload: unknown, ended: boolean) {
  const event = payload as StreamEvent;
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
    names(joined)
      .then((n) => phoenix.ui.notify({ title: "Watching your stream", body: n.join(", ") }))
      .catch(() => {});
  }
}

const events: [string, boolean][] = [["streamCreate", false], ["streamUpdate", false], ["streamDelete", true]];
let hooked = 0;
for (const [name, ended] of events) {
  const sig = phoenix.gateway[name];
  if (!sig) continue;
  phoenix.on(sig, (p) => onStream(p, ended));
  hooked++;
}
if (hooked === 0) phoenix.log.warn("this Discord build has no stream gateway events to watch");
phoenix.onUnload(() => panel?.());

export {};
