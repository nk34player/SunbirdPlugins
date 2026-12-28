//! Port of Equicord's PetPet: `/petpet` makes a headpat GIF of someone's avatar or a picked
//! image and sends it. Equicord leaves the GIF in the upload box for you to send; Phoenix's
//! upload box can't take a file from a plugin, so this reserves an upload and sends it, the
//! way Sunbird's own clip-upload does.

use std::{
   cell::RefCell,
   collections::VecDeque,
   io::Cursor,
   rc::Rc,
};

use image::{
   Delay,
   Frame,
   ImageFormat,
   Rgba,
   RgbaImage,
   codecs::gif::{
      GifEncoder,
      Repeat,
   },
   imageops::{
      self,
      FilterType,
   },
};
use sunbird::plugin::{
   commands::{
      Branch,
      Command,
      CommandOption,
      CommandShape,
      Invocation,
      OptionKind,
      OptionValue,
      Outcome,
      Subcommand,
      declare_command,
   },
   discord::{
      Response,
      get,
   },
   discord_write::{
      Write,
      WriteMethod,
      send_as,
   },
   host::{
      current_user,
      defer,
   },
   http::{
      Method,
      Request,
      fetch,
   },
   types::Place,
   ui::toast,
};

const FRAMES: usize = 10;
const FRAME_URL: &str = "https://raw.githubusercontent.com/VenPlugs/petpet/main/frames/pet";
const GIF: &str = "image/gif";

#[derive(sunbird_sdk::FromJson)]
struct User {
   id:     String,
   avatar: Option<String>,
}

/// What `/users/{id}/profile` answers. `/users/{id}` alone is for bots.
#[derive(sunbird_sdk::FromJson)]
struct Profile {
   user: User,
}

#[derive(sunbird_sdk::ToJson)]
struct Reservation<'a> {
   files: Vec<Reserved<'a>>,
}

#[derive(sunbird_sdk::ToJson)]
struct Reserved<'a> {
   id:        &'a str,
   filename:  &'a str,
   file_size: usize,
}

#[derive(sunbird_sdk::FromJson)]
struct Slots {
   attachments: Vec<Slot>,
}

#[derive(sunbird_sdk::FromJson)]
struct Slot {
   upload_url:      String,
   upload_filename: String,
}

#[derive(sunbird_sdk::ToJson)]
struct Message<'a> {
   content:     &'a str,
   attachments: Vec<Sent<'a>>,
}

#[derive(sunbird_sdk::ToJson)]
struct Sent<'a> {
   id:                &'a str,
   filename:          &'a str,
   uploaded_filename: &'a str,
}

/// Where the picture comes from.
enum Source {
   User(u64),
   Bytes(Vec<u8>),
}

struct Job {
   source:     Source,
   delay_ms:   u32,
   resolution: u32,
   channel:    u64,
   me:         u64,
}

thread_local! {
   static COMMAND: RefCell<Option<Command>> = const { RefCell::new(None) };
   static JOBS: RefCell<VecDeque<Job>> = const { RefCell::new(VecDeque::new()) };
   /// The hand frames, fetched once and shared by every pet after.
   static HANDS: RefCell<Option<Rc<[RgbaImage]>>> = const { RefCell::new(None) };
}

async fn download(url: String) -> Result<Vec<u8>, String> {
   match fetch(Request {
      method: Method::Get,
      url,
      headers: Vec::new(),
      body: None,
   })
   .await
   {
      Ok(response) if (200..300).contains(&response.status) => Ok(response.body),
      Ok(response) => Err(format!("a download failed ({})", response.status)),
      Err(_) => Err("a download failed".to_owned()),
   }
}

async fn hands() -> Result<Rc<[RgbaImage]>, String> {
   if let Some(cached) = HANDS.with_borrow(Clone::clone) {
      return Ok(cached);
   }
   let mut frames = Vec::with_capacity(FRAMES);
   for i in 0..FRAMES {
      let bytes = download(format!("{FRAME_URL}{i}.gif")).await?;
      let frame = image::load_from_memory_with_format(&bytes, ImageFormat::Gif)
         .map_err(|_| "a hand frame is not a GIF".to_owned())?;
      frames.push(frame.to_rgba8());
   }
   let frames: Rc<[RgbaImage]> = frames.into();
   HANDS.set(Some(Rc::clone(&frames)));
   Ok(frames)
}

