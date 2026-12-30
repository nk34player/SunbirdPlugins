//! Port of Equicord's UserVoiceShow (Nuckyz, LordElias, omaw), built on Sunbird's own
//! voice-indicator (Renan Giuliasse, amaanq), whose voice tracking and icons it keeps. Like
//! voice-indicator, this plugin is licensed under the EUPL-1.2: see LICENSES/EUPL-1.2.txt.
//!
//! An icon next to people in voice: speaker, muted, deafened, or a lock for a channel you can't
//! see. Equicord shows where they are in a tooltip on hover; Sunbird decorations take no hover,
//! so a click on the icon in a message header opens the same details, with a button to go to
//! the channel. The member list's icon takes no click either, so the user menu has an
//! "In Voice Chat…" row there, and profiles have a section.

use std::{
   cell::RefCell,
   collections::{
      BTreeMap,
      HashMap,
      HashSet,
   },
   ops::Bound,
   io::Cursor,
   sync::LazyLock,
};

use base64::{
   Engine,
   engine::general_purpose::STANDARD,
};
use exports::sunbird::plugin::ui_handler::Event as UiEvent;
use image::ImageFormat;
use sunbird::plugin::{
   entities::Message,
   gateway::{
      Filter,
      Payload,
      Subscription,
      subscribe,
   },
   host::defer,
   http::{
      Method,
      Request,
      fetch,
   },
   json::{
      Kind,
      Value,
   },
   log::{
      Level,
      write,
   },
   stores::{
      self,
      Cell,
   },
   types::{
      Icon,
      Place as Spot,
   },
   ui::{
      Action,
      Align,
      Button,
      ButtonStyle,
      Choice,
      Component,
      Dialog,
      DialogSize,
      Image,
      Node,
      Space,
      Stack,
      Text,
      TextStyle,
      UiError,
      Decorator,
      Glyph,
      GlyphArt,
      MenuAction,
      MenuTarget,
      MessageAction,
      Mounted,
      Piece,
      Rendered,
      add_menu_action,
      add_message_button,
      add_message_click,
      add_profile_section,
      clicked_decoration,
      decorate,
      open_dialog,
      open_url,
   },
};
use sunbird_sdk::{
   Decoration,
   Event,
};

#[derive(sunbird_sdk::Settings)]
struct Options {
   #[setting(
      key = "memberList",
      title = "Show in the member list",
      description = "Next to each member's name, and in the DM list",
      default = true
   )]
   member_list:     bool,
   #[setting(
      key = "messageHeaders",
      title = "Show in message headers",
      description = "Next to each author's name. Click the icon to see where they are",
      default = true
   )]
   message_headers: bool,
   #[setting(
      key = "clickableIcon",
      title = "Clickable icon in messages",
      description = "After the message's time, where a click shows where they are. Discord keeps clicks on the name for itself, so an icon there can't be clicked",
      default = true
   )]
   clickable_icon:  bool,
   #[setting(
      key = "roundAvatars",
      title = "Round avatars in the popup",
      description = "Cut each avatar to a circle, as Equicord shows them. Off shows Discord's square ones",
      default = true
   )]
   round_avatars:   bool,
   #[setting(key = "profile", title = "Show on profiles", default = true)]
   profile:         bool,
   #[setting(
      key = "hiddenChannels",
      title = "Show people in hidden channels",
      description = "Discord still says who is in voice channels you can't see",
      default = true
   )]
   hidden_channels: bool,
}

#[derive(Clone, Copy, PartialEq, Eq, sunbird_sdk::Tag)]
enum Hook {
   Voice,
   Guild,
   GuildLeave,
   Supplemental,
   Batch,
   Passive,
   CallCreate,
   CallDelete,
   MemberList,
   MessageHeaders,
   Profile,
   Menu,
   /// The button over a hovered message.
   Toolbar,
   /// Deferred: show the popup for a user.
   Popup,
   /// Deferred: read a channel from Phoenix's cache.
   Load,
   /// Deferred: find a message's author, for icons drawn per message.
   Author,
   /// The popup's body, which hears its closing, and its buttons.
   PopupRoot,
   PopupClose,
   GoTo,
}

const GREEN: u32 = 0xFF23_A55A;
const RED: u32 = 0xFFF2_3F43;
const GREY: u32 = 0xFF80_848E;
/// Discord's flag on the placeholder of a channel you can't see.
const OBFUSCATED: i64 = 1 << 17;
const PLACEHOLDERS: [&str; 2] = ["___hidden___", "No Access"];
const MAX_LISTED: usize = 13;

