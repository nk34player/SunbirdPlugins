// Port of Equicord's VoiceDownload. Equicord adds a link to the voice message player; Phoenix's
// player can't be patched, so this is a row in the message menu instead.

/// Message flag IS_VOICE_MESSAGE.
const VOICE_MESSAGE = 1 << 13;

function voiceAttachment(message: Phoenix.Message | undefined): Phoenix.Attachment | undefined {
  if (!message) return undefined;
  const voice = (message.flags & VOICE_MESSAGE) !== 0;
  return message.attachments.find((a) => voice || a.waveform !== undefined);
}

async function save(attachment: Phoenix.Attachment) {
  const files = phoenix.files;
  if (!files) {
    // Phones have no Save As: hand the link to the browser, or the clipboard.
    if (phoenix.ui.openUrl) phoenix.ui.openUrl(attachment.url);
    else {
      phoenix.ui.copy(attachment.url);
      phoenix.ui.toast("Copied the voice message link");
    }
    return;
  }
  const response = await phoenix.fetch(attachment.url);
  if (!response.ok) throw new Error(`Discord's CDN answered ${response.status}`);
  const name = await files.saveAs(attachment.filename || "voice-message.ogg", response.bytes());
  if (name) phoenix.ui.toast(`Saved ${name}`);
}

phoenix.ui.addMessageAction({
  label: "Download Voice Message",
  visible: (ctx) => voiceAttachment(ctx.message) !== undefined,
  onPress(ctx) {
    const attachment = voiceAttachment(ctx.message);
    if (!attachment) return;
    save(attachment).catch((error) => {
      phoenix.log.error("saving a voice message failed", error);
      phoenix.ui.toast(`Could not save the voice message: ${String(error)}`);
    });
  },
});

export {};
