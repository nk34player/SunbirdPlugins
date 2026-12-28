// Port of Equicord's ShowHiddenChannels. Phoenix only lists channels you can view, so for each
// hidden channel this hands Phoenix a copy whose overwrites let you view it but not send, react
// or join, and remembers the original. A lock marks them (Desktop on Windows), and opening one
// answers Phoenix's message fetch with nothing and shows the channel's details instead. Turning
// the plugin off hands Phoenix the originals back. Discord now sends most hidden channels with
// placeholder names and topics, so those show what Discord still tells.
import {
  basePermissions,
  bits,
  channelPermissions,
  lockedView,
  type Overwrite,
  type RawOverwrite,
  type Role,
  VIEW_CHANNEL,
  viewers,
  withoutLockedView,
} from "./perms.ts";
import { type ChannelFilter, filterHidden, VOICE_EVENTS, VOICE_TYPES, VoiceIndex } from "./voice.ts";

type Channel = Omit<Phoenix.Channel, "permission_overwrites"> & { permission_overwrites?: RawOverwrite[] };

const pad = (id: string) => id.padStart(20, "0");
const unpad = (k: string) => k.replace(/^0+/, "") || "0";
const TYPES: Record<number, string> = {
  0: "Text", 2: "Voice", 4: "Category", 5: "Announcement", 13: "Stage", 15: "Forum", 16: "Media",
};
const GREY = 0xff80848e;
/// The channel flag Discord sets on the placeholder of a channel you can't see. Phoenix leaves
/// any channel carrying it out of the list, whatever its overwrites say.
const OBFUSCATED = 1 << 17;
/// Discord's placeholder for a hidden channel's name, shown as Equicord does.
const shownName = (c: Channel) => (!c.name || /^_+hidden_+$/i.test(c.name) ? "No Access" : c.name);
const LOCK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M17 9V7a5 5 0 0 0-10 0v2a3 ' +
  '3 0 0 0-3 3v7a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-7a3 3 0 0 0-3-3Zm-8-2a3 3 0 1 1 6 0v2H9V7Z"/></svg>';

const settings = phoenix.settings.define({
  inList: {
    type: "switch",
    title: "Show hidden channels in the channel list",
    description: "Locked, so they can be opened to see their details but not used",
    default: true,
    onChange: (on) => void (on ? unlockAll() : relockAll()),
  },
  channelFilter: {
    type: "select",
    title: "Which hidden channels to show",
    description: "Discord hides the names of most hidden channels, but voice channels still tell who is connected",
    options: [
      { value: "all", label: "All hidden channels" },
      { value: "voice", label: "Only voice and stage channels" },
      { value: "voiceWithUsers", label: "Only voice and stage channels with users connected" },
    ],
    default: "all",
    onChange: () => {
      void unlockAll();
    },
  },
});

/// Who is in which voice channel, hidden ones included.
const voice = new VoiceIndex((guild, channel) => voiceChanged(guild, channel));
/// Hidden voice and stage channels, listed or not, whose users this plugin follows.
const hiddenVoice = new Set<string>();

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

const parse = <T>(text: unknown, fallback: T): T => {
  try {
    return typeof text === "string" ? (JSON.parse(text) as T) : fallback;
  } catch {
    return fallback;
  }
};

/// The real channels behind the ones shown locked, by id. Kept on disk too, so a crash between
/// handing Phoenix a copy and putting the original back loses nothing.
const originals = new Map(Object.entries(phoenix.storage.get<Record<string, Channel>>("originals") ?? {}));
const save = () => phoenix.storage.set("originals", Object.fromEntries(originals));
const channelUpdate = phoenix.gateway.channelUpdate;
let decoration: Phoenix.Remover | undefined;

async function myId(): Promise<string | null> {
  const fromHere = phoenix.here?.().userId;
  if (fromHere) return fromHere;
  const [row] = await phoenix.stores.sql<{ id: string | null }>(
    "SELECT CAST(json_extract(v, '$.id') AS TEXT) AS id FROM meta WHERE k = 'me'",
  );
  return row?.id ?? null;
}