#[derive(Clone, Copy)]
enum Look {
   Speaker,
   Muted,
   Deafened,
   Locked,
}

const SVGS: [&str; 4] = [
   r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="1 1 22 22"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/></svg>"#,
   r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="1 1 22 22"><path d="M12 14c1.66 0 2.99-1.34 2.99-3L15 5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z M3.2 4.6 19.4 20.8 20.8 19.4 4.6 3.2z"/></svg>"#,
   r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="1 1 22 22"><path d="M12 1c-4.97 0-9 4.03-9 9v7c0 1.66 1.34 3 3 3h3v-8H5v-2c0-3.87 3.13-7 7-7s7 3.13 7 7v2h-4v8h3c1.66 0 3-1.34 3-3v-7c0-4.97-4.03-9-9-9z M3.2 4.6 19.4 20.8 20.8 19.4 4.6 3.2z"/></svg>"#,
   r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="1 1 22 22"><path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z"/></svg>"#,
];

/// Phones draw no SVG, so they show these. The lock has none and shows its text there.
static PNGS: LazyLock<[Option<String>; 4]> = LazyLock::new(|| {
   [
      Some(data_uri(include_bytes!("asset/speaker.png"))),
      Some(data_uri(include_bytes!("asset/muted.png"))),
      Some(data_uri(include_bytes!("asset/deafened.png"))),
      None,
   ]
});

