// @description Adds Download All Attachments to the message menu, saving them as one ZIP (Desktop)
// @version 0.1.0
// @author dhopcs, ShaunLWM (Equicord DownloadAllAttachments), Sunbird port
// @platform desktop
// @permissions http files
"use strict";
(() => {
  // plugins/download-all-attachments/src/zip.ts
  var CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();
  function crc32(data) {
    let crc = 4294967295;
    for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 255] ^ crc >>> 8;
    return (crc ^ 4294967295) >>> 0;
  }
  function utf8(text) {
    const out = [];
    for (const ch of text) {
      let cp = ch.codePointAt(0);
      if (cp < 128) out.push(cp);
      else if (cp < 2048) out.push(192 | cp >> 6, 128 | cp & 63);
      else if (cp < 65536) out.push(224 | cp >> 12, 128 | cp >> 6 & 63, 128 | cp & 63);
      else out.push(240 | cp >> 18, 128 | cp >> 12 & 63, 128 | cp >> 6 & 63, 128 | cp & 63);
    }
    return Uint8Array.from(out);
  }
  function zip(files) {
    const entries = files.map((f) => ({ name: utf8(f.name), data: f.data, crc: crc32(f.data) }));
    const localSize = entries.reduce((sum, e) => sum + 30 + e.name.length + e.data.length, 0);
    const centralSize = entries.reduce((sum, e) => sum + 46 + e.name.length, 0);
    const out = new Uint8Array(localSize + centralSize + 22);
    const view = new DataView(out.buffer);
    let at = 0;
    const offsets = [];
    for (const e of entries) {
      offsets.push(at);
      view.setUint32(at, 67324752, true);
      view.setUint16(at + 4, 20, true);
      view.setUint16(at + 6, 2048, true);
      view.setUint16(at + 8, 0, true);
      view.setUint32(at + 14, e.crc, true);
      view.setUint32(at + 18, e.data.length, true);
      view.setUint32(at + 22, e.data.length, true);
      view.setUint16(at + 26, e.name.length, true);
      out.set(e.name, at + 30);
      out.set(e.data, at + 30 + e.name.length);
      at += 30 + e.name.length + e.data.length;
    }
    const central = at;
    entries.forEach((e, i) => {
      view.setUint32(at, 33639248, true);
      view.setUint16(at + 4, 20, true);
      view.setUint16(at + 6, 20, true);
      view.setUint16(at + 8, 2048, true);
      view.setUint32(at + 16, e.crc, true);
      view.setUint32(at + 20, e.data.length, true);
      view.setUint32(at + 24, e.data.length, true);
      view.setUint16(at + 28, e.name.length, true);
      view.setUint32(at + 42, offsets[i], true);
      out.set(e.name, at + 46);
      at += 46 + e.name.length;
    });
    view.setUint32(at, 101010256, true);
    view.setUint16(at + 8, entries.length, true);
    view.setUint16(at + 10, entries.length, true);
    view.setUint32(at + 12, at - central, true);
    view.setUint32(at + 16, central, true);
    return out;
  }
  function uniqueNames(names) {
    const used = /* @__PURE__ */ new Set();
    return names.map((original) => {
      const dot = original.lastIndexOf(".");
      const base = dot > 0 ? original.slice(0, dot) : original;
      const ext = dot > 0 ? original.slice(dot) : "";
      let name = original;
      for (let i = 1; used.has(name.toLowerCase()); i++) name = `${base}_${i}${ext}`;
      used.add(name.toLowerCase());
      return name;
    });
  }

  // plugins/download-all-attachments/src/index.ts
  var MAX_BYTES = 256 * 1024 * 1024;
  var PARALLEL = 4;
  var settings = phoenix.settings.define({
    allFileTypes: {
      type: "switch",
      title: "Also download non-media files",
      description: "Only turn this on if you trust what people send you",
      default: false
    }
  });
  var isMedia = (a) => /^(image|video|audio)\//.test(a.content_type ?? "");
  function wanted(message) {
    const all = message?.attachments ?? [];
    return settings.allFileTypes ? all : all.filter(isMedia);
  }
  async function fetchAll(attachments) {
    const results = new Array(attachments.length).fill(null);
    let next = 0;
    const worker = async () => {
      for (let i = next++; i < attachments.length; i = next++) {
        const a = attachments[i];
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
  async function downloadAll(message) {
    const files = phoenix.files;
    if (!files) return phoenix.ui.toast("Saving files needs Desktop Phoenix");
    const attachments = wanted(message);
    if (attachments.reduce((sum, a) => sum + a.size, 0) > MAX_BYTES) {
      return phoenix.ui.toast("These attachments are too large to zip. Save them one by one instead.");
    }
    phoenix.ui.toast(`Downloading ${attachments.length} attachment(s)\u2026`);
    const names = uniqueNames(attachments.map((a) => a.filename));
    const data = await fetchAll(attachments);
    const saved = names.flatMap((name2, i) => data[i] ? [{ name: name2, data: data[i] }] : []);
    if (saved.length === 0) return phoenix.ui.toast("Could not download any attachments");
    const only = saved.length === 1 ? saved[0] : void 0;
    const name = only ? await files.saveAs(only.name, only.data) : await files.saveAs(`attachments-${message.id}.zip`, zip(saved));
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
    }
  });
})();
