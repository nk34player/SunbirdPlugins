// Port of Equicord's ForceOwnerCrown. Discord leaves out the owner's crown when a hoisted role
// has Administrator. Phoenix's own crown can't be switched on from a plugin, so this draws one as
// a member and message-header decoration, only in servers where Discord hides it.

const GOLD = 0xfff0b232;
const CROWN =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" ' +
  'd="M5 18h14l1.5-9-4.5 3.5L12 6l-4 6.5L3.5 9 5 18Zm0 2h14v1.5H5V20Z"/></svg>';
const ADMINISTRATOR = 1n << 3n;
const pad = (id: string) => id.padStart(20, "0");

/// Guild id to the owner Discord hides the crown of, or null when it shows its own.
const hiddenOwner = new Map<string, string | null>();
const loading = new Set<string>();
const removers: Phoenix.Remover[] = [];

function hidesCrown(rolesJson: string | null): boolean {
  try {
    const roles = JSON.parse(rolesJson ?? "[]") as { hoist?: boolean; permissions?: string }[];
    return roles.some((r) => r.hoist && (BigInt(r.permissions ?? "0") & ADMINISTRATOR) !== 0n);
  } catch {
    return false;
  }
}

function load(guildId: string) {
  if (loading.has(guildId)) return;
  loading.add(guildId);
  phoenix.stores
    .sql<{ owner: string | null; roles: string | null }>(
      "SELECT CAST(json_extract(v, '$.properties.owner_id') AS TEXT) AS owner, " +
        "json_extract(v, '$.roles') AS roles FROM guilds WHERE k = ?",
      pad(guildId),
    )
    .then(([row]) => {
      const owner = row?.owner && hidesCrown(row.roles) ? row.owner : null;
      hiddenOwner.set(guildId, owner);
      if (owner) for (const remover of removers) remover.update?.(owner);
    })
    .catch((error) => phoenix.log.warn("reading a server from the cache failed", error))
    .finally(() => loading.delete(guildId));
}

/// Render contexts carry no server on older runtimes, so fall back to the open one.
function render(ctx: { userId: string; guildId?: string | null }): Phoenix.Rendered {
  const guildId = ctx.guildId ?? phoenix.here?.().guildId;
  if (!guildId) return null;
  if (!hiddenOwner.has(guildId)) {
    load(guildId);
    return null;
  }
  if (hiddenOwner.get(guildId) !== ctx.userId) return null;
  return { text: "👑", color: GOLD, icons: [{ svg: CROWN, color: GOLD }] };
}

for (const add of [phoenix.ui.addMemberDecoration, phoenix.ui.addMessageHeaderDecoration]) {
  if (add) removers.push(add({ render }));
}
if (removers.length === 0) phoenix.log.warn("this runtime has no member or header decorations");

/// Ownership moves and role changes arrive as server and role updates: forget and redraw.
function forget(payload: unknown) {
  const p = payload as { id?: string; guild_id?: string } | null;
  const guildId = p?.guild_id ?? p?.id;
  if (!guildId) return;
  const before = hiddenOwner.get(guildId);
  hiddenOwner.delete(guildId);
  for (const remover of removers) before ? remover.update?.(before) : remover.update?.();
}
for (const name of ["guildUpdate", "guildRoleCreate", "guildRoleUpdate", "guildRoleDelete"]) {
  const sig = phoenix.gateway[name];
  if (sig) phoenix.on(sig, forget);
}

export {};