fn data_uri(png: &[u8]) -> String {
   format!("data:image/png;base64,{}", STANDARD.encode(png))
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct Call {
   guild:    Option<u64>,
   channel:  u64,
   muted:    bool,
   deafened: bool,
}

/// What Phoenix's cache says about a call's channel.
#[derive(Clone)]
struct Place {
   name:   Option<String>,
   stage:  bool,
   hidden: bool,
   server: Option<String>,
}

#[derive(Default)]
struct State {
   hooks:      Vec<Subscription>,
   calls:      HashMap<u64, Call>,
   places:     HashMap<u64, Place>,
   loading:    HashSet<u64>,
   members:    Option<Decorator>,
   headers:    Option<Decorator>,
   profile:    Option<Decorator>,
   click:      Option<Mounted>,
   menu:       Option<Action>,
   toolbar:    Option<Action>,
   hidden_too: bool,
   round:      bool,
   /// Round avatars made so far, by their CDN URL.
   rounded:    HashMap<String, String>,
   /// The open popup, and the call it shows.
   popup:      Option<(Mounted, Call)>,
   /// Whether the header icon sits after the time, drawn per message, rather than after the
   /// author's name, drawn per user.
   per_message: bool,
   /// Message to author, for icons drawn per message, and the reverse to redraw them.
   authors:    HashMap<u64, u64>,
   messages:   HashMap<u64, Vec<u64>>,
   finding:    HashSet<u64>,
   /// Messages drawn so far, by channel in order, to tell which Discord groups under the one
   /// before, and each message's channel.
   drawn:      HashMap<u64, BTreeMap<u64, Drawn>>,
   channel_of: HashMap<u64, u64>,
}

#[derive(Clone, Copy)]
struct Drawn {
   author: u64,
   reply:  bool,
}

/// Discord groups a message under the one before it by the same author within this long.
const GROUP_MS: u64 = 7 * 60 * 1000;

/// The milliseconds a snowflake carries, since Discord's epoch: enough to compare two.
const fn snowflake_ms(id: u64) -> u64 {
   id >> 22
}



/// Authors remembered for header icons before the oldest are forgotten.
const KEPT_AUTHORS: usize = 4096;

thread_local! {
   static STATE: RefCell<State> = RefCell::default();
}

impl State {
   fn invalidate(&self, user: Option<u64>) {
      for decorator in [&self.members, &self.profile].into_iter().flatten() {
         decorator.invalidate(user);
      }
      let Some(headers) = &self.headers else {
         return;
      };
      match user {
         Some(user) if self.per_message => {
            for message in self.messages.get(&user).into_iter().flatten() {
               headers.invalidate(Some(*message));
            }
         },
         _ => headers.invalidate(user),
      }
   }

   /// The author of `message` for an icon drawn per message, looked up in the background when
   /// not known yet.
   fn author_of(&mut self, message: u64) -> Option<u64> {
      if let Some(author) = self.authors.get(&message) {
         return Some(*author);
      }
      if self.finding.insert(message) {
         defer(Hook::Author.into(), message);
      }
      None
   }

   /// Whether Discord draws `message` without a header: the message drawn before it in its
   /// channel is by the same author and recent enough, and it is no reply. Unknown counts as not.
   fn grouped(&self, message: u64) -> bool {
      let Some(drawn) = self.channel_of.get(&message).and_then(|channel| self.drawn.get(channel)) else {
         return false;
      };
      let Some(this) = drawn.get(&message) else {
         return false;
      };
      !this.reply
         && drawn.range(..message).next_back().is_some_and(|(&before, previous)| {
            previous.author == this.author
               && snowflake_ms(message).saturating_sub(snowflake_ms(before)) < GROUP_MS
         })
   }

   /// Records a drawn message and returns the one drawn after it, whose grouping may change.
   fn remember_drawn(&mut self, channel: u64, message: u64, drawn: Drawn) -> Option<u64> {
      self.channel_of.insert(message, channel);
      let list = self.drawn.entry(channel).or_default();
      list.insert(message, drawn);
      list.range((Bound::Excluded(message), Bound::Unbounded)).next().map(|(&next, _)| next)
   }

   fn remember_author(&mut self, message: u64, author: u64) {
      if self.authors.len() >= KEPT_AUTHORS {
         self.authors.clear();
         self.messages.clear();
         self.drawn.clear();
         self.channel_of.clear();
      }
      self.authors.insert(message, author);
      self.messages.entry(author).or_default().push(message);
   }

   fn track(&mut self, user: u64, call: Option<Call>) {
      let before = match call {
         Some(call) => self.calls.insert(user, call),
         None => self.calls.remove(&user),
      };
      if before != call {
         self.invalidate(Some(user));
      }
   }

   fn end(&mut self, ended: impl Fn(&Call) -> bool) {
      let gone = self
         .calls
         .iter()
         .filter(|(_, call)| ended(call))
         .map(|(&user, _)| user)
         .collect::<Vec<_>>();
      for user in gone {
         self.track(user, None);
      }
   }

   /// Reads voice states wherever a payload carries them: a bare state, a
   /// `voice_states` list, a list of either, or a `guilds` list of those.
   fn read(&mut self, json: &Value, guild: Option<u64>) {
      match json.kind() {
         Kind::Array => {
            for item in json.items() {
               self.read(&item, guild);
            }
         },
         Kind::Object => {
            let guild = id(json, "guild_id").or_else(|| id(json, "id")).or(guild);
            if let Some(user) = id(json, "user_id") {
               self.track(user, call(json, guild));
            }
            if let Some(states) = json.get("voice_states") {
               self.read(&states, guild);
            }
            if let Some(guilds) = json.get("guilds") {
               self.read(&guilds, None);
            }
         },
         _ => {},
      }
   }

   /// `user`'s call and whether its channel is hidden, unless the settings leave it out. A
   /// channel not read yet counts as shown and is read in the background. Cheap: it runs for
   /// every name drawn.
   fn call(&mut self, user: u64) -> Option<(Call, bool)> {
      let call = *self.calls.get(&user)?;
      let hidden = match self.places.get(&call.channel) {
         Some(place) => place.hidden,
         None => {
            if self.loading.insert(call.channel) {
               defer(Hook::Load.into(), call.channel);
            }
            false
         },
      };
      (!hidden || self.hidden_too).then_some((call, hidden))
   }

   /// `call`, with what the cache says about its channel, for the popup and profiles.
   fn shown(&mut self, user: u64) -> Option<(Call, Option<Place>)> {
      let (call, _) = self.call(user)?;
      Some((call, self.places.get(&call.channel).cloned()))
   }

   fn users_in(&self, channel: u64) -> Vec<u64> {
      self
         .calls
         .iter()
         .filter(|(_, call)| call.channel == channel)
         .map(|(&user, _)| user)
         .collect()
   }

   fn show(&mut self, place: Hook, enabled: bool) {
      let slot = match place {
         Hook::MemberList => &mut self.members,
         Hook::MessageHeaders => &mut self.headers,
         _ => &mut self.profile,
      };
      if !enabled {
         *slot = None;
         return;
      }
      if slot.is_some() {
         return;
      }
      let made = match place {
         Hook::MemberList => decorate(place.into(), Decoration::MemberName.name(), 0),
         Hook::MessageHeaders if self.per_message => {
            decorate(place.into(), Decoration::MessageHeader.name(), 0)
         },
         Hook::MessageHeaders => decorate(place.into(), Decoration::AuthorName.name(), 0),
         _ => add_profile_section(place.into(), "Voice", 0),
      };
      match made {
         Ok(decorator) => *slot = Some(decorator),
         Err(err) => write(Level::Warn, &format!("voice icons are off here: {err:?}")),
      }
   }
}

fn id(json: &Value, key: &str) -> Option<u64> {
   json.get(key)?.unsigned()
}

fn items(json: &Value, key: &str) -> Vec<Value> {
   json.get(key).map(|list| list.items()).unwrap_or_default()
}

/// The call a voice state reports, none once it leaves its channel.
fn call(state: &Value, guild: Option<u64>) -> Option<Call> {
   let flag = |key: &str| state.get(key).and_then(|flag| flag.boolean()).unwrap_or(false);
   Some(Call {
      guild,
      channel: id(state, "channel_id")?,
      muted: flag("self_mute") || flag("mute"),
      deafened: flag("self_deaf") || flag("deaf"),
   })
}

fn unavailable(json: &Value) -> bool {
   json.get("unavailable").and_then(|flag| flag.boolean()) == Some(true)
}

fn text(cell: Option<&Cell>) -> Option<String> {
   match cell? {
      Cell::Text(text) => Some(text.clone()),
      Cell::Integer(n) => Some(n.to_string()),
      _ => None,
   }
}

fn integer(cell: Option<&Cell>) -> i64 {
   match cell {
      Some(Cell::Integer(n)) => *n,
      Some(Cell::Text(text)) => text.parse().unwrap_or(0),
      _ => 0,
   }
}

/// Reads `channel` (and its server's name) from Phoenix's cache.
async fn load_place(channel: u64, guild: Option<u64>) -> Option<Place> {
   let rows = stores::sql(
      "SELECT json_extract(v, '$.name'), json_extract(v, '$.type'), json_extract(v, '$.flags') \
       FROM channels WHERE k GLOB ? LIMIT 1"
         .to_owned(),
      vec![format!("*:{channel:020}")],
   )
   .await
   .ok()?;
   let row = rows.rows.first()?;
   let name = text(row.first());
   let hidden = guild.is_some()
      && (integer(row.get(2)) & OBFUSCATED != 0
         || name.as_deref().is_some_and(|n| PLACEHOLDERS.contains(&n)));
   let server = match guild {
      Some(guild) => stores::sql(
         "SELECT json_extract(v, '$.properties.name') FROM guilds WHERE k = ?".to_owned(),
         vec![format!("{guild:020}")],
      )
      .await
      .ok()
      .and_then(|rows| text(rows.rows.first()?.first())),
      None => None,
   };
   Some(Place {
      name: name.filter(|n| !PLACEHOLDERS.contains(&n.as_str())),
      stage: integer(row.get(1)) == 13,
      hidden,
      server,
   })
}

/// Each of `users` with their avatar's CDN URL and display name, in order, from Phoenix's cache.
async fn people(users: &[u64]) -> Vec<(u64, String, String)> {
   if users.is_empty() {
      return Vec::new();
   }
   let marks = vec!["?"; users.len()].join(",");
   let rows = stores::sql(
      format!(
         "SELECT k, json_extract(v, '$.avatar'), \
          coalesce(json_extract(v, '$.global_name'), json_extract(v, '$.username')) \
          FROM users WHERE k IN ({marks})"
      ),
      users.iter().map(|user| format!("{user:020}")).collect(),
   )
   .await
   .map(|rows| rows.rows)
   .unwrap_or_default();
   let known: HashMap<u64, (Option<String>, Option<String>)> = rows
      .iter()
      .filter_map(|row| Some((text(row.first())?.parse().ok()?, (text(row.get(1)), text(row.get(2))))))
      .collect();
   users
      .iter()
      .map(|&user| {
         let (hash, name) = known.get(&user).cloned().unwrap_or_default();
         let url = match hash {
            Some(hash) => format!("https://cdn.discordapp.com/avatars/{user}/{hash}.png?size=64"),
            // Discord's default avatars, picked by the id's timestamp.
            None => format!("https://cdn.discordapp.com/embed/avatars/{}.png", (user >> 22) % 6),
         };
         (user, url, name.unwrap_or_else(|| user.to_string()))
      })
      .collect()
}

/// `url`'s picture cut to a circle, as a PNG data URI, or none when it can't be had.
async fn round(url: &str) -> Option<String> {
   let response = fetch(Request {
      method:  Method::Get,
      url:     url.to_owned(),
      headers: Vec::new(),
      body:    None,
   })
   .await
   .ok()
   .filter(|response| (200..300).contains(&response.status))?;
   let mut picture = image::load_from_memory_with_format(&response.body, ImageFormat::Png)
      .ok()?
      .to_rgba8();
   let (width, height) = picture.dimensions();
   let (cx, cy, r) = (width as f32 / 2.0, height as f32 / 2.0, width.min(height) as f32 / 2.0);
   for (x, y, pixel) in picture.enumerate_pixels_mut() {
      // One pixel of soft edge, so the circle isn't jagged.
      let distance = ((x as f32 + 0.5 - cx).powi(2) + (y as f32 + 0.5 - cy).powi(2)).sqrt();
      let coverage = (r - distance + 0.5).clamp(0.0, 1.0);
      pixel[3] = (f32::from(pixel[3]) * coverage) as u8;
   }
   let mut png = Vec::new();
   picture.write_to(&mut Cursor::new(&mut png), ImageFormat::Png).ok()?;
   Some(data_uri(&png))
}

/// The picture to draw for `user`: round when the setting asks and it can be made, else
/// Discord's square one. Round ones are kept for the session.
async fn avatar(user: u64, url: String) -> String {
   if !STATE.with_borrow(|state| state.round) {
      return url;
   }
   if let Some(cached) = STATE.with_borrow(|state| state.rounded.get(&url).cloned()) {
      return cached;
   }
   match round(&url).await {
      Some(rounded) => {
         STATE.with_borrow_mut(|state| state.rounded.insert(url, rounded.clone()));
         rounded
      },
      None => {
         write(Level::Warn, &format!("avatar of {user} stays square"));
         url
      },
   }
}

/// Equicord's tooltip: a heading, where, and who is there.
fn heading(place: Option<&Place>) -> String {
   match place {
      Some(p) if p.hidden => format!("In a hidden {} channel", if p.stage { "stage" } else { "voice" }),
      _ => "In Voice Chat".to_owned(),
   }
}

fn location(call: &Call, place: Option<&Place>) -> String {
   match call.guild {
      Some(_) => format!(
         "{} › 🔊 {}",
         place.and_then(|p| p.server.clone()).unwrap_or_else(|| "A server".to_owned()),
         place.and_then(|p| p.name.clone()).unwrap_or_else(|| "hidden channel".to_owned())
      ),
      None => "In a DM call".to_owned(),
   }
}

fn row(label: &str) -> Choice {
   Choice {
      label:  label.to_owned(),
      icon:   None,
      danger: false,
   }
}

fn node(tag: Hook, component: &Component) -> Result<Node, UiError> {
   Node::create(tag.into(), component)
}

fn stack(gap: Space, align: Align, wrap: bool) -> Stack {
   Stack { gap, align, wrap }
}

/// The popup Equicord shows on hover: a dialog with where they are, round avatars of who is
/// there, and Go to channel.
async fn popup(user: u64) {
   let Some((call, cached)) = STATE.with_borrow_mut(|state| state.shown(user)) else {
      write(Level::Warn, &format!("popup: user {user} is in no voice channel this plugin knows of"));
      return;
   };
   // A server's name missing means its read failed earlier: read it again.
   let place = match cached {
      Some(place) if call.guild.is_none() || place.server.is_some() => Some(place),
      _ => {
         let loaded = load_place(call.channel, call.guild).await;
         STATE.with_borrow_mut(|state| {
            if let Some(place) = &loaded {
               state.places.insert(call.channel, place.clone());
            }
         });
         loaded
      },
   };
   let users = STATE.with_borrow(|state| state.users_in(call.channel));
   let mut chips = Vec::new();
   for (user, url, name) in people(&users[..users.len().min(MAX_LISTED)]).await {
      chips.push((avatar(user, url).await, name));
   }
   let more = users.len().saturating_sub(chips.len());
   match show_popup(&call, place.as_ref(), &chips, more) {
      Ok(dialog) => STATE.with_borrow_mut(|state| state.popup = Some((dialog, call))),
      Err(err) => write(Level::Warn, &format!("popup: could not open: {err:?}")),
   }
}

/// `chips` are each person's picture and name.
fn show_popup(call: &Call, place: Option<&Place>, chips: &[(String, String)], more: usize) -> Result<Mounted, UiError> {
   let root = node(Hook::PopupRoot, &Component::Column(stack(Space::Md, Align::Stretch, false)))?;
   root.insert(
      &node(Hook::PopupRoot, &Component::Text(Text {
         value: location(call, place),
         style: TextStyle::Body,
         color: None,
      }))?,
      None,
   );
   // Sunbird's popups have no hover tooltips, so each name sits beside its picture.
   let faces = node(Hook::PopupRoot, &Component::Row(stack(Space::Md, Align::Center, true)))?;
   for (url, name) in chips {
      let chip = node(Hook::PopupRoot, &Component::Row(stack(Space::Xs, Align::Center, false)))?;
      if let Ok(face) = node(Hook::PopupRoot, &Component::Image(Image {
         url:    url.clone(),
         width:  24,
         height: 24,
      })) {
         chip.insert(&face, None);
      }
      chip.insert(
         &node(Hook::PopupRoot, &Component::Text(Text {
            value: name.clone(),
            style: TextStyle::Body,
            color: None,
         }))?,
         None,
      );
      faces.insert(&chip, None);
   }
   if more > 0 {
      faces.insert(
         &node(Hook::PopupRoot, &Component::Text(Text {
            value: format!("+{more}"),
            style: TextStyle::Muted,
            color: None,
         }))?,
         None,
      );
   }
   root.insert(&faces, None);
   let footer = node(Hook::PopupRoot, &Component::Row(stack(Space::Sm, Align::Stretch, false)))?;
   for (tag, label, style) in [
      (Hook::PopupClose, "Close", ButtonStyle::Secondary),
      (Hook::GoTo, "Go to channel", ButtonStyle::Primary),
   ] {
      footer.insert(
         &node(tag, &Component::Button(Button {
            label: label.to_owned(),
            icon: None,
            style,
            active: false,
            disabled: false,
         }))?,
         None,
      );
   }
   open_dialog(
      &Dialog {
         title:    heading(place),
         subtitle: None,
         size:     DialogSize::Small,
      },
      &root,
      Some(&footer),
   )
}

fn icon(call: &Call, hidden: bool) -> Rendered {
   // Discord shows deafened over muted.
   let (look, color, text) = if hidden {
      (Look::Locked, GREY, "\u{1F512}")
   } else if call.deafened {
      (Look::Deafened, RED, "\u{1F507}")
   } else if call.muted {
      (Look::Muted, RED, "\u{1F507}")
   } else {
      (Look::Speaker, GREEN, "\u{1F50A}")
   };
   Rendered {
      pieces: vec![Piece {
         text:  text.to_owned(),
         color: Some(color),
         icons: vec![Glyph {
            art:   GlyphArt::Svg(SVGS[look as usize].to_owned()),
            color: Some(color),
            uri:   PNGS[look as usize].clone(),
         }],
      }],
      tint:   None,
   }
}

struct UserVoiceShow;

#[sunbird_sdk::plugin(
   grants: [gateway, http],
   description: "Shows a voice icon next to people in a voice channel, hidden ones included; click it after a message's time to see where they are",
   version: "0.6.0",
   author: "Nuckyz, LordElias, omaw (Equicord UserVoiceShow); Renan Giuliasse, amaanq (Sunbird voice-indicator); Sunbird port",
   tags: Hook,
   settings: Options,
)]
impl Plugin for UserVoiceShow {
   async fn init() -> Result<(), String> {
      let all = Filter {
         channel: None,
         guild:   None,
         author:  None,
      };
      let mut hooks = vec![subscribe(Hook::Voice.into(), Event::VoiceStateUpdate.name(), all)?];
      // The rest only add starting points and cleanup, and some builds lack them.
      for (hook, event) in [
         (Hook::Supplemental, Event::ReadySupplemental.name()),
         (Hook::Guild, Event::GuildCreate.name()),
         (Hook::GuildLeave, Event::GuildDelete.name()),
         (Hook::Batch, Event::VoiceStateUpdateBatch.name()),
         (Hook::Passive, Event::PassiveUpdateV2.name()),
         (Hook::CallCreate, Event::CallCreate.name()),
         (Hook::CallDelete, Event::CallDelete.name()),
      ] {
         match subscribe(hook.into(), event, all) {
            Ok(subscription) => hooks.push(subscription),
            Err(err) => write(Level::Warn, &format!("{event} is not tracked: {err:?}")),
         }
      }
      let click = add_message_click(Hook::MessageHeaders.into())
         .map_err(|err| write(Level::Warn, &format!("header icons can't be clicked: {err:?}")))
         .ok();
      let menu = add_menu_action(Hook::Menu.into(), MenuTarget::User, &MenuAction {
         row:         row("In Voice Chat…"),
         priority:    0,
         conditional: true,
         children:    Vec::new(),
      })
      .map_err(|err| write(Level::Warn, &format!("no In Voice Chat row: {err:?}")))
      .ok();
      // Hovering a message shows this button when its author is in voice: hover, then click.
      let action = MessageAction {
         row:         Choice {
            label:  "In Voice Chat".to_owned(),
            icon:   Some(Icon::Mana("Headphones".to_owned())),
            danger: false,
         },
         priority:    0,
         conditional: true,
         children:    Vec::new(),
      };
      let toolbar = add_message_button(Hook::Toolbar.into(), &action)
         .map_err(|err| write(Level::Warn, &format!("no In Voice Chat button: {err:?}")))
         .ok();
      let options = Options::load();
      STATE.with_borrow_mut(|state| {
         state.hooks = hooks;
         state.click = click;
         state.menu = menu;
         state.toolbar = toolbar;
         state.hidden_too = options.hidden_channels;
         state.per_message = options.clickable_icon;
         state.round = options.round_avatars;
         state.show(Hook::MemberList, options.member_list);
         state.show(Hook::MessageHeaders, options.message_headers);
         state.show(Hook::Profile, options.profile);
      });
      Ok(())
   }