/// The avatar of `user` as Discord's CDN serves it, or their default one.
async fn avatar(user: u64) -> Result<Vec<u8>, String> {
   let response: Response = get(format!("/users/{user}/profile?with_mutual_guilds=false"))
      .await
      .map_err(|_| "Could not ask Discord about that user".to_owned())?;
   if !(200..300).contains(&response.status) {
      return Err(format!("Discord would not show that user ({})", response.status));
   }
   let user = Profile::parse(&response.body)
      .map(|profile| profile.user)
      .ok_or("Discord's answer about that user had no user in it")?;
   let url = match user.avatar {
      Some(hash) => format!("https://cdn.discordapp.com/avatars/{}/{hash}.png?size=256", user.id),
      None => {
         let id: u64 = user.id.parse().unwrap_or(0);
         format!("https://cdn.discordapp.com/embed/avatars/{}.png", (id >> 22) % 6)
      },
   };
   download(url).await
}

/// The headpat GIF, after Equicord's: the avatar squished in time with the hand.
fn render(picture: &RgbaImage, hands: &[RgbaImage], resolution: u32, delay_ms: u32) -> Result<Vec<u8>, String> {
   let size = resolution as f32;
   let mut out = Vec::new();
   {
      let mut encoder = GifEncoder::new_with_speed(Cursor::new(&mut out), 10);
      encoder.set_repeat(Repeat::Infinite).map_err(|e| e.to_string())?;
      for (i, hand) in hands.iter().enumerate() {
         let j = if i < FRAMES / 2 { i } else { FRAMES - i } as f32;
         let (width, height) = (0.8 + j * 0.02, 0.8 - j * 0.05);
         let (x, y) = ((1.0 - width) * 0.5 + 0.1, 1.0 - height - 0.08);
         let mut canvas = RgbaImage::from_pixel(resolution, resolution, Rgba([0, 0, 0, 0]));
         let squished = imageops::resize(
            picture,
            (width * size).round().max(1.0) as u32,
            (height * size).round().max(1.0) as u32,
            FilterType::Triangle,
         );
         imageops::overlay(&mut canvas, &squished, (x * size) as i64, (y * size) as i64);
         let hand = imageops::resize(hand, resolution, resolution, FilterType::Triangle);
         imageops::overlay(&mut canvas, &hand, 0, 0);
         encoder
            .encode_frame(Frame::from_parts(canvas, 0, 0, Delay::from_numer_denom_ms(delay_ms, 1)))
            .map_err(|e| e.to_string())?;
      }
   }
   Ok(out)
}

fn accepted(response: Response) -> Result<String, String> {
   if (200..300).contains(&response.status) {
      Ok(response.body)
   } else {
      Err(format!("Discord refused the upload ({})", response.status))
   }
}

/// Reserves an upload, puts the GIF there, and sends the message using it.
async fn send(gif: Vec<u8>, channel: u64, me: u64) -> Result<(), String> {
   let filename = "petpet.gif";
   let reservation = Reservation {
      files: vec![Reserved {
         id: "0",
         filename,
         file_size: gif.len(),
      }],
   };
   let slots = send_as(me, Write {
      method: WriteMethod::Post,
      path:   format!("/channels/{channel}/attachments"),
      body:   Some(reservation.to_json()),
   })
   .await
   .map_err(|_| "Could not reach Discord".to_owned())
   .and_then(accepted)?;
   let slot = Slots::parse(&slots)
      .and_then(|s| s.attachments.into_iter().next())
      .ok_or("Discord gave the GIF no place to upload to")?;
   match fetch(Request {
      method:  Method::Put,
      url:     slot.upload_url.clone(),
      headers: vec![("Content-Type".to_owned(), GIF.to_owned())],
      body:    Some(gif),
   })
   .await
   {
      Ok(response) if (200..300).contains(&response.status) => {},
      // The error would quote the upload URL, which lets anyone write to it.
      _ => return Err("The upload failed, so nothing was sent".to_owned()),
   }
   let message = Message {
      content:     "",
      attachments: vec![Sent {
         id: "0",
         filename,
         uploaded_filename: &slot.upload_filename,
      }],
   };
   send_as(me, Write {
      method: WriteMethod::Post,
      path:   format!("/channels/{channel}/messages"),
      body:   Some(message.to_json()),
   })
   .await
   .map_err(|_| "Discord didn't answer, so check whether it was sent".to_owned())
   .and_then(accepted)
   .map(drop)
}

