// Port of the parts of Equicord's EquiTweaks that Phoenix has a hook point for. The others patch
// Discord's web UI (modal animation, camera mirroring, role icons, badges, file download button,
// activity section, autocorrect, header buttons, channel suggestions, adopt-tag prompt, holiday
// sounds, JSON gateway) and have no counterpart in Phoenix's plugin API.
import { escapeBullets, withoutOnboarding } from "./tweaks.ts";

const settings = phoenix.settings.define({
  noBulletPoints: {
    type: "switch",
    title: "No bullet points",
    description: "Escapes -, * and + at the start of lines you send, so they stay plain text",
    default: false,
  },
  noOnboarding: {
    type: "switch",
    title: "Skip server onboarding",
    description: "Tells Phoenix that servers have onboarding turned off. You may miss roles onboarding would give",
    default: false,
  },
});

phoenix.messages.onSend((text) => (settings.noBulletPoints ? escapeBullets(text) : undefined));

phoenix.discord.onResponse({ method: "GET", pathPrefix: "/guilds/", pathSuffix: "/onboarding" }, (res) => {
  if (!settings.noOnboarding || res.status !== 200) return;
  const body = withoutOnboarding(res.body);
  return body === null ? undefined : { body };
});