async function hiddenChannels(guildId: string) {
  const me = await myId();
  const [guild] = await phoenix.stores.sql<{ name: string | null; owner: string | null; roles: string | null }>(
    "SELECT json_extract(v, '$.properties.name') AS name, CAST(json_extract(v, '$.properties.owner_id') AS TEXT) AS owner, " +
      "json_extract(v, '$.roles') AS roles FROM guilds WHERE k = ?",
    pad(guildId),
  );
  if (!guild) throw new Error("this server is not in Phoenix's cache yet");
  const roles: Role[] = parse<{ id: unknown; name?: string; permissions?: unknown; position?: number }[]>(guild.roles, []).map(
    (r) => ({ id: String(r.id), name: r.name ?? "?", permissions: bits(r.permissions), position: r.position ?? 0 }),
  );
  const [member] = me
    ? await phoenix.stores.sql<{ roles: string | null }>(
        "SELECT json_extract(v, '$.roles') AS roles FROM members WHERE k = ?",
        `${pad(guildId)}:${pad(me)}`,
      )
    : [];
  const myRoles = parse<unknown[]>(member?.roles, []).map(String);
  const base = basePermissions(guildId, roles, myRoles, guild.owner !== null && guild.owner === me);
  const rows = await phoenix.stores.sql<{ v: string }>(
    "SELECT CAST(v AS TEXT) AS v FROM channels WHERE k GLOB ?",
    `${pad(guildId)}:*`,
  );
  // Phoenix's cache holds the unlocked copies of channels shown locked: judge by the originals,
  // remembered or rebuilt from the copy (the cache can outlast what this plugin remembers).
  const original = (c: Channel): Channel => {
    const known = originals.get(c.id);
    if (known) return known;
    const stripped = me ? withoutLockedView(c.permission_overwrites ?? [], me) : null;
    if (!stripped) return c;
    const placeholder = c.name === "No Access";
    return {
      ...c,
      name: placeholder ? "___hidden___" : c.name,
      flags: placeholder ? (c.flags ?? 0) | OBFUSCATED : c.flags,
      permission_overwrites: stripped,
    };
  };
  const channels = rows
    .map((r) => parse<Channel | null>(r.v, null))
    .filter((c): c is Channel => c !== null)
    .map(original);
  const names = new Map(channels.map((c) => [c.id, c.name ?? "?"]));
  const overwritesOf = (c: Channel): Overwrite[] =>
    (c.permission_overwrites ?? []).map((o) => ({ id: o.id, type: o.type, allow: bits(o.allow), deny: bits(o.deny) }));
  const hidden = channels
    .filter((c) => (channelPermissions(base, overwritesOf(c), guildId, myRoles, me) & VIEW_CHANNEL) === 0n)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  return { me, name: guild.name ?? "this server", roles, hidden, names, overwritesOf };
}

/// Shows this server's hidden channels locked in the list, and stops treating channels that are
/// no longer hidden as locked.
async function unlockGuild(guildId: string, persist = true) {
  if (!settings.inList || !channelUpdate) return 0;
  const info = await hiddenChannels(guildId);
  const { me } = info;
  if (!me) return 0;
  for (const c of info.hidden) if (VOICE_TYPES.has(c.type)) hiddenVoice.add(c.id);
  const hidden = filterHidden(info.hidden, settings.channelFilter as ChannelFilter, (id) => voice.usersIn(id));
  const ids = new Set(hidden.map((c) => c.id));
  for (const [id, c] of originals) {
    if (c.guild_id === guildId && !ids.has(id)) {
      phoenix.enqueue(channelUpdate, c as Phoenix.Channel);
      originals.delete(id);
    }
  }
  for (const c of hidden) {
    originals.set(c.id, { ...c, guild_id: guildId });
    phoenix.enqueue(channelUpdate, {
      ...c,
      guild_id: guildId,
      name: shownName(c),
      flags: (c.flags ?? 0) & ~OBFUSCATED,
      permission_overwrites: lockedView(c.permission_overwrites ?? [], me),
    });
  }
  // Storage is written to disk on every set: a sweep of every server saves once at its end.
  if (persist) save();
  decoration?.update?.();
  return hidden.length;
}

