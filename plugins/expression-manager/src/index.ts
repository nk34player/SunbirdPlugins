// Port of Equicord's ExpressionManager: clone emojis and stickers to a server you manage, and
// rename or delete a server's emojis. Equicord's picker context menu and "remove from frequently
// used" have no hook point in Phoenix, so cloning starts from the message menu and editing from
// /emoji.
import { basePermissions, bits, type Role } from "../../show-hidden-channels/src/perms.ts";
import { base64, emojiName, emojiRef, type Expression, expressionsIn, imageUrl, multipart } from "./expressions.ts";

const MANAGE_EXPRESSIONS = 1n << 30n;
const pad = (id: string) => id.padStart(20, "0");
const unpad = (k: string) => k.replace(/^0+/, "");

const parse = <T>(text: unknown, fallback: T): T => {
  try {
    return typeof text === "string" ? (JSON.parse(text) as T) : fallback;
  } catch {
    return fallback;
  }
};

/// Servers where you may add expressions, by name.
async function manageableGuilds(): Promise<{ id: string; name: string }[]> {
  const me = phoenix.here?.().userId;
  if (!me) throw new Error("Discord has not signed in yet");
  const guilds = await phoenix.stores.sql<{ k: string; name: string | null; owner: string | null; roles: string | null }>(
    "SELECT k, json_extract(v, '$.properties.name') AS name, CAST(json_extract(v, '$.properties.owner_id') AS TEXT) AS owner, " +
      "json_extract(v, '$.roles') AS roles FROM guilds",
  );
  const members = await phoenix.stores.sql<{ k: string; roles: string | null }>(
    "SELECT k, json_extract(v, '$.roles') AS roles FROM members WHERE k GLOB ?",
    `*:${pad(me)}`,
  );
  const myRoles = new Map(members.map((m) => [unpad(m.k.slice(0, 20)), parse<unknown[]>(m.roles, []).map(String)]));
  return guilds
    .map((g) => ({ ...g, id: unpad(g.k) }))
    .filter((g) => {
      const roles: Role[] = parse<{ id: unknown; permissions?: unknown }[]>(g.roles, []).map((r) => ({
        id: String(r.id), name: "", permissions: bits(r.permissions), position: 0,
      }));
      return (basePermissions(g.id, roles, myRoles.get(g.id) ?? [], g.owner === me) & MANAGE_EXPRESSIONS) !== 0n;
    })
    .map((g) => ({ id: g.id, name: g.name ?? g.id }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function refusal(res: Phoenix.FetchResponse): Promise<string> {
  try {
    return res.json<{ message?: string }>().message ?? `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

async function clone(e: Expression, guildId: string) {
  const url = imageUrl(e);
  if (!url) throw new Error("Lottie stickers can only be uploaded by partnered servers");
  const image = await phoenix.fetch(url);
  if (!image.ok) throw new Error(`could not download it (HTTP ${image.status})`);
  const data = image.bytes();
  const type = e.animated ? "image/gif" : "image/png";
  const res =
    e.kind === "emoji"
      ? await phoenix.discord.post(`/guilds/${guildId}/emojis`, {
          name: emojiName(e.name),
          image: `data:${type};base64,${base64(data)}`,
          roles: [],
        })
      : await phoenix.discord.request(`/guilds/${guildId}/stickers`, {
          method: "POST",
          headers: { "Content-Type": "multipart/form-data; boundary=SunbirdSticker" },
          body: multipart("SunbirdSticker", { name: e.name.slice(0, 30).padEnd(2, "_"), tags: e.name, description: "" }, {
            field: "file", name: `${e.id}.${e.animated ? "gif" : "png"}`, type, data,
          }),
        });
  if (!res.ok) throw new Error(await refusal(res));
}

async function startClone(message: Phoenix.Message) {
  const found = expressionsIn(message.content, message.sticker_items ?? message.stickers ?? []);
  const pick =
    found.length === 1
      ? 0
      : await phoenix.ui.choose({ title: "Clone which?", options: found.map((e) => `${e.kind === "emoji" ? ":" + e.name + ":" : e.name + " (sticker)"}`) });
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
  visible: (ctx) =>
    !!ctx.message && expressionsIn(ctx.message.content, ctx.message.sticker_items ?? ctx.message.stickers ?? []).length > 0,
  onPress(ctx) {
    if (!ctx.message) return;
    startClone(ctx.message).catch((error) => phoenix.ui.toast(`Clone failed: ${String(error instanceof Error ? error.message : error)}`));
  },
});

/// The emoji of the open server that `text` names.
async function findEmoji(guildId: string, text: string): Promise<Phoenix.Emoji> {
  const ref = emojiRef(text);
  const res = await phoenix.discord.get(`/guilds/${guildId}/emojis`);
  if (!res.ok) throw new Error(await refusal(res));
  const emoji = res.json<Phoenix.Emoji[]>().find((x) => (ref.id ? x.id === ref.id : x.name === ref.name));
  if (!emoji?.id) throw new Error(`this server has no emoji ${text}`);
  return emoji;
}

async function emojiCommand(sub: string, opts: Record<string, unknown>): Promise<string> {
  const guildId = phoenix.here?.().guildId;
  if (!guildId) return "Open a server first";
  const emoji = await findEmoji(guildId, String(opts.emoji ?? ""));
  if (sub === "rename") {
    const name = emojiName(String(opts.name ?? ""));
    const res = await phoenix.discord.patch(`/guilds/${guildId}/emojis/${emoji.id}`, { name });
    return res.ok ? `Renamed :${emoji.name}: to :${name}:` : `Discord refused: ${await refusal(res)}`;
  }
  const confirm = await phoenix.ui.choose({
    title: "Delete emoji",
    message: `Delete :${emoji.name}: from this server? This can't be undone.`,
    options: [{ label: "Delete", danger: true }, "Cancel"],
  });
  if (confirm !== 0) return "Kept it";
  const res = await phoenix.discord.delete(`/guilds/${guildId}/emojis/${emoji.id}`);
  return res.ok ? `Deleted :${emoji.name}:` : `Discord refused: ${await refusal(res)}`;
}

const EMOJI_OPTION: Phoenix.CommandOption = { name: "emoji", description: "The emoji, its name or id", required: true };

phoenix.commands.register({
  name: "emoji",
  description: "Renames or deletes an emoji of the open server",
  subcommands: [
    { name: "rename", description: "Renames an emoji", options: [EMOJI_OPTION, { name: "name", description: "The new name", required: true }] },
    { name: "delete", description: "Deletes an emoji", options: [EMOJI_OPTION] },
  ],
  execute(_args, ctx) {
    emojiCommand(ctx.subcommand?.at(-1) ?? "", ctx.options ?? {})
      .then((text) => ctx.reply(text))
      .catch((error) => ctx.reply(String(error instanceof Error ? error.message : error)));
  },
});