   async fn gateway_event(tag: Hook, payload: &Payload) {
      let json = payload.json();
      STATE.with_borrow_mut(|state| {
         match tag {
            Hook::Voice | Hook::Guild | Hook::Batch | Hook::CallCreate => state.read(&json, None),
            Hook::Supplemental => {
               // Every server's calls as of login, so it replaces what a reconnect missed.
               state.end(|call| call.guild.is_some());
               state.read(&json, None);
            },
            Hook::Passive => {
               // Voice changes in servers that are not open, as deltas.
               let Some(guild) = id(&json, "guild_id") else {
                  return;
               };
               for voice in items(&json, "updated_voice_states") {
                  if let Some(user) = id(&voice, "user_id") {
                     state.track(user, call(&voice, Some(guild)));
                  }
               }
               for user in items(&json, "removed_voice_states") {
                  if let Some(user) = user.unsigned()
                     && state.calls.get(&user).is_some_and(|call| call.guild == Some(guild))
                  {
                     state.track(user, None);
                  }
               }
            },
            // An outage marks a guild or call unavailable while it goes on.
            Hook::GuildLeave if !unavailable(&json) => {
               if let Some(guild) = id(&json, "id") {
                  state.end(|call| call.guild == Some(guild));
               }
            },
            Hook::CallDelete if !unavailable(&json) => {
               if let Some(channel) = id(&json, "channel_id") {
                  state.end(|call| call.channel == channel);
               }
            },
            _ => {},
         }
      });
   }

