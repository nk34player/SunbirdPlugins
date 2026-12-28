// @description Renders GitHub-style markdown tables in messages as aligned tables
// @version 0.1.1
// @author yafyx (Equicord MarkdownTables), Sunbird port
// @permissions gateway
"use strict";
(() => {
  // plugins/markdown-tables/src/table.ts
  var DELIMITER_CELL = /^:?-+:?$/;
  function splitRow(line) {
    let text = line.trim();
    if (text.startsWith("|")) text = text.slice(1);
    if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
    const cells = [];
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
  function delimiter(line) {
    if (!line.includes("-")) return null;
    const cells = splitRow(line);
    if (!cells.every((c) => DELIMITER_CELL.test(c))) return null;
    return cells.map((c) => c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "left");
  }
  function findTables(text) {
    if (!text.includes("|") || !text.includes("-")) return [];
    const lines = text.split("\n");
    const tables = [];
    let fenced = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.trimStart().startsWith("```")) {
        fenced = !fenced;
        continue;
      }
      if (fenced || !line.includes("|") || i + 1 >= lines.length) continue;
      const header = splitRow(line);
      const align = delimiter(lines[i + 1]);
      if (!align || align.length !== header.length) continue;
      let end = i + 2;
      const rows = [];
      while (end < lines.length && lines[end].includes("|") && !lines[end].trimStart().startsWith("```")) {
        const cells = splitRow(lines[end]).slice(0, header.length);
        while (cells.length < header.length) cells.push("");
        rows.push(cells);
        end++;
      }
      tables.push({ start: i, end, header, align, rows });
      i = end - 1;
    }
    return tables;
  }
  var plain = (cell) => cell.replace(/\*\*|__|~~|`/g, "");
  function isWide(cp) {
    return cp >= 4352 && cp <= 4447 || cp >= 11904 && cp <= 42191 || cp >= 44032 && cp <= 55203 || cp >= 63744 && cp <= 64255 || cp >= 65072 && cp <= 65103 || cp >= 65280 && cp <= 65376 || cp >= 65504 && cp <= 65510 || cp >= 127744 && cp <= 129791 || cp >= 131072 && cp <= 262141;
  }
  function width(text) {
    let w = 0;
    for (const ch of text) {
      const cp = ch.codePointAt(0);
      if (cp === 8205 || cp >= 65024 && cp <= 65039 || cp >= 768 && cp <= 879) continue;
      w += isWide(cp) ? 2 : 1;
    }
    return w;
  }
  function pad(text, size, align) {
    const gap = size - width(text);
    if (align === "right") return " ".repeat(gap) + text;
    if (align === "center") return " ".repeat(gap >> 1) + text + " ".repeat(gap - (gap >> 1));
    return text + " ".repeat(gap);
  }
  function render(table) {
    const grid = [table.header, ...table.rows].map((row2) => row2.map(plain));
    const sizes = table.header.map((_, c) => Math.max(1, ...grid.map((row2) => width(row2[c] ?? ""))));
    const rule = (l, m, r) => l + sizes.map((s) => "\u2500".repeat(s + 2)).join(m) + r;
    const row = (cells) => "\u2502" + cells.map((cell, c) => ` ${pad(cell, sizes[c], table.align[c])} `).join("\u2502") + "\u2502";
    return [
      rule("\u250C", "\u252C", "\u2510"),
      row(grid[0]),
      rule("\u251C", "\u253C", "\u2524"),
      ...grid.slice(1).map(row),
      rule("\u2514", "\u2534", "\u2518")
    ].join("\n");
  }
  function replaceTables(text) {
    const tables = findTables(text);
    if (tables.length === 0) return null;
    const lines = text.split("\n");
    for (const t of tables.reverse()) lines.splice(t.start, t.end - t.start, "```", render(t), "```");
    return lines.join("\n");
  }

  // plugins/markdown-tables/src/index.ts
  var settings = phoenix.settings.define({
    mode: {
      type: "select",
      title: "Where to show the table",
      description: "Replacing only changes messages arriving from now on, and never your own, so editing them keeps the raw table",
      options: [
        { value: "below", label: "Below the message" },
        { value: "replace", label: "In place of the raw table" }
      ],
      default: "below"
    }
  });
  phoenix.ui.addMessageAccessory({
    render(ctx) {
      if (settings.mode !== "below") return null;
      const tables = findTables(ctx.message?.content ?? "");
      if (tables.length === 0) return null;
      return { text: tables.map((t) => "```\n" + render(t) + "\n```").join("\n"), markup: true };
    }
  });
  function rewrite(message) {
    if (settings.mode !== "replace" || typeof message.content !== "string") return;
    if (message.author?.id && message.author.id === phoenix.here?.().userId) return;
    const replaced = replaceTables(message.content);
    if (replaced !== null) message.content = replaced;
  }
  phoenix.hook(phoenix.gateway.messageCreate, { before: rewrite });
  phoenix.hook(phoenix.gateway.messageUpdate, { before: rewrite });
})();
