// Port of Equicord's MarkdownTables. Phoenix's message renderer can't be patched, so tables are
// drawn as box-drawing text in a code block: under the message by default, or in place of the
// raw table. Nothing is sent to Discord either way.
import { findTables, render, replaceTables } from "./table.ts";

const settings = phoenix.settings.define({
  mode: {
    type: "select",
    title: "Where to show the table",
    description:
      "Replacing only changes messages arriving from now on, and never your own, so editing them keeps the raw table",
    options: [
      { value: "below", label: "Below the message" },
      { value: "replace", label: "In place of the raw table" },
    ],
    default: "below",
  },
});

phoenix.ui.addMessageAccessory({
  render(ctx) {
    if (settings.mode !== "below") return null;
    const tables = findTables(ctx.message?.content ?? "");
    if (tables.length === 0) return null;
    return { text: tables.map((t) => "```\n" + render(t) + "\n```").join("\n"), markup: true };
  },
});

function rewrite(message: Phoenix.GatewayMessage) {
  if (settings.mode !== "replace" || typeof message.content !== "string") return;
  if (message.author?.id && message.author.id === phoenix.here?.().userId) return;
  const replaced = replaceTables(message.content);
  if (replaced !== null) message.content = replaced;
}

phoenix.hook(phoenix.gateway.messageCreate, { before: rewrite });
phoenix.hook(phoenix.gateway.messageUpdate, { before: rewrite });
