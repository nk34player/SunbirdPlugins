// Discord's documented permission math (topics/permissions#permission-overwrites).

export const VIEW_CHANNEL = 1n << 10n;
export const ADMINISTRATOR = 1n << 3n;
const ALL = (1n << 64n) - 1n;
const ROLE = 0;
const MEMBER = 1;

export interface Role {
  id: string;
  name: string;
  permissions: bigint;
  position: number;
}

export interface Overwrite {
  id: string;
  type: number;
  allow: bigint;
  deny: bigint;
}

export const bits = (value: unknown): bigint => {
  try {
    return BigInt(typeof value === "string" || typeof value === "number" ? value : 0);
  } catch {
    return 0n;
  }
};

/// Server-wide permissions of a member holding `roles`, `guildId` being the @everyone role.
export function basePermissions(guildId: string, guildRoles: Role[], roles: string[], owner: boolean): bigint {
  if (owner) return ALL;
  let mask = guildRoles.find((r) => r.id === guildId)?.permissions ?? 0n;
  for (const r of guildRoles) if (roles.includes(r.id)) mask |= r.permissions;
  return mask & ADMINISTRATOR ? ALL : mask;
}

/// Permissions in a channel: the @everyone overwrite, then role overwrites together, then the
/// member's own.
export function channelPermissions(
  base: bigint,
  overwrites: Overwrite[],
  guildId: string,
  roles: string[],
  userId: string | null,
): bigint {
  if (base & ADMINISTRATOR) return ALL;
  let mask = base;
  const everyone = overwrites.find((o) => o.type === ROLE && o.id === guildId);
  if (everyone) mask = (mask & ~everyone.deny) | everyone.allow;
  let allow = 0n;
  let deny = 0n;
  for (const o of overwrites) {
    if (o.type === ROLE && o.id !== guildId && roles.includes(o.id)) {
      allow |= o.allow;
      deny |= o.deny;
    }
  }
  mask = (mask & ~deny) | allow;
  const own = userId ? overwrites.find((o) => o.type === MEMBER && o.id === userId) : undefined;
  if (own) mask = (mask & ~own.deny) | own.allow;
  return mask;
}

/// What a channel shown locked may do: be listed and opened, never written to or joined.
const LOCKED_DENY =
  (1n << 6n) | // ADD_REACTIONS
  (1n << 11n) | // SEND_MESSAGES
  (1n << 20n) | // CONNECT
  (1n << 21n) | // SPEAK
  (1n << 35n) | // CREATE_PUBLIC_THREADS
  (1n << 36n) | // CREATE_PRIVATE_THREADS
  (1n << 38n); // SEND_MESSAGES_IN_THREADS

export interface RawOverwrite {
  id: string;
  type: number;
  allow: string;
  deny: string;
}

/// `overwrites` with a member overwrite for `userId` that lets the channel be listed but not
/// used, merged into any the member already has.
export function lockedView(overwrites: RawOverwrite[], userId: string): RawOverwrite[] {
  const own = overwrites.find((o) => o.type === 1 && o.id === userId);
  const rest = overwrites.filter((o) => o !== own);
  const allow = (bits(own?.allow) | VIEW_CHANNEL) & ~LOCKED_DENY;
  const deny = (bits(own?.deny) | LOCKED_DENY) & ~VIEW_CHANNEL;
  return [...rest, { id: userId, type: 1, allow: allow.toString(), deny: deny.toString() }];
}

/// `overwrites` without the one `lockedView` added for `userId`, or null when it holds none.
/// Recognizes a copy from the cache alone, whatever the plugin remembered. shortcut: a member
/// overwrite the user already had is merged into ours and comes back without it; Discord's next
/// update of that channel restores it.
export function withoutLockedView(overwrites: RawOverwrite[], userId: string): RawOverwrite[] | null {
  const ours = overwrites.find(
    (o) => o.type === 1 && o.id === userId && (bits(o.allow) & VIEW_CHANNEL) !== 0n && (bits(o.deny) & LOCKED_DENY) === LOCKED_DENY,
  );
  return ours ? overwrites.filter((o) => o !== ours) : null;
}

/// Roles that can see a channel holding only themselves besides @everyone, highest first, and the
/// members an overwrite lets in.
export function viewers(guildId: string, guildRoles: Role[], overwrites: Overwrite[]) {
  const roles = guildRoles
    .filter((r) => r.id !== guildId)
    .filter((r) => {
      const base = basePermissions(guildId, guildRoles, [r.id], false);
      return (channelPermissions(base, overwrites, guildId, [r.id], null) & VIEW_CHANNEL) !== 0n;
    })
    .sort((a, b) => b.position - a.position);
  const members = overwrites.filter((o) => o.type === MEMBER && o.allow & VIEW_CHANNEL).map((o) => o.id);
  return { roles, members };
}