   fn render(tag: Hook, id: u64) -> Option<Rendered> {
      STATE.with_borrow_mut(|state| {
         if tag == Hook::Profile {
            let (call, place) = state.shown(id)?;
            return Some(Rendered {
               pieces: vec![Piece {
                  text:  format!("{}\n{}", heading(place.as_ref()), location(&call, place.as_ref())),
                  color: None,
                  icons: Vec::new(),
               }],
               tint:   None,
            });
         }
         let user = if tag == Hook::MessageHeaders && state.per_message {
            let author = state.author_of(id)?;
            if state.grouped(id) {
               return None;
            }
            author
         } else {
            id
         };
         let (call, hidden) = state.call(user)?;
         Some(icon(&call, hidden))
      })
   }

   fn message_clicked(_tag: Hook, message: &Message) -> bool {
      // Asked about every click on any message, so it answers at once.
      if clicked_decoration().is_none_or(|hit| hit.decorator != u32::from(Hook::MessageHeaders)) {
         return false;
      }
      let Some(author) = message.author().and_then(|author| author.id()) else {
         return false;
      };
      // The dialog waits on the user, so it runs off the UI thread.
      defer(Hook::Popup.into(), author);
      true
   }

   fn action_visible(_tag: Hook, message: &Message) -> bool {
      let Some(author) = message.author().and_then(|author| author.id()) else {
         return false;
      };
      STATE.with_borrow_mut(|state| state.call(author).is_some())
   }

