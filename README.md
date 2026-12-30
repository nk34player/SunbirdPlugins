# Sunbird Plugins

Ports of [Equicord](https://github.com/Equicord/Equicord) plugins to [Sunbird](https://github.com/sunbird-tools/sunbird), the plugin platform for Discord Phoenix (Discord's native Rust client).

Phoenix has no webpack, React or DOM, so none of Equicord's code patches carry over. Each plugin here is a rewrite against Sunbird's typed `phoenix` API that keeps what the Equicord plugin does, adapted where Phoenix offers no hook for it. Plugins that Sunbird already ships, or that cannot work on Phoenix, were left out.

> [!WARNING]
> Client mods break Discord's Terms of Service, and some of these plugins (Show Hidden Channels, User Voice Show) show things Discord's own client hides. Use them at your own risk. This project is not affiliated with Discord, Equicord or Sunbird.

## Plugins

| Plugin | What it does | Built as | Permissions |
|---|---|---|---|
| [download-all-attachments](plugins/download-all-attachments) | Adds **Download All Attachments** to the message menu and saves them with one Save As, as a ZIP when there are several (Desktop) | JS | `http` `files` |
| [equi-tweaks](plugins/equi-tweaks) | The parts of EquiTweaks Phoenix can take: no markdown bullet points, skip server onboarding | JS | `messages` `discord` |
| [expression-manager](plugins/expression-manager) | Clones emojis and stickers from a message to a server you manage; `/emoji rename` and `/emoji delete` | JS | `gateway` `discord` `http` |
| [force-owner-crown](plugins/force-owner-crown) | Shows the owner crown in servers where Discord hides it | JS | `gateway` |
| [markdown-tables](plugins/markdown-tables) | Draws GitHub-style markdown tables in messages as aligned tables | JS | `gateway` |
| [new-plugins-manager](plugins/new-plugins-manager) | Notifies you when new plugins appear in Sunbird's catalog; `/newplugins` lists them again | JS | `http` |
| [petpet](plugins/petpet) | `/petpet user` and `/petpet image` send a headpat GIF of an avatar or a picture | WASM | `discord_write` `http` |
| [show-connections](plugins/show-connections) | Shows connected accounts on profiles, with an **Open Connection…** row in the user menu | JS | `discord-read` `http` |
| [show-hidden-channels](plugins/show-hidden-channels) | Shows channels you can't see as locked **No Access** rows in the channel list, with who can see them and who is in hidden voice channels | JS | `gateway` `discord` `gateway-send` |
| [sort-friends](plugins/sort-friends) | Sorts friend requests newest first; `/friendrequests` lists them with their dates | JS | `gateway` |
| [user-voice-show](plugins/user-voice-show) | A speaker, muted, deafened or lock icon next to people in voice. Click it after a message's time, hover a message, or right-click someone to see where they are and who is with them | WASM | `gateway` `http` |
| [voice-download](plugins/voice-download) | Adds **Download Voice Message** to the menu of voice messages | JS | `http` `files` |
| [whos-watching](plugins/whos-watching) | Shows who is watching your stream in a panel above your account row (Desktop) | JS | `gateway` |

Each plugin's settings are on its page in **Settings → Sunbird → Plugins**.

### Differences from Equicord

Sunbird's API can't reproduce everything Equicord patches into Discord's web client:

- **Hover and clicks on name icons.** Sunbird has no hover events, and Discord keeps clicks on names, the member list and profiles for itself. User Voice Show therefore opens its popup from an icon after the message's time, from a button over a hovered message, and from the user menu.
- **Show Hidden Channels** puts hidden channels back in the list, but Discord now sends most of them with placeholder names and topics, so many show as **No Access**. Opening one shows its details instead of messages. Its lock icon is drawn on Desktop for Windows only, where Sunbird draws channel decorations.
- **Sort Friends** can't re-sort Phoenix's friends list directly. It reorders the data Phoenix receives at login, which helps only where Phoenix keeps that order.
- **PetPet** sends the GIF straight away, since a plugin can't put a file in Phoenix's upload box.

## Install

These plugins aren't in Sunbird's official catalog. Every plugin is one ready-built file in [`dist/`](dist), so you don't need to build anything:

1. Open [`dist/`](dist) and download the plugin you want: a `.js` file, or a `.wasm` file for PetPet and User Voice Show. On GitHub, open the file and press **Download raw file**.
2. In Discord, open **Settings → Sunbird → Plugins**, press **+ File** and pick the downloaded file.

The plugin starts right away. To update it, download the newer file from `dist/` and add it the same way.

Sunbird refuses an update that asks for more permissions than the installed copy. If an update won't install, remove the plugin first, then add the new file.

## Build

Requirements:

- [Node.js](https://nodejs.org) 22.18 or newer. The build scripts import the TypeScript manifests and run the tests directly.
- For the two WASM plugins:
  - [rustup](https://rustup.rs). The pinned nightly toolchain and the `wasm32-unknown-unknown` target install themselves from `rust-toolchain.toml`.
  - Sunbird's `plugin-pack`, from the Sunbird release the plugins are built against:
    ```sh
    cargo install --locked --git https://github.com/sunbird-tools/sunbird --tag v0.8.9 plugin-pack
    ```
  - `wasm-opt` from [Binaryen](https://github.com/WebAssembly/binaryen/releases) on `PATH`, or its path in `WASM_OPT`.

Then:

```sh
npm install
npm run build   # type-check, bundle the JS plugins, pack the WASM ones into dist/
npm test        # unit tests
```

`dist/` is committed so people can download plugins without building, so run `npm run build` before committing a change to a plugin.

`npm run build:ts` and `npm run build:rust` build one kind only, and both take plugin names, for example `node tools/bundle.mjs markdown-tables`.

On Windows, `tools/deploy.ps1` copies built plugins into Sunbird's plugins folder (`%LOCALAPPDATA%\DiscordPhoenix\sunbird\plugins`). Restart Discord afterwards. With no names it only updates plugins that are already installed:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\deploy.ps1 user-voice-show
```

## Layout

```
dist/                built plugins, one file each, ready to install
plugins/<name>/      one folder per plugin
  manifest.ts        JS plugins: description, version, permissions
  src/index.ts       JS plugins: the plugin
  src/lib.rs         WASM plugins: the plugin (Cargo.toml beside it)
  test/              unit tests for the plugin's pure logic
types/phoenix.d.ts   Sunbird's plugin API types, from the pinned Sunbird release
tools/               bundler, WASM packer, Windows deploy helper
```

The plugins target **Sunbird v0.8.9**: `types/phoenix.d.ts` and the `sunbird-sdk` revision in `Cargo.toml` come from that release. Bump them together.

## Licence

The project is licensed under the [MIT License](LICENSE), with two exceptions that keep Sunbird's licence, the [European Union Public Licence 1.2](LICENSES/EUPL-1.2.txt):

- [`plugins/user-voice-show/`](plugins/user-voice-show) builds on Sunbird's own `voice-indicator` plugin by Renan Giuliasse and amaanq, including its voice tracking and its speaker, muted and deafened icons.
- [`types/phoenix.d.ts`](types/phoenix.d.ts) is Sunbird's plugin API definition, copied from the release these plugins target.

## Credits

- Each plugin is a rewrite of an [Equicord](https://github.com/Equicord/Equicord) plugin for Sunbird. The original authors are named in each plugin's `author` field.
- [Sunbird](https://github.com/sunbird-tools/sunbird) provides the plugin platform, API and SDK these plugins are built on.
- PetPet downloads its hand frames at runtime from [VenPlugs/petpet](https://github.com/VenPlugs/petpet). They are not part of this repository.
