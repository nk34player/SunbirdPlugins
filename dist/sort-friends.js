// @description Sorts friend requests newest first, and lists them with their dates in /friendrequests
// @version 0.1.0
// @author Megu, CallMeGii (Equicord SortFriends), Sunbird port
// @permissions gateway
"use strict";
(() => {
  // plugins/sort-friends/src/sort.ts
  var INCOMING = 3;
  var OUTGOING = 4;
  var time = (r) => {
    const t = Date.parse(r.since ?? "");
    return Number.isNaN(t) ? 0 : t;
  };
  function sortPending(list) {
    const pending2 = list.filter((r) => r.type === INCOMING || r.type === OUTGOING);
    const rest = list.filter((r) => r.type !== INCOMING && r.type !== OUTGOING);
    return [...rest, ...pending2.sort((a, b) => time(b) - time(a))];
  }
  function when(r) {
    const t = time(r);
    return t ? new Date(t).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "unknown date";
  }

  // plugins/sort-friends/src/index.ts
  phoenix.hook(phoenix.gateway.ready, {
    before(payload) {
      const ready = payload;
      if (Array.isArray(ready.relationships)) ready.relationships = sortPending(ready.relationships);
    }
  });
  var pad = (id) => id.padStart(20, "0");
  async function pending() {
    const rows = await phoenix.stores.sql("SELECT CAST(v AS TEXT) AS v FROM relationships");
    const list = sortPending(
      rows.flatMap((r) => {
        try {
          return [JSON.parse(r.v)];
        } catch {
          return [];
        }
      })
    ).filter((r) => r.type === INCOMING || r.type === OUTGOING);
    if (list.length === 0) return "No pending friend requests";
    const ids = list.map((r) => String(r.user_id ?? r.id));
    const users = await phoenix.stores.sql(
      `SELECT k, coalesce(json_extract(v, '$.global_name'), json_extract(v, '$.username')) AS name FROM users WHERE k IN (${ids.map(() => "?").join(",")})`,
      ...ids.map(pad)
    );
    const names = new Map(users.map((u) => [u.k.replace(/^0+/, ""), u.name]));
    return list.map((r, i) => `${r.type === INCOMING ? "\u2B07 from" : "\u2B06 to"} ${names.get(ids[i]) ?? ids[i]} \xB7 ${when(r)}`).join("\n");
  }
  phoenix.commands.register({
    name: "friendrequests",
    description: "Lists pending friend requests, newest first, with when they were sent",
    execute(_args, ctx) {
      pending().then((text) => ctx.reply(text)).catch((error) => ctx.reply(`Could not read friend requests: ${String(error)}`));
    }
  });
})();