/// Servers waiting to be judged again. Events come in bursts (a login's voice states, a role
/// change's channel updates), so one pass a moment later covers them all.
const pending = new Set<string>();
const unlockOne = (guildId: string | undefined) => {
  if (!guildId || pending.has(guildId)) return;
  pending.add(guildId);
  phoenix
    .sleep(500)
    .then(() => {
      pending.delete(guildId);
      return unlockGuild(guildId);
    })
    .catch((error) => phoenix.log.warn(`re-locking failed: ${errorText(error)}`));
};

async function unlockAll() {
  if (!settings.inList) return;
  if (!channelUpdate) return phoenix.log.warn("this Discord build has no CHANNEL_UPDATE to show hidden channels with");
  const guilds = await phoenix.stores.sql<{ k: string }>("SELECT k FROM guilds");
  let shown = 0;
  for (const { k } of guilds) {
    shown += await unlockGuild(unpad(k), false).catch((error) => {
      phoenix.log.warn(`server ${unpad(k)}: ${errorText(error)}`);
      return 0;
    });
  }
  save();
  phoenix.log.info(`showing ${shown} hidden channel(s) locked in ${guilds.length} servers`);
}

function relockAll() {
  if (channelUpdate) for (const c of originals.values()) phoenix.enqueue(channelUpdate, c as Phoenix.Channel);
  originals.clear();
  save();
  decoration?.update?.();
}

decoration = phoenix.ui.addChannelDecoration?.({
  side: "leading",
  render: ({ channelId }) => (originals.has(channelId) ? { text: "🔒", color: GREY, icons: [{ svg: LOCK, color: GREY }] } : null),
});
/// How many are connected to a hidden voice channel, at the row's end.
const voiceCount = phoenix.ui.addChannelDecoration?.({
  side: "end",
  render: ({ channelId }) => {
    const c = originals.get(channelId);
    const n = c && VOICE_TYPES.has(c.type) ? voice.usersIn(channelId).length : 0;
    return n ? { text: `🔊 ${n}`, color: GREY } : null;
  },
});

function voiceChanged(guildId: string | null, channel: string) {
  if (!hiddenVoice.has(channel)) return;
  decoration?.update?.(channel);
  voiceCount?.update?.(channel);
  // A channel gaining its first user or losing its last changes what this filter lists.
  if (settings.channelFilter === "voiceWithUsers" && voice.usersIn(channel).length <= 1) unlockOne(guildId ?? undefined);
}
for (const event of VOICE_EVENTS) {
  const sig = phoenix.gateway[event];
  if (sig) phoenix.on(sig, (payload) => voice.handle(event, payload));
}

// Discord's own channel and role changes land in Phoenix's cache as they are: forget the stale
// original and judge the server again. (Payloads a plugin enqueues skip every plugin's hooks.)
for (const name of ["channelCreate", "channelUpdate"]) {
  const sig = phoenix.gateway[name];
  if (sig) {
    phoenix.on(sig, (payload) => {
      const c = payload as { id?: string; guild_id?: string };
      if (c.id) originals.delete(c.id);
      unlockOne(c.guild_id);
    });
  }
}
for (const name of ["guildCreate", "guildUpdate", "guildRoleCreate", "guildRoleUpdate", "guildRoleDelete", "guildMemberUpdate"]) {
  const sig = phoenix.gateway[name];
  if (sig) {
    phoenix.on(sig, (payload) => {
      const p = payload as { id?: string; guild_id?: string };
      const guildId = name === "guildCreate" || name === "guildUpdate" ? p.id : p.guild_id;
      unlockOne(guildId);
    });
  }
}
// READY can hand Phoenix the channels again after its hooks run, and Desktop holds what a plugin
// hands over before the gateway opens until that event: unlock everything once it has landed.
phoenix.on(phoenix.gateway.ready, () => {
  void phoenix.sleep(3000).then(unlockAll).catch((error) => phoenix.log.warn(`showing hidden channels failed: ${errorText(error)}`));
});
phoenix.onUnload(relockAll);
void unlockAll().catch((error) => phoenix.log.warn(`showing hidden channels failed: ${errorText(error)}`));

