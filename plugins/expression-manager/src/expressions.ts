import { utf8 } from "../../download-all-attachments/src/zip.ts";

export interface Expression {
  kind: "emoji" | "sticker";
  id: string;
  name: string;
  animated: boolean;
  /// Sticker format: 1 PNG, 2 APNG, 3 Lottie, 4 GIF.
  format?: number;
}

const CUSTOM_EMOJI = /<(a?):(\w{2,32}):(\d{17,20})>/g;

/// Custom emojis in `content` (once each) and the message's stickers.
export function expressionsIn(content: string, stickers: { id: string; name: string; format_type: number }[] = []): Expression[] {
  const seen = new Set<string>();
  const out: Expression[] = [];
  for (const [, a, name, id] of content.matchAll(CUSTOM_EMOJI)) {
    if (seen.has(id!)) continue;
    seen.add(id!);
    out.push({ kind: "emoji", id: id!, name: name!, animated: a === "a" });
  }
  for (const s of stickers) out.push({ kind: "sticker", id: s.id, name: s.name, animated: s.format_type === 4, format: s.format_type });
  return out;
}

export function imageUrl(e: Expression): string | null {
  if (e.kind === "emoji") return `https://cdn.discordapp.com/emojis/${e.id}.${e.animated ? "gif" : "png"}?size=128&quality=lossless`;
  if (e.format === 3) return null; // Lottie stickers can only be uploaded by partnered servers
  return `https://media.discordapp.net/stickers/${e.id}.${e.format === 4 ? "gif" : "png"}`;
}

/// An emoji argument as typed: `<:name:id>`, an id, or a name.
export function emojiRef(text: string): { id?: string; name?: string } {
  const t = text.trim().replace(/^:|:$/g, "");
  const m = /^<a?:(\w+):(\d+)>$/.exec(text.trim());
  if (m) return { id: m[2], name: m[1] };
  return /^\d{17,20}$/.test(t) ? { id: t } : { name: t };
}

/// Emoji names are 2 to 32 letters, digits and underscores.
export const emojiName = (name: string) => name.replace(/[^\w]/g, "_").slice(0, 32).padEnd(2, "_");

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// QuickJS has no btoa.
export function base64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[n >> 18]! + B64[(n >> 12) & 63]!;
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63]! : "=";
    out += i + 2 < bytes.length ? B64[n & 63]! : "=";
  }
  return out;
}

/// A multipart/form-data body of text fields and one file.
export function multipart(
  boundary: string,
  fields: Record<string, string>,
  file: { field: string; name: string; type: string; data: Uint8Array },
): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(utf8(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  parts.push(utf8(`--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`));
  parts.push(file.data, utf8(`\r\n--${boundary}--\r\n`));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
