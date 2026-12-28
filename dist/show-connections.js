// @description Shows connected accounts on profiles, with a user menu row to open them
// @version 0.1.0
// @author TheKodeToad (Equicord ShowConnections), Sunbird port
// @permissions discord-read http
"use strict";
(() => {
  // plugins/show-connections/src/links.ts
  var NAMES = {
    battlenet: "Battle.net",
    bluesky: "Bluesky",
    bungie: "Bungie.net",
    crunchyroll: "Crunchyroll",
    domain: "Domain",
    ebay: "eBay",
    epicgames: "Epic Games",
    facebook: "Facebook",
    github: "GitHub",
    instagram: "Instagram",
    leagueoflegends: "League of Legends",
    mastodon: "Mastodon",
    paypal: "PayPal",
    playstation: "PlayStation",
    reddit: "Reddit",
    riotgames: "Riot Games",
    roblox: "Roblox",
    spotify: "Spotify",
    steam: "Steam",
    tiktok: "TikTok",
    twitch: "Twitch",
    twitter: "X",
    xbox: "Xbox",
    youtube: "YouTube"
  };
  var platformName = (type) => NAMES[type] ?? type;
  var enc = encodeURIComponent;
  function connectionUrl(c) {
    switch (c.type) {
      case "bluesky":
        return `https://bsky.app/profile/${enc(c.id)}`;
      case "domain":
        return `https://${c.name}`;
      case "ebay":
        return `https://www.ebay.com/usr/${enc(c.name)}`;
      case "github":
        return `https://github.com/${enc(c.name)}`;
      case "instagram":
        return `https://www.instagram.com/${enc(c.name)}`;
      case "mastodon": {
        const [user, host] = c.name.replace(/^@/, "").split("@");
        return user && host ? `https://${host}/@${enc(user)}` : null;
      }
      case "reddit":
        return `https://www.reddit.com/u/${enc(c.name)}`;
      case "roblox":
        return `https://www.roblox.com/users/${enc(c.id)}/profile`;
      case "spotify":
        return `https://open.spotify.com/user/${enc(c.id)}`;
      case "steam":
        return `https://steamcommunity.com/profiles/${enc(c.id)}`;
      case "tiktok":
        return `https://www.tiktok.com/@${enc(c.name)}`;
      case "twitch":
        return `https://www.twitch.tv/${enc(c.name)}`;
      case "twitter":
        return `https://x.com/${enc(c.name)}`;
      case "youtube":
        return `https://www.youtube.com/channel/${enc(c.id)}`;
      default:
        return null;
    }
  }

  // plugins/show-connections/src/index.ts
  var settings = phoenix.settings.define({
    verifiedOnly: { type: "switch", title: "Only verified connections", default: false }
  });
  var cache = /* @__PURE__ */ new Map();
  async function connections(userId) {
    const cached = cache.get(userId);
    if (cached) return cached;
    const res = await phoenix.discord.get(`/users/${userId}/profile?with_mutual_guilds=false`);
    if (!res.ok) throw new Error(`Discord answered ${res.status}`);
    const list = res.json().connected_accounts ?? [];
    cache.set(userId, list);
    return list;
  }
  var shown = (list) => settings.verifiedOnly ? list.filter((c) => c.verified) : list;
  var line = (c) => `${platformName(c.type)}: ${c.name}${c.verified ? " \u2713" : ""}`;
  phoenix.ui.addProfileSection({
    title: "Connections",
    async render(ctx) {
      if (!ctx.userId) return null;
      try {
        const list = shown(await connections(ctx.userId));
        return list.length ? list.map(line).join("\n") : null;
      } catch (error) {
        phoenix.log.warn("loading connections failed", error);
        return null;
      }
    }
  });
  phoenix.ui.addMenuAction?.({
    target: "user",
    label: "Open Connection\u2026",
    // Never awaited, so it hides the row only once the list is known to be empty.
    visible: (ctx) => (cache.get(ctx.userId ?? ctx.id) ?? [void 0]).length > 0,
    onPress(ctx) {
      const userId = ctx.userId ?? ctx.id;
      connections(userId).then(async (all) => {
        const list = shown(all);
        if (list.length === 0) return phoenix.ui.toast("No connections to show");
        const picked = list[await phoenix.ui.choose({ title: "Connections", options: list.map(line) })];
        if (!picked) return;
        const url = connectionUrl(picked);
        if (url && phoenix.ui.openUrl) phoenix.ui.openUrl(url);
        else {
          phoenix.ui.copy(picked.name);
          phoenix.ui.toast(`Copied ${picked.name}`);
        }
      }).catch((error) => phoenix.ui.toast(`Could not load connections: ${String(error)}`));
    }
  });
})();
