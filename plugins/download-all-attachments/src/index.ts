// Port of Equicord's DownloadAllAttachments: a message menu row that fetches every attachment
// and saves them with one Save As, as a ZIP when there is more than one.
import { uniqueNames, zip } from "./zip.ts";

/// QuickJS holds the whole archive in memory, so stay well under what it can take.
const MAX_BYTES = 256 * 1024 * 1024;
const PARALLEL = 4;

const settings = phoenix.settings.define({
  allFileTypes: {
    type: "switch",
    title: "Also download non-media files",
    description: "Only turn this on if you trust what people send you",
    default: false,
  },
});

const isMedia = (a: Phoenix.Attachment) => /^(image|video|audio)\//.test(a.content_type ?? "");

function wanted(message: Phoenix.Message | undefined): Phoenix.Attachment[] {
  const all = message?.attachments ?? [];
  return settings.allFileTypes ? all : all.filter(isMedia);
}

async function fetchAll(attachments: Phoenix.Attachment[]): Promise<(Uint8Array | null)[]> {
  const results: (Uint8Array | null)[] = new Array(attachments.length).fill(null);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < attachments.length; i = next++) {
      const a = attachments[i]!;
      try {
        const res = await phoenix.fetch(a.proxy_url || a.url);
        if (res.ok) results[i] = res.bytes();
        else phoenix.log.warn(`attachment ${a.id}: HTTP ${res.status}`);
      } catch (error) {
        phoenix.log.warn(`attachment ${a.id} failed`, error);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, attachments.length) }, worker));
  return results;
}

async function downloadAll(message: Phoenix.Message) {
  const files = phoenix.files;
  if (!files) return phoenix.ui.toast("Saving files needs Desktop Phoenix");
  const attachments = wanted(message);
  if (attachments.reduce((sum, a) => sum + a.size, 0) > MAX_BYTES) {
    return phoenix.ui.toast("These attachments are too large to zip. Save them one by one instead.");
  }
  phoenix.ui.toast(`Downloading ${attachments.length} attachment(s)…`);
  const names = uniqueNames(attachments.map((a) => a.filename));
  const data = await fetchAll(attachments);
  const saved = names.flatMap((name, i) => (data[i] ? [{ name, data: data[i]! }] : []));
  if (saved.length === 0) return phoenix.ui.toast("Could not download any attachments");

  const only = saved.length === 1 ? saved[0]! : undefined;
  const name = only
    ? await files.saveAs(only.name, only.data)
    : await files.saveAs(`attachments-${message.id}.zip`, zip(saved));
  if (!name) return;
  const failed = attachments.length - saved.length;
  phoenix.ui.toast(failed ? `Saved ${name}, ${failed} could not be downloaded` : `Saved ${name}`);
}

phoenix.ui.addMessageAction({
  label: "Download All Attachments",
  visible: (ctx) => wanted(ctx.message).length > 0,
  onPress(ctx) {
    if (!ctx.message) return;
    downloadAll(ctx.message).catch((error) => {
      phoenix.log.error("download all failed", error);
      phoenix.ui.toast(`Download failed: ${String(error)}`);
    });
  },
});
