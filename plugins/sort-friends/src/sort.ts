export const INCOMING = 3;
export const OUTGOING = 4;

export interface Relationship {
  id?: string | number;
  user_id?: string | number;
  type: number;
  since?: string;
}

const time = (r: Relationship) => {
  const t = Date.parse(r.since ?? "");
  return Number.isNaN(t) ? 0 : t;
};

/// Pending requests (incoming and outgoing) newest first, after everything else in its order.
export function sortPending<R extends Relationship>(list: R[]): R[] {
  const pending = list.filter((r) => r.type === INCOMING || r.type === OUTGOING);
  const rest = list.filter((r) => r.type !== INCOMING && r.type !== OUTGOING);
  return [...rest, ...pending.sort((a, b) => time(b) - time(a))];
}

/// `since` as `YYYY-MM-DD HH:MM` in UTC, or "unknown date".
export function when(r: Relationship): string {
  const t = time(r);
  return t ? new Date(t).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "unknown date";
}