async function userNames(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await phoenix.stores.sql<{ k: string; name: string | null }>(
    `SELECT k, coalesce(json_extract(v, '$.global_name'), json_extract(v, '$.username')) AS name FROM users WHERE k IN (${ids.map(() => "?").join(",")})`,
    ...ids.map(pad),
  );
  const byId = new Map(rows.map((r) => [unpad(r.k), r.name]));
  return ids.map((id) => byId.get(id) ?? id);
}

async function section(c: Channel, info: Awaited<ReturnType<typeof hiddenChannels>>, guildId: string): Promise<Phoenix.PageSection> {
  const who = viewers(guildId, info.roles, info.overwritesOf(c));
  const connected = VOICE_TYPES.has(c.type) ? await userNames(voice.usersIn(c.id)) : [];
  const lines = [
    `${TYPES[c.type] ?? `Type ${c.type}`}${c.nsfw ? " · NSFW" : ""}${c.parent_id ? ` · in ${info.names.get(c.parent_id) ?? "?"}` : ""}`,
    c.topic ? `Topic: ${c.topic}` : "",
    `Can see it: ${[
      ...who.roles.map((r) => `@${r.name}`),
      ...(who.members.length ? [`${who.members.length} member(s) by name`] : []),
    ].join(", ") || "unknown"}`,
    VOICE_TYPES.has(c.type) ? `Connected (${connected.length}): ${connected.join(", ") || "no one"}` : "",
  ];
  return { type: "text", title: `${c.type === 4 ? "" : "#"}${shownName(c)}`, text: lines.filter(Boolean).join("\n") };
}

async function showAll(guildId: string) {
  const info = await hiddenChannels(guildId);
  if (info.hidden.length === 0) return phoenix.ui.toast(`No hidden channels in ${info.name}`);
  phoenix.ui.openPage({
    title: `Hidden channels in ${info.name} (${info.hidden.length})`,
    sections: await Promise.all(info.hidden.map((c) => section(c, info, guildId))),
  });
}

let lastShown = { id: "", at: 0 };
async function showOne(channelId: string) {
  // Phoenix may fetch a channel's messages more than once as it opens.
  if (lastShown.id === channelId && Date.now() - lastShown.at < 3000) return;
  lastShown = { id: channelId, at: Date.now() };
  const guildId = originals.get(channelId)?.guild_id;
  if (!guildId) return;
  const info = await hiddenChannels(guildId);
  const c = info.hidden.find((x) => x.id === channelId);
  if (c) phoenix.ui.openPage({ title: "You can't see this channel", sections: [await section(c, info, guildId)] });
}

// Clicking a hidden voice channel would try to join it: keep the join from leaving and show the
// channel, with who is connected, instead. Desktop only, as gateway.onSend is.
try {
  phoenix.gateway.onSend(4, (state) => {
    const id = state.channel_id;
    if (!id || !originals.has(id)) return;
    void showOne(id).catch((error) => phoenix.log.warn(`showing a locked channel failed: ${errorText(error)}`));
    return false;
  });
} catch (error) {
  phoenix.log.info(`voice joins to hidden channels can't be stopped here: ${errorText(error)}`);
}

phoenix.discord.onRequest({ method: "GET", pathPrefix: "/channels/", pathSuffix: "/messages" }, (req) => {
  const id = req.path.split("/")[2];
  if (!id || !originals.has(id)) return;
  void showOne(id).catch((error) => phoenix.log.warn(`showing a locked channel failed: ${errorText(error)}`));
  return { response: { status: 200, body: "[]" } };
});

const run = (guildId: string | null | undefined) => {
  if (!guildId) return phoenix.ui.toast("Open a server first");
  showAll(guildId).catch((error) => {
    phoenix.log.warn(`listing hidden channels failed: ${errorText(error)}`);
    phoenix.ui.toast(`Could not list hidden channels: ${errorText(error)}`);
  });
};

phoenix.ui.addMenuAction?.({
  target: "guild",
  label: "Hidden Channels",
  onPress: (ctx) => run(ctx.guildId ?? ctx.id),
});

phoenix.commands.register({
  name: "hiddenchannels",
  description: "Lists the channels of this server you can't see",
  execute: () => void run(phoenix.here?.().guildId),
});
