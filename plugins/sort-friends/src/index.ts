// Port of Equicord's SortFriends. Equicord re-sorts the Friends list; Phoenix's list can't be
// patched, so this hands Phoenix the relationships in READY already sorted (which helps only
// where Phoenix keeps that order) and lists pending requests with their dates in a command.
import { INCOMING, OUTGOING, type Relationship, sortPending, when } from "./sort.ts";

phoenix.hook(phoenix.gateway.ready, {
  before(payload) {
    const ready = payload as Phoenix.Ready & { relationships?: Relationship[] };
    if (Array.isArray(ready.relationships)) ready.relationships = sortPending(ready.relationships);
  },
});

const pad = (id: string) => id.padStart(20, "0");

async function pending(): Promise<string> {
  const rows = await phoenix.stores.sql<{ v: string }>("SELECT CAST(v AS TEXT) AS v FROM relationships");
  const list = sortPending(
    rows.flatMap((r) => {
      try {
        return [JSON.parse(r.v) as Relationship];
      } catch {
        return [];
      }
    }),
  ).filter((r) => r.type === INCOMING || r.type === OUTGOING);
  if (list.length === 0) return "No pending friend requests";
  const ids = list.map((r) => String(r.user_id ?? r.id));
  const users = await phoenix.stores.sql<{ k: string; name: string | null }>(
    `SELECT k, coalesce(json_extract(v, '$.global_name'), json_extract(v, '$.username')) AS name FROM users WHERE k IN (${ids.map(() => "?").join(",")})`,
    ...ids.map(pad),
  );
  const names = new Map(users.map((u) => [u.k.replace(/^0+/, ""), u.name]));
  return list
    .map((r, i) => `${r.type === INCOMING ? "⬇ from" : "⬆ to"} ${names.get(ids[i]!) ?? ids[i]} · ${when(r)}`)
    .join("\n");
}

phoenix.commands.register({
  name: "friendrequests",
  description: "Lists pending friend requests, newest first, with when they were sent",
  execute(_args, ctx) {
    pending()
      .then((text) => ctx.reply(text))
      .catch((error) => ctx.reply(`Could not read friend requests: ${String(error)}`));
  },
});