   async fn message_action(_tag: Hook, _child: Option<u32>, message: &Message) {
      if let Some(author) = message.author().and_then(|author| author.id()) {
         popup(author).await;
      }
   }

   fn menu_action_visible(_tag: Hook, target: MenuTarget, id: u64) -> bool {
      target == MenuTarget::User && STATE.with_borrow_mut(|state| state.call(id).is_some())
   }

   async fn menu_action(_tag: Hook, _child: Option<u32>, _target: MenuTarget, id: u64) {
      popup(id).await;
   }

   async fn ui_event(tag: Hook, event: UiEvent, _place: Spot) {
      match (tag, event) {
         (Hook::GoTo, UiEvent::Press) => {
            if let Some((_, call)) = STATE.with_borrow_mut(|state| state.popup.take()) {
               let server = call.guild.map_or_else(|| "@me".to_owned(), |guild| guild.to_string());
               if let Err(err) = open_url(&format!("discord://-/channels/{server}/{}", call.channel)) {
                  write(Level::Warn, &format!("could not open the channel: {err:?}"));
               }
            }
         },
         (Hook::PopupClose, UiEvent::Press) | (Hook::PopupRoot, UiEvent::Dismissed) => {
            STATE.with_borrow_mut(|state| state.popup = None);
         },
         _ => {},
      }
   }

