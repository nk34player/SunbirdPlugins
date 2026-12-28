// Who is in which voice channel, from every gateway event that carries voice states, after
// Sunbird's voice-indicator: VOICE_STATE_UPDATE and its batch, READY_SUPPLEMENTAL (every server's
// calls at login), GUILD_CREATE / GUILD_DELETE, PASSIVE_UPDATE_V2 (servers not open, as deltas)
// and CALL_CREATE / CALL_DELETE. Discord sends these for channels you can't see too.

/// The gateway events `VoiceIndex.handle` reads, as `phoenix.gateway` names them.
export const VOICE_EVENTS = [
  "voiceStateUpdate",
  "voiceStateUpdateBatch",
  "readySupplemental",
  "guildCreate",
  "guildDelete",
  "passiveUpdateV2",
  "callCreate",
  "callDelete",
] as const;
export type VoiceEvent = (typeof VOICE_EVENTS)[number];

interface Call {
  guild: string | null;
  channel: string;
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const idOf = (v: unknown): string | null => (typeof v === "string" || typeof v === "number" ? String(v) : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export class VoiceIndex {
  private calls = new Map<string, Call>();
  /// Channel to its users, so counts never scan every call.
  private users = new Map<string, Set<string>>();
  private changed: (guild: string | null, channel: string) => void;

  /// `changed` runs for each channel a user joined or left.
  constructor(changed: (guild: string | null, channel: string) => void = () => {}) {
    this.changed = changed;
  }

  usersIn(channel: string): string[] {
    return [...(this.users.get(channel) ?? [])];
  }

  private track(user: string, call: Call | undefined) {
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
      if (!set) this.users.set(call.channel, (set = new Set()));
      set.add(user);
      this.changed(call.guild, call.channel);
    }
  }

  private end(ended: (call: Call) => boolean) {
    for (const [user, call] of [...this.calls]) if (ended(call)) this.track(user, undefined);
  }

  /// Voice states wherever a payload carries them: a bare state, a `voice_states` list, a list
  /// of either, or a `guilds` list of those.
  private read(json: unknown, guild: string | null) {
    if (Array.isArray(json)) {
      for (const item of json) this.read(item, guild);
      return;
    }
    if (!isObject(json)) return;
    const here = idOf(json.guild_id) ?? idOf(json.id) ?? guild;
    const user = idOf(json.user_id);
    if (user) {
      const channel = idOf(json.channel_id);
      this.track(user, channel ? { guild: here, channel } : undefined);
    }
    if (json.voice_states) this.read(json.voice_states, here);
    if (json.guilds) this.read(json.guilds, null);
  }

  handle(event: VoiceEvent, payload: unknown) {
    const json = isObject(payload) ? payload : {};
    switch (event) {
      case "readySupplemental":
        // Every server's calls as of login, replacing what a reconnect missed.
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
          if (user) this.track(user, channel ? { guild, channel } : undefined);
        }
        for (const removed of list(json.removed_voice_states)) {
          const user = idOf(removed);
          if (user && this.calls.get(user)?.guild === guild) this.track(user, undefined);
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
}

export const VOICE_TYPES = new Set([2, 13]);

export type ChannelFilter = "all" | "voice" | "voiceWithUsers";

/// Hidden channels to list for `filter`, plus the hidden categories holding them.
export function filterHidden<C extends { id: string; type: number; parent_id?: string | null }>(
  hidden: C[],
  filter: ChannelFilter,
  usersIn: (channelId: string) => string[],
): C[] {
  if (filter === "all") return hidden;
  const kept = new Set(hidden.filter((c) => VOICE_TYPES.has(c.type) && (filter === "voice" || usersIn(c.id).length > 0)));
  const parents = new Set([...kept].map((c) => c.parent_id).filter(Boolean));
  return hidden.filter((c) => kept.has(c) || (c.type === 4 && parents.has(c.id)));
}
