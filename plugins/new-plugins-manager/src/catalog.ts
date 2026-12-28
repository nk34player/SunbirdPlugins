export interface Listed {
  name: string;
  description: string;
}

/// One entry per name from the bundled list (an array) and the catalog registry
/// (`{ plugins: [...] }`, which lists each version), keeping the first description seen.
export function merge(...indexes: unknown[]): Listed[] {
  const byName = new Map<string, Listed>();
  for (const index of indexes) {
    const list = Array.isArray(index) ? index : (index as { plugins?: unknown })?.plugins;
    if (!Array.isArray(list)) continue;
    for (const item of list as { name?: unknown; description?: unknown }[]) {
      if (typeof item?.name !== "string" || byName.has(item.name)) continue;
      byName.set(item.name, { name: item.name, description: String(item.description ?? "") });
    }
  }
  return [...byName.values()];
}

/// Entries of `current` whose name is not in `known`.
export const added = (current: Listed[], known: string[]) => {
  const seen = new Set(known);
  return current.filter((p) => !seen.has(p.name));
};
