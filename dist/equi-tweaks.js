// @description Small tweaks from Equicord's EquiTweaks that Phoenix can take: no bullet points, skip server onboarding
// @version 0.1.0
// @author thororen, nyx, Naibuu, keircn and others (Equicord EquiTweaks), Sunbird port
// @permissions messages discord
"use strict";
(() => {
  // plugins/equi-tweaks/src/tweaks.ts
  var escapeBullets = (text) => text.replace(/(^|\n)(\s*)([*+-])\s+/g, "$1$2\\$3 ");
  function withoutOnboarding(body) {
    try {
      const parsed = JSON.parse(body);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      return JSON.stringify({ ...parsed, enabled: false });
    } catch {
      return null;
    }
  }

  // plugins/equi-tweaks/src/index.ts
  var settings = phoenix.settings.define({
    noBulletPoints: {
      type: "switch",
      title: "No bullet points",
      description: "Escapes -, * and + at the start of lines you send, so they stay plain text",
      default: false
    },
    noOnboarding: {
      type: "switch",
      title: "Skip server onboarding",
      description: "Tells Phoenix that servers have onboarding turned off. You may miss roles onboarding would give",
      default: false
    }
  });
  phoenix.messages.onSend((text) => settings.noBulletPoints ? escapeBullets(text) : void 0);
  phoenix.discord.onResponse({ method: "GET", pathPrefix: "/guilds/", pathSuffix: "/onboarding" }, (res) => {
    if (!settings.noOnboarding || res.status !== 200) return;
    const body = withoutOnboarding(res.body);
    return body === null ? void 0 : { body };
  });
})();
