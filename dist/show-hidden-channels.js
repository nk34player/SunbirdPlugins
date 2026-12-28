// @description Shows channels you can't see as locked channels in the list, with who can see them and who is in hidden voice channels
// @version 0.4.2
// @author BigDuck, AverageReactEnjoyer, D3SOX, Ven, Nuckyz, Nickyux, Rini, Oggetto (Equicord ShowHiddenChannels), Sunbird port
// @permissions gateway discord gateway-send
"use strict";
(() => {
  // plugins/show-hidden-channels/src/perms.ts
  var VIEW_CHANNEL = 1n << 10n;
  var ADMINISTRATOR = 1n << 3n;
  var ALL = (1n << 64n) - 1n;
  var ROLE = 0;
  var MEMBER = 1;
  var bits = (value) => {
    try {
      return BigInt(typeof value === "string" || typeof value === "number" ? value : 0);
    } catch {
      return 0n;
    }
  };
  function basePermissions(guildId, guildRoles, roles, owner) {
    if (owner) return ALL;
    let mask = guildRoles.find((r) => r.id === guildId)?.permissions ?? 0n;
    for (const r of guildRoles) if (roles.includes(r.id)) mask |= r.permissions;
    return mask & ADMINISTRATOR ? ALL : mask;
  }
  function channelPermissions(base, overwrites, guildId, roles, userId) {
    if (base & ADMINISTRATOR) return ALL;
    let mask = base;
    const everyone = overwrites.find((o) => o.type === ROLE && o.id === guildId);
    if (everyone) mask = mask & ~everyone.deny | everyone.allow;
    let allow = 0n;
    let deny = 0n;
    for (const o of overwrites) {
      if (o.type === ROLE && o.id !== guildId && roles.includes(o.id)) {
        allow |= o.allow;
        deny |= o.deny;
      }
    }
    mask = mask & ~deny | allow;
    const own = userId ? overwrites.find((o) => o.type === MEMBER && o.id === userId) : void 0;
    if (own) mask = mask & ~own.deny | own.allow;
    return mask;
  }
  var LOCKED_DENY = 1n << 6n | // ADD_REACTIONS
  1n << 11n | // SEND_MESSAGES
  1n << 20n | // CONNECT
  1n << 21n | // SPEAK
  1n << 35n | // CREATE_PUBLIC_THREADS
  1n << 36n | // CREATE_PRIVATE_THREADS
  1n << 38n;
  function lockedView(overwrites, userId) {
    const own = overwrites.find((o) => o.type === 1 && o.id === userId);
    const rest = overwrites.filter((o) => o !== own);
    const allow = (bits(own?.allow) | VIEW_CHANNEL) & ~LOCKED_DENY;
    const deny = (bits(own?.deny) | LOCKED_DENY) & ~VIEW_CHANNEL;
    return [...rest, { id: userId, type: 1, allow: allow.toString(), deny: deny.toString() }];
  }
  function withoutLockedView(overwrites, userId) {
    const ours = overwrites.find(
      (o) => o.type === 1 && o.id === userId && (bits(o.allow) & VIEW_CHANNEL) !== 0n && (bits(o.deny) & LOCKED_DENY) === LOCKED_DENY
    );
    return ours ? overwrites.filter((o) => o !== ours) : null;
  }
  function viewers(guildId, guildRoles, overwrites) {
    const roles = guildRoles.filter((r) => r.id !== guildId).filter((r) => {
      const base = basePermissions(guildId, guildRoles, [r.id], false);
      return (channelPermissions(base, overwrites, guildId, [r.id], null) & VIEW_CHANNEL) !== 0n;
    }).sort((a, b) => b.position - a.position);
    const members = overwrites.filter((o) => o.type === MEMBER && o.allow & VIEW_CHANNEL).map((o) => o.id);
    return { roles, members };
  }

  // plugins/show-hidden-channels/src/voice.ts
  var VOICE_EVENTS = [
    "voiceStateUpdate",
    "voiceStateUpdateBatch",
    "readySupplemental",
    "guildCreate",
    "guildDelete",
    "passiveUpdateV2",
    "callCreate",
    "callDelete"
  ];
  var isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
  var idOf = (v) => typeof v === "string" || typeof v === "number" ? String(v) : null;
  var list = (v) => Array.isArray(v) ? v : [];
  var VoiceIndex = class {
    calls = /* @__PURE__ */ new Map();
    /// Channel to its users, so counts never scan every call.
    users = /* @__PURE__ */ new Map();
    changed;
    /// `changed` runs for each channel a user joined or left.
    constructor(changed = () => {
    }) {
      this.changed = changed;
    }
    usersIn(channel) {
      return [...this.users.get(channel) ?? []];
    }
    track(user, call) {
      const before = this.calls.get(user);
      if (before?.channel === call?.channel) return;
      if (before) {
        const set = this.users.get(before.channel);
        set?.delete(user);
        if (set?.size === 0) this.users.delete(before.channel);
        this.calls.delete(user);
        this.changed(before.guild, before.channel);
      }
      if (call) {
        this.calls.set(user, call);
        let set = this.users.get(call.channel);
        if (!set) this.users.set(call.channel, set = /* @__PURE__ */ new Set());
        set.add(user);
        this.changed(call.guild, call.channel);
      }
    }
    end(ended) {
      for (const [user, call] of [...this.calls]) if (ended(call)) this.track(user, void 0);
    }
    /// Voice states wherever a payload carries them: a bare state, a `voice_states` list, a list
    /// of either, or a `guilds` list of those.
    read(json, guild) {
      if (Array.isArray(json)) {
        for (const item of json) this.read(item, guild);
        return;
      }
      if (!isObject(json)) return;
      const here = idOf(json.guild_id) ?? idOf(json.id) ?? guild;
      const user = idOf(json.user_id);
      if (user) {
        const channel = idOf(json.channel_id);
        this.track(user, channel ? { guild: here, channel } : void 0);
      }
      if (json.voice_states) this.read(json.voice_states, here);
      if (json.guilds) this.read(json.guilds, null);
    }
    handle(event, payload) {
      const json = isObject(payload) ? payload : {};
      switch (event) {
        case "readySupplemental":
          this.end((c) => c.guild !== null);
          this.read(payload, null);
          return;
        case "passiveUpdateV2": {
          const guild = idOf(json.guild_id);
          if (!guild) return;
          for (const state of list(json.updated_voice_states)) {
            if (!isObject(state)) continue;
            const user = idOf(state.user_id);
            const channel = idOf(state.channel_id);
            if (user) this.track(user, channel ? { guild, channel } : void 0);
          }
          for (const removed of list(json.removed_voice_states)) {
            const user = idOf(removed);
            if (user && this.calls.get(user)?.guild === guild) this.track(user, void 0);
          }
          return;
        }
        // An outage marks a server or call unavailable while it lasts: keep its calls then.
        case "guildDelete": {
          const guild = idOf(json.id);
          if (json.unavailable !== true && guild) this.end((c) => c.guild === guild);
          return;
        }
        case "callDelete": {
          const channel = idOf(json.channel_id);
          if (json.unavailable !== true && channel) this.end((c) => c.channel === channel);
          return;
        }
        default:
          this.read(payload, null);
      }
    }
  };
  var VOICE_TYPES = /* @__PURE__ */ new Set([2, 13]);
  function filterHidden(hidden, filter, usersIn) {
    if (filter === "all") return hidden;
    const kept = new Set(hidden.filter((c) => VOICE_TYPES.has(c.type) && (filter === "voice" || usersIn(c.id).length > 0)));
    const parents = new Set([...kept].map((c) => c.parent_id).filter(Boolean));
    return hidden.filter((c) => kept.has(c) || c.type === 4 && parents.has(c.id));
  }

  // plugins/show-hidden-channels/src/index.ts
  var pad = (id) => id.padStart(20, "0");
  var unpad = (k) => k.replace(/^0+/, "") || "0";
  var TYPES = {
    0: "Text",
    2: "Voice",
    4: "Category",
    5: "Announcement",
    13: "Stage",
    15: "Forum",
    16: "Media"
  };
  var GREY = 4286612622;
  var OBFUSCATED = 1 << 17;
  var shownName = (c) => !c.name || /^_+hidden_+$/i.test(c.name) ? "No Access" : c.name;
  var LOCK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M17 9V7a5 5 0 0 0-10 0v2a3 3 0 0 0-3 3v7a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-7a3 3 0 0 0-3-3Zm-8-2a3 3 0 1 1 6 0v2H9V7Z"/></svg>';
  var settings = phoenix.settings.define({
    inList: {
      type: "switch",
      title: "Show hidden channels in the channel list",
      description: "Locked, so they can be opened to see their details but not used",
      default: true,
      onChange: (on) => void (on ? unlockAll() : relockAll())
    },
    channelFilter: {
      type: "select",
      title: "Which hidden channels to show",
      description: "Discord hides the names of most hidden channels, but voice channels still tell who is connected",
      options: [
        { value: "all", label: "All hidden channels" },
        { value: "voice", label: "Only voice and stage channels" },
        { value: "voiceWithUsers", label: "Only voice and stage channels with users connected" }
      ],
      default: "all",
      onChange: () => {
        void unlockAll();
      }
    }
  });
  var voice = new VoiceIndex((guild, channel) => voiceChanged(guild, channel));
  var hiddenVoice = /* @__PURE__ */ new Set();
  var errorText = (error) => error instanceof Error ? error.message : String(error);
  var parse = (text, fallback) => {
    try {
      return typeof text === "string" ? JSON.parse(text) : fallback;
    } catch {
      return fallback;
    }
  };
  var originals = new Map(Object.entries(phoenix.storage.get("originals") ?? {}));
  var save = () => phoenix.storage.set("originals", Object.fromEntries(originals));
  var channelUpdate = phoenix.gateway.channelUpdate;
  var decoration;
  async function myId() {
    const fromHere = phoenix.here?.().userId;
    if (fromHere) return fromHere;
    const [row] = await phoenix.stores.sql(
      "SELECT CAST(json_extract(v, '$.id') AS TEXT) AS id FROM meta WHERE k = 'me'"
    );
    return row?.id ?? null;
  }
  async function hiddenChannels(guildId) {
    const me = await myId();
    const [guild] = await phoenix.stores.sql(
      "SELECT json_extract(v, '$.properties.name') AS name, CAST(json_extract(v, '$.properties.owner_id') AS TEXT) AS owner, json_extract(v, '$.roles') AS roles FROM guilds WHERE k = ?",
      pad(guildId)
    );
    if (!guild) throw new Error("this server is not in Phoenix's cache yet");
    const roles = parse(guild.roles, []).map(
      (r) => ({ id: String(r.id), name: r.name ?? "?", permissions: bits(r.permissions), position: r.position ?? 0 })
    );
    const [member] = me ? await phoenix.stores.sql(
      "SELECT json_extract(v, '$.roles') AS roles FROM members WHERE k = ?",
      `${pad(guildId)}:${pad(me)}`
    ) : [];
    const myRoles = parse(member?.roles, []).map(String);
    const base = basePermissions(guildId, roles, myRoles, guild.owner !== null && guild.owner === me);
    const rows = await phoenix.stores.sql(
      "SELECT CAST(v AS TEXT) AS v FROM channels WHERE k GLOB ?",
      `${pad(guildId)}:*`
    );
    const original = (c) => {
      const known = originals.get(c.id);
      if (known) return known;
      const stripped = me ? withoutLockedView(c.permission_overwrites ?? [], me) : null;
      if (!stripped) return c;
      const placeholder = c.name === "No Access";
      return {
        ...c,
        name: placeholder ? "___hidden___" : c.name,
        flags: placeholder ? (c.flags ?? 0) | OBFUSCATED : c.flags,
        permission_overwrites: stripped
      };
    };
    const channels = rows.map((r) => parse(r.v, null)).filter((c) => c !== null).map(original);
    const names = new Map(channels.map((c) => [c.id, c.name ?? "?"]));
    const overwritesOf = (c) => (c.permission_overwrites ?? []).map((o) => ({ id: o.id, type: o.type, allow: bits(o.allow), deny: bits(o.deny) }));
    const hidden = channels.filter((c) => (channelPermissions(base, overwritesOf(c), guildId, myRoles, me) & VIEW_CHANNEL) === 0n).sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    return { me, name: guild.name ?? "this server", roles, hidden, names, overwritesOf };
  }
  async function unlockGuild(guildId, persist = true) {
    if (!settings.inList || !channelUpdate) return 0;
    const info = await hiddenChannels(guildId);
    const { me } = info;
    if (!me) return 0;
    for (const c of info.hidden) if (VOICE_TYPES.has(c.type)) hiddenVoice.add(c.id);
    const hidden = filterHidden(info.hidden, settings.channelFilter, (id) => voice.usersIn(id));
    const ids = new Set(hidden.map((c) => c.id));
    for (const [id, c] of originals) {
      if (c.guild_id === guildId && !ids.has(id)) {
        phoenix.enqueue(channelUpdate, c);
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
        permission_overwrites: lockedView(c.permission_overwrites ?? [], me)
      });
    }
    if (persist) save();
    decoration?.update?.();
    return hidden.length;
  }
  var pending = /* @__PURE__ */ new Set();
  var unlockOne = (guildId) => {
    if (!guildId || pending.has(guildId)) return;
    pending.add(guildId);
    phoenix.sleep(500).then(() => {
      pending.delete(guildId);
      return unlockGuild(guildId);
    }).catch((error) => phoenix.log.warn(`re-locking failed: ${errorText(error)}`));
  };
  async function unlockAll() {
    if (!settings.inList) return;
    if (!channelUpdate) return phoenix.log.warn("this Discord build has no CHANNEL_UPDATE to show hidden channels with");
    const guilds = await phoenix.stores.sql("SELECT k FROM guilds");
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
    if (channelUpdate) for (const c of originals.values()) phoenix.enqueue(channelUpdate, c);
    originals.clear();
    save();
    decoration?.update?.();
  }
  decoration = phoenix.ui.addChannelDecoration?.({
    side: "leading",
    render: ({ channelId }) => originals.has(channelId) ? { text: "\u{1F512}", color: GREY, icons: [{ svg: LOCK, color: GREY }] } : null
  });
  var voiceCount = phoenix.ui.addChannelDecoration?.({
    side: "end",
    render: ({ channelId }) => {
      const c = originals.get(channelId);
      const n = c && VOICE_TYPES.has(c.type) ? voice.usersIn(channelId).length : 0;
      return n ? { text: `\u{1F50A} ${n}`, color: GREY } : null;
    }
  });
  function voiceChanged(guildId, channel) {
    if (!hiddenVoice.has(channel)) return;
    decoration?.update?.(channel);
    voiceCount?.update?.(channel);
    if (settings.channelFilter === "voiceWithUsers" && voice.usersIn(channel).length <= 1) unlockOne(guildId ?? void 0);
  }
  for (const event of VOICE_EVENTS) {
    const sig = phoenix.gateway[event];
    if (sig) phoenix.on(sig, (payload) => voice.handle(event, payload));
  }
  for (const name of ["channelCreate", "channelUpdate"]) {
    const sig = phoenix.gateway[name];
    if (sig) {
      phoenix.on(sig, (payload) => {
        const c = payload;
        if (c.id) originals.delete(c.id);
        unlockOne(c.guild_id);
      });
    }
  }
  for (const name of ["guildCreate", "guildUpdate", "guildRoleCreate", "guildRoleUpdate", "guildRoleDelete", "guildMemberUpdate"]) {
    const sig = phoenix.gateway[name];
    if (sig) {
      phoenix.on(sig, (payload) => {
        const p = payload;
        const guildId = name === "guildCreate" || name === "guildUpdate" ? p.id : p.guild_id;
        unlockOne(guildId);
      });
    }
  }
  phoenix.on(phoenix.gateway.ready, () => {
    void phoenix.sleep(3e3).then(unlockAll).catch((error) => phoenix.log.warn(`showing hidden channels failed: ${errorText(error)}`));
  });
  phoenix.onUnload(relockAll);
  void unlockAll().catch((error) => phoenix.log.warn(`showing hidden channels failed: ${errorText(error)}`));
  async function userNames(ids) {
    if (ids.length === 0) return [];
    const rows = await phoenix.stores.sql(
      `SELECT k, coalesce(json_extract(v, '$.global_name'), json_extract(v, '$.username')) AS name FROM users WHERE k IN (${ids.map(() => "?").join(",")})`,
      ...ids.map(pad)
    );
    const byId = new Map(rows.map((r) => [unpad(r.k), r.name]));
    return ids.map((id) => byId.get(id) ?? id);
  }
  async function section(c, info, guildId) {
    const who = viewers(guildId, info.roles, info.overwritesOf(c));
    const connected = VOICE_TYPES.has(c.type) ? await userNames(voice.usersIn(c.id)) : [];
    const lines = [
      `${TYPES[c.type] ?? `Type ${c.type}`}${c.nsfw ? " \xB7 NSFW" : ""}${c.parent_id ? ` \xB7 in ${info.names.get(c.parent_id) ?? "?"}` : ""}`,
      c.topic ? `Topic: ${c.topic}` : "",
      `Can see it: ${[
        ...who.roles.map((r) => `@${r.name}`),
        ...who.members.length ? [`${who.members.length} member(s) by name`] : []
      ].join(", ") || "unknown"}`,
      VOICE_TYPES.has(c.type) ? `Connected (${connected.length}): ${connected.join(", ") || "no one"}` : ""
    ];
    return { type: "text", title: `${c.type === 4 ? "" : "#"}${shownName(c)}`, text: lines.filter(Boolean).join("\n") };
  }
  async function showAll(guildId) {
    const info = await hiddenChannels(guildId);
    if (info.hidden.length === 0) return phoenix.ui.toast(`No hidden channels in ${info.name}`);
    phoenix.ui.openPage({
      title: `Hidden channels in ${info.name} (${info.hidden.length})`,
      sections: await Promise.all(info.hidden.map((c) => section(c, info, guildId)))
    });
  }
  var lastShown = { id: "", at: 0 };
  async function showOne(channelId) {
    if (lastShown.id === channelId && Date.now() - lastShown.at < 3e3) return;
    lastShown = { id: channelId, at: Date.now() };
    const guildId = originals.get(channelId)?.guild_id;
    if (!guildId) return;
    const info = await hiddenChannels(guildId);
    const c = info.hidden.find((x) => x.id === channelId);
    if (c) phoenix.ui.openPage({ title: "You can't see this channel", sections: [await section(c, info, guildId)] });
  }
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
  var run = (guildId) => {
    if (!guildId) return phoenix.ui.toast("Open a server first");
    showAll(guildId).catch((error) => {
      phoenix.log.warn(`listing hidden channels failed: ${errorText(error)}`);
      phoenix.ui.toast(`Could not list hidden channels: ${errorText(error)}`);
    });
  };
  phoenix.ui.addMenuAction?.({
    target: "guild",
    label: "Hidden Channels",
    onPress: (ctx) => run(ctx.guildId ?? ctx.id)
  });
  phoenix.commands.register({
    name: "hiddenchannels",
    description: "Lists the channels of this server you can't see",
    execute: () => void run(phoenix.here?.().guildId)
  });
})();
