// @description Adds Download Voice Message to the menu of voice messages
// @version 0.1.0
// @author puv (Equicord VoiceDownload), Sunbird port
// @permissions http files
"use strict";
(() => {
  // plugins/voice-download/src/index.ts
  var VOICE_MESSAGE = 1 << 13;
  function voiceAttachment(message) {
    if (!message) return void 0;
    const voice = (message.flags & VOICE_MESSAGE) !== 0;
    return message.attachments.find((a) => voice || a.waveform !== void 0);
  }
  async function save(attachment) {
    const files = phoenix.files;
    if (!files) {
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
    visible: (ctx) => voiceAttachment(ctx.message) !== void 0,
    onPress(ctx) {
      const attachment = voiceAttachment(ctx.message);
      if (!attachment) return;
      save(attachment).catch((error) => {
        phoenix.log.error("saving a voice message failed", error);
        phoenix.ui.toast(`Could not save the voice message: ${String(error)}`);
      });
    }
  });
})();
