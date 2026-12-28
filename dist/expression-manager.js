// @description Clones emojis and stickers from messages to your servers, and renames or deletes emojis with /emoji
// @version 0.1.0
// @author Ven, Nuckyz, scattagain, sadan (Equicord ExpressionManager), Sunbird port
// @permissions gateway discord http
"use strict";
(() => {
  // plugins/show-hidden-channels/src/perms.ts
  var VIEW_CHANNEL = 1n << 10n;
  var ADMINISTRATOR = 1n << 3n;
  var ALL = (1n << 64n) - 1n;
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
  var LOCKED_DENY = 1n << 6n | // ADD_REACTIONS
  1n << 11n | // SEND_MESSAGES
  1n << 20n | // CONNECT
  1n << 21n | // SPEAK
  1n << 35n | // CREATE_PUBLIC_THREADS
  1n << 36n | // CREATE_PRIVATE_THREADS
  1n << 38n;

  // plugins/download-all-attachments/src/zip.ts
  var CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();
  function utf8(text) {
    const out = [];
    for (const ch of text) {
      let cp = ch.codePointAt(0);
      if (cp < 128) out.push(cp);
      else if (cp < 2048) out.push(192 | cp >> 6, 128 | cp & 63);
      else if (cp < 65536) out.push(224 | cp >> 12, 128 | cp >> 6 & 63, 128 | cp & 63);
      else out.push(240 | cp >> 18, 128 | cp >> 12 & 63, 128 | cp >> 6 & 63, 128 | cp & 63);
    }
    return Uint8Array.from(out);
  }

  // plugins/expression-manager/src/expressions.ts
  var CUSTOM_EMOJI = /<(a?):(\w{2,32}):(\d{17,20})>/g;
  function expressionsIn(content, stickers = []) {
    const seen = /* @__PURE__ */ new Set();
    const out = [];
    for (const [, a, name, id] of content.matchAll(CUSTOM_EMOJI)) {
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ kind: "emoji", id, name, animated: a === "a" });
    }
    for (const s of stickers) out.push({ kind: "sticker", id: s.id, name: s.name, animated: s.format_type === 4, format: s.format_type });
    return out;
  }
  function imageUrl(e) {
    if (e.kind === "emoji") return `https://cdn.discordapp.com/emojis/${e.id}.${e.animated ? "gif" : "png"}?size=128&quality=lossless`;
    if (e.format === 3) return null;
    return `https://media.discordapp.net/stickers/${e.id}.${e.format === 4 ? "gif" : "png"}`;
  }
  function emojiRef(text) {
    const t = text.trim().replace(/^:|:$/g, "");
    const m = /^<a?:(\w+):(\d+)>$/.exec(text.trim());
    if (m) return { id: m[2], name: m[1] };
    return /^\d{17,20}$/.test(t) ? { id: t } : { name: t };
  }
  var emojiName = (name) => name.replace(/[^\w]/g, "_").slice(0, 32).padEnd(2, "_");
  var B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  function base64(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i += 3) {
      const n = bytes[i] << 16 | (bytes[i + 1] ?? 0) << 8 | (bytes[i + 2] ?? 0);
      out += B64[n >> 18] + B64[n >> 12 & 63];
      out += i + 1 < bytes.length ? B64[n >> 6 & 63] : "=";
      out += i + 2 < bytes.length ? B64[n & 63] : "=";
    }
    return out;
  }
  function multipart(boundary, fields, file) {
    const parts = [];
    for (const [k, v] of Object.entries(fields)) {
      parts.push(utf8(`--${boundary}\r
Content-Disposition: form-data; name="${k}"\r
\r
${v}\r
`));
    }
    parts.push(utf8(`--${boundary}\r
Content-Disposition: form-data; name="${file.field}"; filename="${file.name}"\r
Content-Type: ${file.type}\r
\r
`));
    parts.push(file.data, utf8(`\r
--${boundary}--\r
`));
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }

  // plugins/expression-manager/src/index.ts
  var MANAGE_EXPRESSIONS = 1n << 30n;
  var pad = (id) => id.padStart(20, "0");
  var unpad = (k) => k.replace(/^0+/, "");
  var parse = (text, fallback) => {
    try {
      return typeof text === "string" ? JSON.parse(text) : fallback;
    } catch {
      return fallback;
    }
  };
  async function manageableGuilds() {
    const me = phoenix.here?.().userId;
    if (!me) throw new Error("Discord has not signed in yet");
    const guilds = await phoenix.stores.sql(
      "SELECT k, json_extract(v, '$.properties.name') AS name, CAST(json_extract(v, '$.properties.owner_id') AS TEXT) AS owner, json_extract(v, '$.roles') AS roles FROM guilds"
    );
    const members = await phoenix.stores.sql(
      "SELECT k, json_extract(v, '$.roles') AS roles FROM members WHERE k GLOB ?",
      `*:${pad(me)}`
    );
    const myRoles = new Map(members.map((m) => [unpad(m.k.slice(0, 20)), parse(m.roles, []).map(String)]));
    return guilds.map((g) => ({ ...g, id: unpad(g.k) })).filter((g) => {
      const roles = parse(g.roles, []).map((r) => ({
        id: String(r.id),
        name: "",
        permissions: bits(r.permissions),
        position: 0
      }));
      return (basePermissions(g.id, roles, myRoles.get(g.id) ?? [], g.owner === me) & MANAGE_EXPRESSIONS) !== 0n;
    }).map((g) => ({ id: g.id, name: g.name ?? g.id })).sort((a, b) => a.name.localeCompare(b.name));
  }
  async function refusal(res) {
    try {
      return res.json().message ?? `HTTP ${res.status}`;
    } catch {
      return `HTTP ${res.status}`;
    }
  }
  async function clone(e, guildId) {
    const url = imageUrl(e);
    if (!url) throw new Error("Lottie stickers can only be uploaded by partnered servers");
    const image = await phoenix.fetch(url);
    if (!image.ok) throw new Error(`could not download it (HTTP ${image.status})`);
    const data = image.bytes();
    const type = e.animated ? "image/gif" : "image/png";
    const res = e.kind === "emoji" ? await phoenix.discord.post(`/guilds/${guildId}/emojis`, {
      name: emojiName(e.name),
      image: `data:${type};base64,${base64(data)}`,
      roles: []
    }) : await phoenix.discord.request(`/guilds/${guildId}/stickers`, {
      method: "POST",
      headers: { "Content-Type": "multipart/form-data; boundary=SunbirdSticker" },
      body: multipart("SunbirdSticker", { name: e.name.slice(0, 30).padEnd(2, "_"), tags: e.name, description: "" }, {
        field: "file",
        name: `${e.id}.${e.animated ? "gif" : "png"}`,
        type,
        data
      })
    });
    if (!res.ok) throw new Error(await refusal(res));
  }
  async function startClone(message) {
    const found = expressionsIn(message.content, message.sticker_items ?? message.stickers ?? []);
    const pick = found.length === 1 ? 0 : await phoenix.ui.choose({ title: "Clone which?", options: found.map((e2) => `${e2.kind === "emoji" ? ":" + e2.name + ":" : e2.name + " (sticker)"}`) });
    const e = found[pick];
    if (!e) return;
    const guilds = await manageableGuilds();
    if (guilds.length === 0) return phoenix.ui.toast("You can't add expressions to any of your servers");
    const g = guilds[await phoenix.ui.choose({ title: `Clone ${e.name} to`, options: guilds.map((x) => x.name) })];
    if (!g) return;
    await clone(e, g.id);
    phoenix.ui.toast(`Cloned ${e.name} to ${g.name}`);
  }
  phoenix.ui.addMessageAction({
    label: "Clone Emoji or Sticker",
    visible: (ctx) => !!ctx.message && expressionsIn(ctx.message.content, ctx.message.sticker_items ?? ctx.message.stickers ?? []).length > 0,
    onPress(ctx) {
      if (!ctx.message) return;
      startClone(ctx.message).catch((error) => phoenix.ui.toast(`Clone failed: ${String(error instanceof Error ? error.message : error)}`));
    }
  });
  async function findEmoji(guildId, text) {
    const ref = emojiRef(text);
    const res = await phoenix.discord.get(`/guilds/${guildId}/emojis`);
    if (!res.ok) throw new Error(await refusal(res));
    const emoji = res.json().find((x) => ref.id ? x.id === ref.id : x.name === ref.name);
    if (!emoji?.id) throw new Error(`this server has no emoji ${text}`);
    return emoji;
  }
  async function emojiCommand(sub, opts) {
    const guildId = phoenix.here?.().guildId;
    if (!guildId) return "Open a server first";
    const emoji = await findEmoji(guildId, String(opts.emoji ?? ""));
    if (sub === "rename") {
      const name = emojiName(String(opts.name ?? ""));
      const res2 = await phoenix.discord.patch(`/guilds/${guildId}/emojis/${emoji.id}`, { name });
      return res2.ok ? `Renamed :${emoji.name}: to :${name}:` : `Discord refused: ${await refusal(res2)}`;
    }
    const confirm = await phoenix.ui.choose({
      title: "Delete emoji",
      message: `Delete :${emoji.name}: from this server? This can't be undone.`,
      options: [{ label: "Delete", danger: true }, "Cancel"]
    });
    if (confirm !== 0) return "Kept it";
    const res = await phoenix.discord.delete(`/guilds/${guildId}/emojis/${emoji.id}`);
    return res.ok ? `Deleted :${emoji.name}:` : `Discord refused: ${await refusal(res)}`;
  }
  var EMOJI_OPTION = { name: "emoji", description: "The emoji, its name or id", required: true };
  phoenix.commands.register({
    name: "emoji",
    description: "Renames or deletes an emoji of the open server",
    subcommands: [
      { name: "rename", description: "Renames an emoji", options: [EMOJI_OPTION, { name: "name", description: "The new name", required: true }] },
      { name: "delete", description: "Deletes an emoji", options: [EMOJI_OPTION] }
    ],
    execute(_args, ctx) {
      emojiCommand(ctx.subcommand?.at(-1) ?? "", ctx.options ?? {}).then((text) => ctx.reply(text)).catch((error) => ctx.reply(String(error instanceof Error ? error.message : error)));
    }
  });
})();
