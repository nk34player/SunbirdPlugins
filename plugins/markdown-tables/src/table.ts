// GitHub-style markdown tables, found in message text and drawn as box-drawing text for a code
// block, which keeps columns aligned in Discord's monospace font.

export type Align = "left" | "center" | "right";

export interface Table {
  /// Line range in the source text, end exclusive.
  start: number;
  end: number;
  header: string[];
  align: Align[];
  rows: string[][];
}

const DELIMITER_CELL = /^:?-+:?$/;

function splitRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
  const cells: string[] = [];
  let cell = "";
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\" && text[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (text[i] === "|") {
      cells.push(cell.trim());
      cell = "";
    } else cell += text[i];
  }
  cells.push(cell.trim());
  return cells;
}

function delimiter(line: string): Align[] | null {
  if (!line.includes("-")) return null;
  const cells = splitRow(line);
  if (!cells.every((c) => DELIMITER_CELL.test(c))) return null;
  return cells.map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "left"));
}

/// Tables outside code fences. A header row and a delimiter row with the same cell count open
/// one; it runs until a line without `|`.
export function findTables(text: string): Table[] {
  // Most messages hold no table: skip them before splitting anything.
  if (!text.includes("|") || !text.includes("-")) return [];
  const lines = text.split("\n");
  const tables: Table[] = [];
  let fenced = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.trimStart().startsWith("```")) {
      fenced = !fenced;
      continue;
    }
    if (fenced || !line.includes("|") || i + 1 >= lines.length) continue;
    const header = splitRow(line);
    const align = delimiter(lines[i + 1]!);
    if (!align || align.length !== header.length) continue;
    let end = i + 2;
    const rows: string[][] = [];
    while (end < lines.length && lines[end]!.includes("|") && !lines[end]!.trimStart().startsWith("```")) {
      const cells = splitRow(lines[end]!).slice(0, header.length);
      while (cells.length < header.length) cells.push("");
      rows.push(cells);
      end++;
    }
    tables.push({ start: i, end, header, align, rows });
    i = end - 1;
  }
  return tables;
}

/// Inline markdown markers would show as-is inside a code block.
const plain = (cell: string) => cell.replace(/\*\*|__|~~|`/g, "");

function isWide(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

/// Columns a string takes in a monospace font. shortcut: no grapheme clustering, so emoji
/// sequences joined with ZWJ count per part; upgrade with Intl.Segmenter if QuickJS gains it.
export function width(text: string): number {
  let w = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0x300 && cp <= 0x36f)) continue;
    w += isWide(cp) ? 2 : 1;
  }
  return w;
}

function pad(text: string, size: number, align: Align): string {
  const gap = size - width(text);
  if (align === "right") return " ".repeat(gap) + text;
  if (align === "center") return " ".repeat(gap >> 1) + text + " ".repeat(gap - (gap >> 1));
  return text + " ".repeat(gap);
}

export function render(table: Table): string {
  const grid = [table.header, ...table.rows].map((row) => row.map(plain));
  const sizes = table.header.map((_, c) => Math.max(1, ...grid.map((row) => width(row[c] ?? ""))));
  const rule = (l: string, m: string, r: string) => l + sizes.map((s) => "─".repeat(s + 2)).join(m) + r;
  const row = (cells: string[]) => "│" + cells.map((cell, c) => ` ${pad(cell, sizes[c]!, table.align[c]!)} `).join("│") + "│";
  return [
    rule("┌", "┬", "┐"),
    row(grid[0]!),
    rule("├", "┼", "┤"),
    ...grid.slice(1).map(row),
    rule("└", "┴", "┘"),
  ].join("\n");
}

/// `text` with every table replaced by a drawn one in a code block, or null when it has none.
export function replaceTables(text: string): string | null {
  const tables = findTables(text);
  if (tables.length === 0) return null;
  const lines = text.split("\n");
  for (const t of tables.reverse()) lines.splice(t.start, t.end - t.start, "```", render(t), "```");
  return lines.join("\n");
}