   async fn deferred(tag: Hook, id: u64) {
      match tag {
         Hook::Popup => popup(id).await,
         Hook::Author => {
            // As Discord drew it: Phoenix's cache keeps few messages.
            let message = stores::find_message(id).await;
            let author = message.as_ref().and_then(|m| m.author()).and_then(|author| author.id());
            let channel = message.as_ref().and_then(|m| m.channel());
            // A reply always shows its header, whoever wrote the message before.
            let reply = message.as_ref().is_some_and(|m| m.reply_to().is_some());
            STATE.with_borrow_mut(|state| {
               state.finding.remove(&id);
               let Some(author) = author else {
                  return;
               };
               state.remember_author(id, author);
               let next = channel.and_then(|channel| state.remember_drawn(channel, id, Drawn { author, reply }));
               if let Some(headers) = &state.headers {
                  headers.invalidate(Some(id));
                  // The message after it may be grouped under it now.
                  if let Some(next) = next {
                     headers.invalidate(Some(next));
                  }
               }
            });
         },
         Hook::Load => {
            let guild = STATE.with_borrow(|state| {
               state.calls.values().find(|call| call.channel == id).and_then(|call| call.guild)
            });
            let place = load_place(id, guild).await;
            STATE.with_borrow_mut(|state| {
               state.loading.remove(&id);
               if let Some(place) = place {
                  state.places.insert(id, place);
                  for user in state.users_in(id) {
                     state.invalidate(Some(user));
                  }
               }
            });
         },
         _ => {},
      }
   }

   async fn setting_changed(key: OptionsKey, options: Options) {
      STATE.with_borrow_mut(|state| {
         match key {
            OptionsKey::MemberList => state.show(Hook::MemberList, options.member_list),
            OptionsKey::MessageHeaders => state.show(Hook::MessageHeaders, options.message_headers),
            OptionsKey::RoundAvatars => state.round = options.round_avatars,
            OptionsKey::ClickableIcon => {
               // The icon moves between places: take it down and draw it in the new one.
               state.per_message = options.clickable_icon;
         state.round = options.round_avatars;
               state.show(Hook::MessageHeaders, false);
               state.show(Hook::MessageHeaders, options.message_headers);
            },
            OptionsKey::Profile => state.show(Hook::Profile, options.profile),
            OptionsKey::HiddenChannels => {
               state.hidden_too = options.hidden_channels;
         state.per_message = options.clickable_icon;
         state.round = options.round_avatars;
               state.invalidate(None);
            },
         }
      });
   }
}
