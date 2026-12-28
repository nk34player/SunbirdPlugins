/// Escapes markdown bullets at line starts, as Equicord's noBulletPoints does.
export const escapeBullets = (text: string) => text.replace(/(^|\n)(\s*)([*+-])\s+/g, "$1$2\\$3 ");

/// An onboarding answer with onboarding turned off, or null when `body` isn't one.
export function withoutOnboarding(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return JSON.stringify({ ...parsed, enabled: false });
  } catch {
    return null;
  }
}