async fn run(job: Job) -> Result<(), String> {
   let bytes = match job.source {
      Source::User(user) => avatar(user).await?,
      Source::Bytes(bytes) => bytes,
   };
   let picture = image::load_from_memory(&bytes)
      .map_err(|_| "That picture is not a PNG, JPEG, GIF or WebP".to_owned())?
      .to_rgba8();
   let hands = hands().await?;
   let gif = render(&picture, &hands, job.resolution, job.delay_ms)?;
   send(gif, job.channel, job.me).await
}

fn option(name: &str, description: &str, kind: OptionKind) -> CommandOption {
   CommandOption {
      name: name.to_owned(),
      description: description.to_owned(),
      kind,
      ..Default::default()
   }
}

struct PetPet;

#[sunbird_sdk::plugin(
   grants: [discord_write, http],
   description: "Adds /petpet, which sends a headpat GIF of someone's avatar or a picture",
   version: "0.1.3",
   author: "Ven, u32 (Equicord PetPet), Sunbird port",
)]
impl Plugin for PetPet {
   async fn init() -> Result<(), String> {
      // Desktop opens a file picker for any command declaring an attachment option, so the
      // picture gets its own subcommand and `/petpet user` never asks for a file.
      let tuning = || {
         vec![
            CommandOption {
               min_value: Some(20.0),
               max_value: Some(1000.0),
               ..option("delay", "Milliseconds per frame, 20 or more (default 20)", OptionKind::Integer)
            },
            CommandOption {
               min_value: Some(32.0),
               max_value: Some(512.0),
               ..option("resolution", "Width and height in pixels (default 128)", OptionKind::Integer)
            },
         ]
      };
      let subcommand = |name: &str, description: &str, first: CommandOption| {
         Branch::Subcommand(Subcommand {
            name:        name.to_owned(),
            description: description.to_owned(),
            options:     [vec![CommandOption { required: true, ..first }], tuning()].concat(),
         })
      };
      let command = declare_command(
         0,
         "petpet",
         "Sends a headpat GIF of someone's avatar or a picture",
         None,
         &CommandShape::Subcommands(vec![
            subcommand("user", "Pets someone's avatar", option("user", "Whose avatar to pet", OptionKind::User)),
            subcommand("image", "Pets a picture you pick", option("image", "The picture to pet", OptionKind::Attachment)),
         ]),
      )
      .map_err(|err| format!("no /petpet: {err:?}"))?;
      COMMAND.set(Some(command));
      Ok(())
   }

   async fn invoked(_tag: u32, invocation: Invocation, place: Place) -> Outcome {
      let (mut source, mut delay_ms, mut resolution) = (None, 20, 128);
      for argument in invocation.arguments {
         match (argument.name.as_str(), argument.value) {
            (_, OptionValue::Attachment(file)) => source = Some(Source::Bytes(file.bytes)),
            ("user", OptionValue::User(user)) if source.is_none() => source = Some(Source::User(user)),
            ("delay", OptionValue::Integer(ms)) => delay_ms = ms.clamp(20, 1000) as u32,
            ("resolution", OptionValue::Integer(px)) => resolution = px.clamp(32, 512) as u32,
            _ => {},
         }
      }
      let Some(channel) = place.channel else {
         return Outcome::Reply("Open a channel first".to_owned());
      };
      let Some(source) = source else {
         return Outcome::Reply("Give a user or a picture to pet".to_owned());
      };
      let Some(me) = current_user() else {
         return Outcome::Reply("Discord has not signed in yet".to_owned());
      };
      JOBS.with_borrow_mut(|jobs| {
         jobs.push_back(Job {
            source,
            delay_ms,
            resolution,
            channel,
            me,
         });
      });
      // The work runs after the command returns, so the message box isn't held up.
      defer(0, 0);
      Outcome::None
   }

   async fn deferred(_tag: u32, _id: u64) {
      if let Some(job) = JOBS.with_borrow_mut(VecDeque::pop_front) {
         toast("Petting…");
         if let Err(why) = run(job).await {
            toast(&why);
         }
      }
   }
}
