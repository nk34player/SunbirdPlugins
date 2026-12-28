export interface Connection {
  type: string;
  id: string;
  name: string;
  verified?: boolean;
}

const NAMES: Record<string, string> = {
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
  youtube: "YouTube",
};

export const platformName = (type: string) => NAMES[type] ?? type;

const enc = encodeURIComponent;

/// The public page of a connection, where the platform has one Discord links to.
export function connectionUrl(c: Connection): string | null {
  switch (c.type) {
    case "bluesky": return `https://bsky.app/profile/${enc(c.id)}`;
    case "domain": return `https://${c.name}`;
    case "ebay": return `https://www.ebay.com/usr/${enc(c.name)}`;
    case "github": return `https://github.com/${enc(c.name)}`;
    case "instagram": return `https://www.instagram.com/${enc(c.name)}`;
    case "mastodon": {
      const [user, host] = c.name.replace(/^@/, "").split("@");
      return user && host ? `https://${host}/@${enc(user)}` : null;
    }
    case "reddit": return `https://www.reddit.com/u/${enc(c.name)}`;
    case "roblox": return `https://www.roblox.com/users/${enc(c.id)}/profile`;
    case "spotify": return `https://open.spotify.com/user/${enc(c.id)}`;
    case "steam": return `https://steamcommunity.com/profiles/${enc(c.id)}`;
    case "tiktok": return `https://www.tiktok.com/@${enc(c.name)}`;
    case "twitch": return `https://www.twitch.tv/${enc(c.name)}`;
    case "twitter": return `https://x.com/${enc(c.name)}`;
    case "youtube": return `https://www.youtube.com/channel/${enc(c.id)}`;
    default: return null;
  }
}
