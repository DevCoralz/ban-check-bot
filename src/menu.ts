// The bot's main menu and the temporary mail screens, in the same card style
// as the ban check results. Inline buttons use the only three colours Telegram
// accepts: "primary" (blue), "success" (green) and "danger" (red).
import { InlineKeyboard } from "grammy";
import type { InboxMessage } from "./emailnator.js";
import type { Track } from "./appleMusic.js";
import type { FreeFireProfile } from "./freeFire.js";
import type { XvItem } from "./xvideos.js";
import type { MediaMode } from "./downloader.js";
import type { ImageRatio, ImageStyle } from "./creator.js";
import type { DnsInfo, DomainInfo, HeaderScan, IpInfo, PhoneInfo } from "./devtools.js";
import { RATIO_LABEL, STYLE_LABEL } from "./creator.js";
import type { VoiceCharacter, VoiceGender, VoiceSettings, VoiceTone } from "./voice.js";
import type { LikeSummary } from "./freeFireLikes.js";
import type { MailAccount, MailPrefs } from "./tempMailStore.js";
import { box, escapeHtml, quote, tinyCaps as t } from "./lib/tinycaps.js";
import { em } from "./lib/emoji.js";

export type ButtonStyle = "primary" | "success" | "danger";

function button(
  keyboard: InlineKeyboard,
  text: string,
  data: string,
  style: ButtonStyle,
): InlineKeyboard {
  // grammY's button type does not know `style` yet; Telegram accepts it.
  const value = { text, callback_data: data, style };
  keyboard.add(value as unknown as Parameters<InlineKeyboard["add"]>[0]);
  return keyboard;
}

export function menuKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `🔎 ${t("Check number")}`, "menu:check", "primary").row();
  button(keyboard, `📬 ${t("Gmail generator")}`, "menu:mail", "success").row();
  button(keyboard, `🎵 ${t("Music")}`, "menu:music", "danger").row();
  button(keyboard, `🎮 ${t("Free Fire")}`, "menu:ff", "primary");
  button(keyboard, `📥 ${t("Downloader")}`, "menu:dl", "success").row();
  button(keyboard, `🎬 ${t("MP4 to MP3")}`, "menu:conv", "danger").row();
  button(keyboard, `🗣 ${t("Text to voice")}`, "menu:voice", "primary").row();
  button(keyboard, `🖼 ${t("Image gen")}`, "menu:img", "success");
  button(keyboard, `🎬 ${t("Video gen")}`, "menu:vid", "danger").row();
  button(keyboard, `🛠 ${t("Dev tools")}`, "menu:dev", "primary").row();
  return keyboard;
}

export function menuHtml(): string {
  const inner = [
    `<b>${t("What this bot does")}</b>`,
    "",
    `🆓 ${t("Ban check")} · ${t("Free Fire")}`,
    `${t("Free tools.")}`,
    "",
    `<b>${t("Tools")}</b>`,
    `${t("Ban check")}: <code>? +27212345678</code>`,
    `📬 ${t("Gmail")} — ${t("free address, inbox, 24 h")}`,
    `🎵 ${t("Music")} — ${t("search and download a song")}`,
    `📥 ${t("Downloader")} — ${t("TikTok, Instagram, YouTube and more")}`,
    `🎬 ${t("MP4 to MP3")} — ${t("video to audio")}`,
    `🗣 ${t("Text to voice")} — ${t("gender, character, tone")}`,
    `🖼 ${t("Image gen")} — ${t("style and size")}`,
    `🎬 ${t("Video gen")} — ${t("AI clip with sound")}`,
    `🛠 ${t("Dev tools")} — ${t("IP, phone, DNS, WHOIS, headers")}`,
    "",
    `🎁 ${t("Invite")} 4 ${t("friends to unlock the tools")}`,
    `<i>${t("Choose a tool below.")}</i>`,
  ].join("\n");

  return [`${em("sparkle")} <b>${t("Welcome")}</b>`, "", quote(box(inner))].join("\n");
}

function leftText(account: MailAccount, minutesLeft: number): string {
  const hours = Math.floor(minutesLeft / 60);
  const minutes = minutesLeft % 60;
  if (hours <= 0) return `${minutes} ${t("min")}`;
  return `${hours} ${t("h")} ${minutes} ${t("min")}`;
}

function optionList(prefs: MailPrefs): string {
  const list = [
    prefs.plus ? "+ɢᴍᴀɪʟ" : "",
    prefs.dot ? ".ɢᴍᴀɪʟ" : "",
    prefs.googlemail ? "ɢᴏᴏɢʟᴇᴍᴀɪʟ.ᴄᴏᴍ" : "",
    prefs.custom ? t("custom domain") : "",
  ].filter((value) => value.length > 0);
  return list.length > 0 ? list.join(" · ") : t("plain gmail.com");
}

export function mailPanelHtml(
  prefs: MailPrefs,
  account: MailAccount | undefined,
  minutesLeft: number,
): string {
  const inner = account
    ? [
        `<b>${t("Your address")}</b>`,
        `<code>${escapeHtml(account.display)}</code>`,
        `<i>${t("Tap the address to copy it.")}</i>`,
        "",
        `${em("time")} <b>${t("Time left")}</b>`,
        leftText(account, minutesLeft),
        "",
        `<b>${t("Options")}</b>`,
        optionList(prefs),
        "",
        `<i>${t("You can read the inbox of this address only. A new address replaces it, and the old inbox is gone.")}</i>`,
      ].join("\n")
    : [
        `<b>${t("No address yet")}</b>`,
        "",
        t("Tap the button below to get your free address."),
        "",
        `<b>${t("Options")}</b>`,
        optionList(prefs),
        "",
        `<i>${t("Every address lasts 24 hours. The inbox belongs to one address at a time.")}</i>`,
      ].join("\n");

  return [`${em("mail")} <b>${t("Free Gmail")}</b>`, "", quote(box(inner))].join("\n");
}

export function mailKeyboard(prefs: MailPrefs, hasMail: boolean): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `➕ ${t("New address")}`, "mail:new", "primary").row();
  if (hasMail) {
    button(keyboard, `📥 ${t("Inbox")}`, "mail:inbox", "success").row();
  }
  const mark = (on: boolean): string => (on ? "✅" : "▫️");
  button(keyboard, `${mark(prefs.plus)} +ɢᴍᴀɪʟ`, "mail:opt:plus", prefs.plus ? "success" : "danger");
  button(keyboard, `${mark(prefs.dot)} .ɢᴍᴀɪʟ`, "mail:opt:dot", prefs.dot ? "success" : "danger").row();
  button(
    keyboard,
    `${mark(prefs.googlemail)} ɢᴏᴏɢʟᴇᴍᴀɪʟ`,
    "mail:opt:googlemail",
    prefs.googlemail ? "success" : "danger",
  );
  button(
    keyboard,
    `${mark(prefs.custom)} ${t("domain")}`,
    "mail:opt:custom",
    prefs.custom ? "success" : "danger",
  ).row();
  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "primary");
  return keyboard;
}

export function inboxHtml(account: MailAccount, messages: InboxMessage[]): string {
  if (messages.length === 0) {
    const inner = [
      `<code>${escapeHtml(account.display)}</code>`,
      `<i>${t("Tap the address to copy it.")}</i>`,
      "",
      t("The inbox is empty."),
      "",
      `<i>${t("Tap the inbox button again to refresh.")}</i>`,
    ].join("\n");
    return [`${em("inbox")} <b>${t("Inbox")}</b>`, "", quote(box(inner))].join("\n");
  }

  const lines = messages.slice(0, 10).map((message, index) => {
    const subject = message.subject.trim() || t("no subject");
    const sender = message.from.trim() || t("unknown sender");
    const when = message.time.trim() ? ` · ${message.time.trim()}` : "";
    return `${index + 1}. <b>${escapeHtml(subject)}</b>\n   ${escapeHtml(sender)}${escapeHtml(when)}`;
  });

  const inner = [
    `<code>${escapeHtml(account.display)}</code>`,
    `<i>${t("Tap the address to copy it.")}</i>`,
    "",
    ...lines,
  ].join("\n");
  return [
    `${em("inbox")} <b>${t("Inbox")}</b> (${messages.length})`,
    "",
    quote(box(inner)),
    "",
    `<i>${t("Tap a message below to read it.")}</i>`,
  ].join("\n");
}

/** Back to the inbox and the menu from a single opened message. */
export function readKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `⬅️ ${t("Inbox")}`, "mail:inbox", "primary");
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "danger");
  return keyboard;
}

// ---------------------------------------------------------------------------
// Free Fire
// ---------------------------------------------------------------------------

/** Ask the user for a player UID. */
export function ffPromptHtml(): string {
  const inner = [
    `<b>${t("Free Fire profile")}</b>`,
    "",
    t("Send the player UID in a message. Numbers only."),
    "<code>? 228159683</code>",
    "",
    `<i>${t("The bot finds the region itself. The UID is in the player profile in the game.")}</i>`,
  ].join("\n");

  return [`🎮 <b>${t("Free Fire")}</b>`, "", quote(box(inner))].join("\n");
}

export function ffPromptKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "primary");
  return keyboard;
}

/** The profile card. It becomes the caption of the profile image. */
export function ffProfileHtml(profile: FreeFireProfile): string {
  const line = (label: string, value: string): string =>
    value ? `<b>${t(label)}</b>: ${escapeHtml(short(value, 60))}` : "";

  const lines = [
    `<b>${escapeHtml(short(profile.nickname, 40))}</b>`,
    `<code>${escapeHtml(profile.uid)}</code>`,
    "",
    line("Level", profile.level ? String(profile.level) : ""),
    line("Region", profile.region),
    line("BR rank", profile.rank + (profile.rankPoints ? ` · ${profile.rankPoints}` : "")),
    line("CS rank", profile.csRank + (profile.csRankPoints ? ` · ${profile.csRankPoints}` : "")),
    line("Best BR rank", profile.maxRank),
    profile.guild
      ? line("Guild", `${profile.guild.name} · ${profile.guild.members}/${profile.guild.capacity}`)
      : "",
    profile.elitePass ? `${t("Elite Pass")}: ✅` : "",
    line("Likes", profile.liked),
    line("Last login", profile.lastLogin),
    line("Account made", profile.created),
  ].filter((item) => item.length > 0);

  return [`🎮 <b>${t("Free Fire profile")}</b>`, "", quote(box(lines.join("\n")))].join("\n");
}

export function ffProfileKeyboard(uid: string, likes = false): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  // The likes button appears only when we hold guest accounts for the region.
  if (likes) button(keyboard, `❤️ ${t("Send likes")}`, `ff:like:${uid}`, "danger").row();
  button(keyboard, `🔍 ${t("Another UID")}`, "menu:ff", "success");
  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "primary");
  return keyboard;
}

/** The result of a like request. */
export function ffLikeHtml(profile: FreeFireProfile, summary: LikeSummary): string {
  const lines = [
    `<b>${escapeHtml(short(profile.nickname || "Player", 40))}</b>`,
    `<code>${escapeHtml(profile.uid)}</code>`,
    profile.region ? `${t("Region")}: ${escapeHtml(profile.region)}` : "",
    "",
    `${t("Likes sent")}: <b>${summary.sent}</b>`,
    summary.failed > 0 ? `${t("Failed")}: <b>${summary.failed}</b>` : "",
    "",
    `<i>${t("One account can get 100 likes a day. Try again tomorrow.")}</i>`,
  ].filter((line) => line.length > 0);

  return [`❤️ <b>${t("Likes sent")}</b>`, "", quote(box(lines.join("\n")))].join("\n");
}

export function ffLikeKeyboard(uid: string): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `🎮 ${t("Open the profile")}`, `ff:profile:${uid}`, "success").row();
  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "primary");
  return keyboard;
}

// ---------------------------------------------------------------------------
// Downloader
// ---------------------------------------------------------------------------

/** One platform the user can pick in the downloader menu. */
export interface DlSite {
  key: string;
  label: string;
  example: string;
  note: string;
}

export const DL_SITES: DlSite[] = [
  {
    key: "tiktok",
    label: "TikTok",
    example: "https://vm.tiktok.com/ZMabc123/",
    note: t("No watermark. Video, slideshow or audio."),
  },
  {
    key: "instagram",
    label: "Instagram",
    example: "https://www.instagram.com/reel/ABC123/",
    note: t("No watermark. Reels, posts and photos."),
  },
  {
    key: "facebook",
    label: "Facebook",
    example: "https://www.facebook.com/watch/?v=1234567890",
    note: t("Public videos only."),
  },
  {
    key: "youtube",
    label: "YouTube",
    example: "https://youtu.be/ABC123",
    note: t("Shorts and normal videos. A long video is cut into parts."),
  },
  {
    key: "twitter",
    label: "X (Twitter)",
    example: "https://x.com/user/status/1234567890",
    note: t("Video posts."),
  },
  {
    key: "reddit",
    label: "Reddit",
    example: "https://www.reddit.com/r/videos/comments/abc123/",
    note: t("Video posts with sound."),
  },
  {
    key: "xvideos",
    label: "XVideos",
    example: "? tokyo",
    note: t("Send a name to search, or a video link."),
  },
  {
    key: "xnxx",
    label: "XNXX",
    example: "https://www.xnxx.com/video-abc123/",
    note: t("Public videos."),
  },
  {
    key: "pornhub",
    label: "Pornhub",
    example: "https://www.pornhub.com/view_video.php?viewkey=abc123",
    note: t("Public videos."),
  },
  {
    key: "other",
    label: "Other sites",
    example: "https://vimeo.com/123456789",
    note: t("Vimeo, Dailymotion, Twitch, Pinterest, Snapchat, Bilibili, VK and more than 1000 other sites."),
  },
];

export function dlSite(key: string): DlSite | undefined {
  return DL_SITES.find((site) => site.key === key);
}

/** The main downloader card: pick a platform first. */
export function downloaderHtml(): string {
  const inner = [
    `<b>${t("Save a video")}</b>`,
    "",
    t("Choose a platform below, then send the link of the post."),
    t("You can also send any link right away without choosing."),
    "",
    `🔞 <b>${t("XVideos search")}</b>`,
    t("Send a name and choose from the results, 10 at a time."),
    "",
    `<i>${t("TikTok, Instagram and Facebook come without a watermark.")}</i>`,
    `<i>${t("A file above 48 MB is cut into parts and sent in parts.")}</i>`,
    `<i>${t("Private posts need a login, so they do not work.")}</i>`,
  ].join("\n");

  return [`📥 <b>${t("Downloader")}</b>`, "", quote(box(inner))].join("\n");
}

export function downloaderKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  const rows: Array<Array<[string, string, ButtonStyle]>> = [
    [
      ["🎵", "tiktok", "primary"],
      ["📸", "instagram", "success"],
    ],
    [
      ["📘", "facebook", "primary"],
      ["▶️", "youtube", "danger"],
    ],
    [
      ["✖️", "twitter", "primary"],
      ["👽", "reddit", "success"],
    ],
    [
      ["🔞", "xvideos", "danger"],
      ["🔞", "xnxx", "danger"],
    ],
    [
      ["🔞", "pornhub", "danger"],
      ["🌐", "other", "success"],
    ],
  ];
  for (const row of rows) {
    for (const [icon, key, style] of row) {
      const site = dlSite(key);
      if (!site) continue;
      button(keyboard, `${icon} ${t(site.label)}`, `dl:site:${key}`, style);
    }
    keyboard.row();
  }
  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "primary");
  return keyboard;
}

const MODE_LABEL: Record<MediaMode, string> = {
  video: t("Video"),
  audio: t("Audio"),
  image: t("Image"),
};

const MODE_ICON: Record<MediaMode, string> = { video: "🎬", audio: "🎵", image: "🖼" };

/** What each platform can give back. */
const SITE_MODES: Record<string, MediaMode[]> = {
  tiktok: ["video", "audio", "image"],
  instagram: ["video", "audio", "image"],
  facebook: ["video", "audio"],
  youtube: ["video", "audio"],
  twitter: ["video", "audio", "image"],
  reddit: ["video", "audio", "image"],
  xvideos: ["video", "audio"],
  xnxx: ["video"],
  pornhub: ["video"],
  other: ["video", "audio", "image"],
};

export function dlSiteModes(key: string): MediaMode[] {
  return SITE_MODES[key] ?? ["video"];
}

/** The card for one chosen platform: choose video, audio or image. */
export function dlSiteHtml(key: string): string {
  const site = dlSite(key);
  if (!site) return downloaderHtml();
  const modes = dlSiteModes(key).map((mode) => MODE_LABEL[mode]).join(" · ");
  const inner = [
    `<b>${t(site.label)}</b>`,
    "",
    `${t("This platform gives")}: ${modes}`,
    site.note,
    "",
    `<b>${t("Choose what you want")}</b>`,
    t("Then send the link of the post."),
    "",
    `<i>${t("A file above 48 MB is cut into parts and sent in parts.")}</i>`,
  ].join("\n");

  return [`📥 <b>${t("Downloader")}</b>`, "", quote(box(inner))].join("\n");
}

export function dlSiteKeyboard(key: string): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  const styles: ButtonStyle[] = ["primary", "success", "danger"];
  for (const mode of dlSiteModes(key)) {
    const index = dlSiteModes(key).indexOf(mode);
    button(
      keyboard,
      `${MODE_ICON[mode]} ${MODE_LABEL[mode]}`,
      `dl:m:${key}:${mode}`,
      styles[index % styles.length]!,
    ).row();
  }
  button(keyboard, `🔁 ${t("All platforms")}`, "menu:dl", "primary");
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "success");
  return keyboard;
}

/** After a mode is picked: send the link (or a song name for audio). */
export function dlModeHtml(key: string, mode: MediaMode): string {
  const site = dlSite(key);
  const name = site?.label ?? t("Link");
  const lines = [
    `<b>${name} · ${MODE_LABEL[mode]}</b>`,
    "",
    mode === "audio" && (key === "youtube" || key === "other")
      ? t("Send the link, or send a song name.")
      : t("Send the link of the post in a message."),
    `<code>? ${site?.example ?? "https://"}</code>`,
    "",
    mode === "audio" ? t("You get an MP3 audio file.") : "",
    mode === "image" ? t("You get the photos of the post.") : "",
    mode === "video" ? t("You get the video file.") : "",
    "",
    key === "xvideos" ? `<i>${t("You can also send a name to search.")}</i>` : "",
    `<i>${t("A file above 48 MB is cut into parts and sent in parts.")}</i>`,
  ].filter((line) => line.length > 0);

  return [`📥 <b>${t("Downloader")}</b>`, "", quote(box(lines.join("\n")))].join("\n");
}

export function dlModeKeyboard(key: string): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `⬅️ ${dlSite(key)?.label ?? t("Back")}`, `dl:site:${key}`, "primary");
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "success");
  return keyboard;
}

// ---------------------------------------------------------------------------
// MP4 to MP3 converter
// ---------------------------------------------------------------------------

/** Ask the user to send a video file. */
export function converterHtml(): string {
  const inner = [
    `<b>${t("MP4 to MP3")}</b>`,
    "",
    t("Send a video file in a message. The bot sends back the MP3 of its sound."),
    "",
    `<b>${t("Works with")}</b>`,
    "MP4 · MOV · MKV · WEBM · M4A",
    "",
    `<i>${t("Telegram lets a bot download a file up to 20 MB.")}</i>`,
    `<i>${t("The sound comes out as a 192 kbps MP3.")}</i>`,
  ].join("\n");

  return [`🎬 <b>${t("MP4 to MP3")}</b>`, "", quote(box(inner))].join("\n");
}

export function converterKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `🔁 ${t("Another file")}`, "menu:conv", "success");
  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "primary");
  return keyboard;
}

// ---------------------------------------------------------------------------
// Text to voice
// ---------------------------------------------------------------------------

/** Ask the user to pick a voice, then send the words. */
export function voiceHtml(settings: VoiceSettings): string {
  const inner = [
    `<b>${t("Text to voice")}</b>`,
    "",
    t("Pick the voice below, then send the words in a message."),
    "",
    `<b>${t("Your voice")}</b>`,
    `${t("Gender")}: ${t(GENDER_LABEL[settings.gender])}`,
    `${t("Character")}: ${t(CHARACTER_LABEL[settings.character])}`,
    `${t("Tone")}: ${t(TONE_LABEL[settings.tone])}`,
    "",
    `<i>${t("Up to 1200 letters in one message.")}</i>`,
    `<i>${t("Tap a pick again to go back to the plain voice.")}</i>`,
  ].join("\n");

  return [`🗣 <b>${t("Text to voice")}</b>`, "", quote(box(inner))].join("\n");
}

const GENDER_LABEL: Record<VoiceGender, string> = {
  female: "Female",
  male: "Male",
  deep: "Deep voice",
};

const CHARACTER_LABEL: Record<VoiceCharacter, string> = {
  none: "No character",
  trump: "Trump",
  spongebob: "SpongeBob",
  robot: "Robot",
  narrator: "Narrator",
  kid: "Kid",
};

const TONE_LABEL: Record<VoiceTone, string> = {
  normal: "Normal",
  calm: "Calm",
  excited: "Excited",
  whisper: "Whisper",
  angry: "Angry",
};

export function voiceKeyboard(settings: VoiceSettings): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  const mark = (on: boolean): string => (on ? "✅" : "▫️");

  button(keyboard, `${mark(settings.gender === "female")} 👩 ${t("Female")}`, "voice:g:female", "primary");
  button(keyboard, `${mark(settings.gender === "male")} 👨 ${t("Male")}`, "voice:g:male", "success");
  button(keyboard, `${mark(settings.gender === "deep")} 🎙 ${t("Deep")}`, "voice:g:deep", "danger").row();

  button(keyboard, `${mark(settings.character === "trump")} 🇺🇸 ${t("Trump")}`, "voice:c:trump", "primary");
  button(keyboard, `${mark(settings.character === "spongebob")} 🧽 ${t("SpongeBob")}`, "voice:c:spongebob", "success");
  button(keyboard, `${mark(settings.character === "robot")} 🤖 ${t("Robot")}`, "voice:c:robot", "danger").row();
  button(keyboard, `${mark(settings.character === "narrator")} 📖 ${t("Narrator")}`, "voice:c:narrator", "primary");
  button(keyboard, `${mark(settings.character === "kid")} 🧒 ${t("Kid")}`, "voice:c:kid", "success");
  button(keyboard, `${mark(settings.character === "none")} 🚫 ${t("None")}`, "voice:c:none", "danger").row();

  button(keyboard, `${mark(settings.tone === "normal")} 😐 ${t("Normal")}`, "voice:t:normal", "primary");
  button(keyboard, `${mark(settings.tone === "calm")} 😌 ${t("Calm")}`, "voice:t:calm", "success");
  button(keyboard, `${mark(settings.tone === "excited")} 🤩 ${t("Excited")}`, "voice:t:excited", "danger").row();
  button(keyboard, `${mark(settings.tone === "whisper")} 🤫 ${t("Whisper")}`, "voice:t:whisper", "primary");
  button(keyboard, `${mark(settings.tone === "angry")} 😠 ${t("Angry")}`, "voice:t:angry", "danger").row();

  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "success");
  return keyboard;
}

/** Card shown after a voice note is sent. */
export function voiceDoneHtml(
  text: string,
  engine: string,
  chars: number,
  settings: VoiceSettings,
): string {
  const inner = [
    `<b>${t("Voice ready")}</b>`,
    "",
    `<blockquote>${escapeHtml(text.length > 160 ? `${text.slice(0, 159)}…` : text)}</blockquote>`,
    "",
    `${t("Gender")}: ${t(GENDER_LABEL[settings.gender])}`,
    `${t("Character")}: ${t(CHARACTER_LABEL[settings.character])}`,
    `${t("Tone")}: ${t(TONE_LABEL[settings.tone])}`,
    `${t("Letters")}: <b>${chars}</b>`,
    `${t("Engine")}: <b>${escapeHtml(engine)}</b>`,
  ].join("\n");

  return [`🗣 <b>${t("Text to voice")}</b>`, "", quote(box(inner))].join("\n");
}

// ---------------------------------------------------------------------------
// Image and video maker
// ---------------------------------------------------------------------------

export interface CreatorView {
  style: ImageStyle;
  ratio: ImageRatio;
}

const STYLE_ICON: Record<ImageStyle, string> = {
  photo: "📷",
  anime: "🌸",
  "3d": "🧊",
  cyber: "🌃",
  cartoon: "🎨",
  painting: "🖌",
};

const RATIO_ICON: Record<ImageRatio, string> = {
  square: "⬜",
  portrait: "📱",
  landscape: "🖥",
};

function styleButtons(keyboard: InlineKeyboard, view: CreatorView, prefix: string): void {
  const styles: ImageStyle[] = ["photo", "anime", "3d", "cyber", "cartoon", "painting"];
  const colors: ButtonStyle[] = ["primary", "success", "danger"];
  styles.forEach((style, index) => {
    const mark = view.style === style ? "✅" : "▫️";
    button(keyboard, `${mark} ${STYLE_ICON[style]} ${t(STYLE_LABEL[style])}`, `${prefix}:s:${style}`, colors[index % 3]!);
    if (index % 3 === 2) keyboard.row();
  });
}

function ratioButtons(keyboard: InlineKeyboard, view: CreatorView, prefix: string): void {
  const ratios: ImageRatio[] = ["square", "portrait", "landscape"];
  const colors: ButtonStyle[] = ["primary", "success", "danger"];
  ratios.forEach((ratio, index) => {
    const mark = view.ratio === ratio ? "✅" : "▫️";
    button(keyboard, `${mark} ${RATIO_ICON[ratio]} ${t(RATIO_LABEL[ratio])}`, `${prefix}:r:${ratio}`, colors[index]!);
  });
  keyboard.row();
}

/** Ask for a picture description after the style and size are picked. */
export function imageHtml(view: CreatorView): string {
  const inner = [
    `<b>${t("Image gen")}</b>`,
    "",
    t("Pick a style and a size, then send the description of the picture."),
    "<code>? a lion in the rain, neon city behind</code>",
    "",
    `<b>${t("Your picks")}</b>`,
    `${t("Style")}: ${t(STYLE_LABEL[view.style])}`,
    `${t("Size")}: ${t(RATIO_LABEL[view.ratio])}`,
    "",
    `<i>${t("Up to 400 letters. The picture comes in about 10 seconds.")}</i>`,
  ].join("\n");

  return [`🖼 <b>${t("Image gen")}</b>`, "", quote(box(inner))].join("\n");
}

export function imageKeyboard(view: CreatorView): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  styleButtons(keyboard, view, "img");
  ratioButtons(keyboard, view, "img");
  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "success");
  return keyboard;
}

/** Ask for a clip description after the style and size are picked. */
export function videoHtml(view: CreatorView): string {
  const inner = [
    `<b>${t("Video gen")}</b>`,
    "",
    t("Pick a style and a size, then send the description of the clip."),
    "<code>? a motorbike riding through a desert at sunset</code>",
    "",
    `<b>${t("Your picks")}</b>`,
    `${t("Style")}: ${t(STYLE_LABEL[view.style])}`,
    `${t("Size")}: ${t(RATIO_LABEL[view.ratio])}`,
    "",
    `<b>${t("How it is made")}</b>`,
    t("The service makes the clip in one go, with its own sound."),
    "",
    `<i>${t("It takes a few seconds. The clip has its own sound.")}</i>`,
  ].join("\n");

  return [`🎬 <b>${t("Video gen")}</b>`, "", quote(box(inner))].join("\n");
}

export function videoKeyboard(view: CreatorView): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  styleButtons(keyboard, view, "vid");
  ratioButtons(keyboard, view, "vid");
  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "success");
  return keyboard;
}

/** Card shown above/after the picture. */
export function imageDoneHtml(prompt: string, view: CreatorView, seed: number): string {
  const inner = [
    `<b>${t("Picture ready")}</b>`,
    "",
    `<blockquote>${escapeHtml(short(prompt, 200))}</blockquote>`,
    `${t("Style")}: ${t(STYLE_LABEL[view.style])}`,
    `${t("Size")}: ${t(RATIO_LABEL[view.ratio])}`,
    `${t("Seed")}: <code>${seed}</code>`,
  ].join("\n");

  return [`🖼 <b>${t("Image gen")}</b>`, "", quote(box(inner))].join("\n");
}

/** Card shown after the video. */
export function videoDoneHtml(prompt: string, view: CreatorView): string {
  const inner = [
    `<b>${t("Video ready")}</b>`,
    "",
    `<blockquote>${escapeHtml(short(prompt, 200))}</blockquote>`,
    `${t("Style")}: ${t(STYLE_LABEL[view.style])}`,
    `${t("Size")}: ${t(RATIO_LABEL[view.ratio])}`,
  ].join("\n");

  return [`🎬 <b>${t("Video gen")}</b>`, "", quote(box(inner))].join("\n");
}

/** Buttons that stay under a finished picture or video. */
export function creatorDoneKeyboard(tool: "img" | "vid"): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `🔁 ${t("Another one")}`, tool === "img" ? "menu:img" : "menu:vid", "success").row();
  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "primary");
  return keyboard;
}

/** Ask for a name to search on XVideos. */
export function xvPromptHtml(): string {
  const inner = [
    `<b>${t("Search XVideos")}</b>`,
    "",
    t("Send a name or a few words in a message."),
    "<code>? tokyo</code>",
    "",
    `<i>${t("You get 10 results at a time. Tap Next for the next 10. Tap one to download it.")}</i>`,
    `<i>${t("You can also send a full video link.")}</i>`,
  ].join("\n");

  return [`🔞 <b>${t("XVideos")}</b>`, "", quote(box(inner))].join("\n");
}

export function xvPromptKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `⬅️ ${t("Back")}`, "menu:dl", "primary");
  return keyboard;
}

/** The search list. `items` is the 10 results on this page. */
export function xvResultsHtml(query: string, items: XvItem[], page: number): string {
  const lines = items.map((item, index) => {
    const facts = [item.quality, item.duration].filter((value) => value.length > 0).join(" · ");
    const head = `${page * 10 + index + 1}. <b>${escapeHtml(short(item.title, 55))}</b>`;
    return facts ? `${head}\n   <i>${escapeHtml(facts)}</i>` : head;
  });

  const inner = [
    `<b>${t("Results for")}</b>`,
    escapeHtml(short(query, 60)),
    `${t("Page")} ${page + 1}`,
    "",
    ...lines,
  ].join("\n");

  return [`🔞 <b>${t("XVideos")}</b>`, "", quote(box(inner))].join("\n");
}

/** `start` is the index of the first button in the full result list. */
export function xvResultsKeyboard(
  items: XvItem[],
  start: number,
  hasPrev: boolean,
  hasNext: boolean,
): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  items.forEach((item, index) => {
    button(
      keyboard,
      `⬇️ ${start + index + 1}. ${short(item.title, 40)}`.slice(0, 64),
      `xv:dl:${start + index}`,
      "primary",
    ).row();
  });
  if (hasPrev) button(keyboard, `⬅️ ${t("Back")}`, `xv:page:${start / 10 - 1}`, "success");
  if (hasNext) button(keyboard, `➡️ ${t("Next")}`, `xv:page:${start / 10 + 1}`, "success");
  if (hasPrev || hasNext) keyboard.row();
  button(keyboard, `🔎 ${t("New search")}`, "dl:xv", "danger");
  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "primary");
  return keyboard;
}

/** The card that stays after a file, with the audio and link buttons. */
export function downloadDoneHtml(
  title: string,
  platform: string,
  extra: string[],
): string {
  const lines = [
    `<b>${escapeHtml(short(title, 90))}</b>`,
    `${t("From")}: ${escapeHtml(platform)}`,
    ...extra.filter((line) => line.length > 0),
    "",
    t("The file is above."),
  ].filter((line) => line.length > 0);

  return [`✅ <b>${t("Download ready")}</b>`, "", quote(box(lines.join("\n")))].join("\n");
}

export function downloadDoneKeyboard(hasAudio: boolean, source: string): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  if (hasAudio) button(keyboard, `🎵 ${t("Audio only")}`, "dl:audio", "success").row();
  if (source) keyboard.url(`🔗 ${t("Open the post")}`, source).row();
  button(keyboard, `🔁 ${t("Another link")}`, "menu:dl", "primary");
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "danger");
  return keyboard;
}

// ---------------------------------------------------------------------------
// Dev tools (OSINT, DNS, domain and header checks)
// ---------------------------------------------------------------------------

export function devHtml(): string {
  const inner = [
    `<b>${t("Dev tools")}</b>`,
    "",
    `🛰 <b>${t("IP OSINT")}</b>`,
    t("Send an IP address and get its country, city, provider and network."),
    "",
    `📱 <b>${t("Phone OSINT")}</b>`,
    t("Send a number with the country code. Get the country, the format and the public WhatsApp profile."),
    "",
    `🧭 <b>${t("DNS records")}</b>`,
    t("Send a domain and get its A, AAAA, CNAME, NS, MX and TXT records."),
    "",
    `🗂 <b>${t("Domain data")}</b>`,
    t("Send a domain and get the registrar, the dates and the name servers."),
    "",
    `🛡 <b>${t("Header check")}</b>`,
    t("Send a website link and see its status, its server and the security headers it misses."),
    "",
    `🌐 <b>${t("Website picture")}</b>`,
    t("Send a website link and get a picture of the page."),
    "",
    `<i>${t("These tools read public information only. They are free and need no account.")}</i>`,
  ].join("\n");

  return [`🛠 <b>${t("Dev tools")}</b>`, "", quote(box(inner))].join("\n");
}

export function devKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `🛰 ${t("IP OSINT")}`, "dev:ip", "primary");
  button(keyboard, `📱 ${t("Phone OSINT")}`, "dev:phone", "success").row();
  button(keyboard, `🧭 ${t("DNS records")}`, "dev:dns", "danger");
  button(keyboard, `🗂 ${t("Domain data")}`, "dev:whois", "primary").row();
  button(keyboard, `🛡 ${t("Header check")}`, "dev:head", "success");
  button(keyboard, `🌐 ${t("Website picture")}`, "dev:shot", "danger").row();
  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "primary");
  return keyboard;
}

/** One row of buttons that goes back to the dev tools card. */
function devBack(keyboard: InlineKeyboard): InlineKeyboard {
  button(keyboard, `🛠 ${t("Dev tools")}`, "menu:dev", "success");
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "primary");
  return keyboard;
}

export function ipPromptHtml(): string {
  const inner = [
    `<b>${t("IP OSINT")}</b>`,
    "",
    t("Send an IP address in a message."),
    "<code>? 8.8.8.8</code>",
    "",
    `<i>${t("The bot shows the country, the city, the provider and whether the address belongs to a host or a proxy.")}</i>`,
  ].join("\n");

  return [`🛰 <b>${t("IP OSINT")}</b>`, "", quote(box(inner))].join("\n");
}

export function ipPromptKeyboard(): InlineKeyboard {
  return devBack(new InlineKeyboard());
}

export function ipCardHtml(info: IpInfo): string {
  const line = (label: string, value: string | number | undefined): string =>
    value === undefined || value === "" ? "" : `<b>${t(label)}</b>: ${escapeHtml(String(value))}`;
  const place = [info.city, info.region, info.country].filter((item) => item).join(", ");
  const inner = [
    `<code>${escapeHtml(info.ip)}</code>`,
    info.type ? `<i>${escapeHtml(info.type)}</i>` : "",
    "",
    line("Place", place),
    line("Postal code", info.postal),
    line("Time zone", info.timezone),
    info.latitude !== undefined && info.longitude !== undefined
      ? `<b>${t("Position")}</b>: <code>${info.latitude}, ${info.longitude}</code>`
      : "",
    "",
    line("Provider", info.isp),
    line("Organisation", info.org),
    line("ASN", info.asn ? `AS${info.asn}` : undefined),
    line("Hosting", info.isHosting ? t("yes") : t("no")),
    line("Proxy or VPN", info.isProxy ? t("yes") : t("no")),
  ].filter((item) => item.length > 0);

  return [`🛰 <b>${t("IP OSINT")}</b>`, "", quote(box(inner.join("\n")))].join("\n");
}

export function ipCardKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `🔁 ${t("Another IP")}`, "dev:ip", "success").row();
  return devBack(keyboard);
}

export function phonePromptHtml(): string {
  const inner = [
    `<b>${t("Phone OSINT")}</b>`,
    "",
    t("Send the number with the country code. Digits and a plus sign only."),
    "<code>? +6281234567890</code>",
    "",
    `<i>${t("The bot shows the country and the format, then the public WhatsApp name, about text and picture.")}</i>`,
  ].join("\n");

  return [`📱 <b>${t("Phone OSINT")}</b>`, "", quote(box(inner))].join("\n");
}

export function phonePromptKeyboard(): InlineKeyboard {
  return devBack(new InlineKeyboard());
}

export function phoneCardHtml(
  info: PhoneInfo,
  profile?: { name?: string; about?: string; publicProfile: boolean },
  error?: string,
): string {
  const inner = [
    `<b>${escapeHtml(info.e164)}</b>`,
    "",
    info.country ? `<b>${t("Country")}</b>: ${escapeHtml(`${info.flag ?? ""} ${info.country}`.trim())}` : "",
    info.callingCode ? `<b>${t("Calling code")}</b>: <code>${escapeHtml(info.callingCode)}</code>` : "",
    `<b>${t("National part")}</b>: <code>${escapeHtml(info.national)}</code>`,
    info.plausible ? `${t("Length")}: ✅` : `${t("Length")}: ✖`,
    "",
    profile?.name ? `<b>${t("WhatsApp name")}</b>: ${escapeHtml(short(profile.name, 60))}` : "",
    profile?.about ? `<b>${t("About")}</b>: ${escapeHtml(short(profile.about, 120))}` : "",
    profile
      ? profile.publicProfile
        ? `${t("Public profile")}: ✅`
        : t("The WhatsApp profile is private.")
      : error
        ? `<i>${t("WhatsApp data")}: ${escapeHtml(short(error, 100))}</i>`
        : "",
    "",
    `<i>${t("The profile picture of the number is above, when WhatsApp shows one.")}</i>`,
  ].filter((item) => item.length > 0);

  return [`📱 <b>${t("Phone OSINT")}</b>`, "", quote(box(inner.join("\n")))].join("\n");
}

export function phoneCardKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `🔁 ${t("Another number")}`, "dev:phone", "success").row();
  return devBack(keyboard);
}

export function dnsPromptHtml(): string {
  const inner = [
    `<b>${t("DNS records")}</b>`,
    "",
    t("Send a domain in a message."),
    "<code>? example.com</code>",
    "",
    `<i>${t("The bot asks for A, AAAA, CNAME, NS, MX and TXT records.")}</i>`,
  ].join("\n");

  return [`🧭 <b>${t("DNS records")}</b>`, "", quote(box(inner))].join("\n");
}

export function dnsPromptKeyboard(): InlineKeyboard {
  return devBack(new InlineKeyboard());
}

export function dnsCardHtml(info: DnsInfo): string {
  const groups = ["A", "AAAA", "CNAME", "NS", "MX", "TXT"];
  const lines: string[] = [`<b>${escapeHtml(info.domain)}</b>`, ""];
  for (const type of groups) {
    const records = info.records.filter((record) => record.type === type);
    if (records.length === 0) continue;
    lines.push(`<b>${type}</b>`);
    for (const record of records.slice(0, 6)) {
      lines.push(`<code>${escapeHtml(short(record.data, 90))}</code>`);
    }
    if (records.length > 6) lines.push(`<i>+${records.length - 6}</i>`);
  }
  if (lines.length === 2) lines.push(t("No records found."));

  return [`🧭 <b>${t("DNS records")}</b>`, "", quote(box(lines.join("\n")))].join("\n");
}

export function dnsCardKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `🔁 ${t("Another domain")}`, "dev:dns", "success").row();
  return devBack(keyboard);
}

export function whoisPromptHtml(): string {
  const inner = [
    `<b>${t("Domain data")}</b>`,
    "",
    t("Send a domain in a message."),
    "<code>? example.com</code>",
    "",
    `<i>${t("The bot reads the public registration data: registrar, dates, status and name servers.")}</i>`,
  ].join("\n");

  return [`🗂 <b>${t("Domain data")}</b>`, "", quote(box(inner))].join("\n");
}

export function whoisPromptKeyboard(): InlineKeyboard {
  return devBack(new InlineKeyboard());
}

export function whoisCardHtml(info: DomainInfo): string {
  const inner = [
    `<b>${escapeHtml(info.domain)}</b>`,
    "",
    info.registrar ? `<b>${t("Registrar")}</b>: ${escapeHtml(short(info.registrar, 60))}` : "",
    info.created ? `<b>${t("Created")}</b>: ${escapeHtml(info.created)}` : "",
    info.updated ? `<b>${t("Changed")}</b>: ${escapeHtml(info.updated)}` : "",
    info.expires ? `<b>${t("Expires")}</b>: ${escapeHtml(info.expires)}` : "",
    info.status.length > 0 ? `<b>${t("Status")}</b>: ${escapeHtml(short(info.status.join(", "), 140))}` : "",
    info.nameservers.length > 0
      ? `<b>${t("Name servers")}</b>: ${escapeHtml(info.nameservers.join(", "))}`
      : "",
  ].filter((item) => item.length > 0);

  return [`🗂 <b>${t("Domain data")}</b>`, "", quote(box(inner.join("\n")))].join("\n");
}

export function whoisCardKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `🔁 ${t("Another domain")}`, "dev:whois", "success").row();
  return devBack(keyboard);
}

export function headPromptHtml(): string {
  const inner = [
    `<b>${t("Header check")}</b>`,
    "",
    t("Send a website link in a message."),
    "<code>? https://example.com</code>",
    "",
    `<i>${t("The bot shows the answer code, the server and the security headers the site misses.")}</i>`,
  ].join("\n");

  return [`🛡 <b>${t("Header check")}</b>`, "", quote(box(inner))].join("\n");
}

export function headPromptKeyboard(): InlineKeyboard {
  return devBack(new InlineKeyboard());
}

export function headCardHtml(scan: HeaderScan): string {
  const inner = [
    `<b>${escapeHtml(short(scan.finalUrl, 80))}</b>`,
    "",
    `<b>${t("Answer")}</b>: <code>${scan.status}</code>`,
    scan.server ? `<b>${t("Server")}</b>: ${escapeHtml(short(scan.server, 50))}` : "",
    scan.poweredBy ? `<b>${t("Powered by")}</b>: ${escapeHtml(short(scan.poweredBy, 50))}` : "",
    scan.contentType ? `<b>${t("Content")}</b>: ${escapeHtml(scan.contentType)}` : "",
    "",
    `<b>${t("Security headers")}</b>`,
    scan.present.length > 0 ? `✅ ${escapeHtml(scan.present.join(", "))}` : "",
    scan.missing.length > 0 ? `✖ ${escapeHtml(scan.missing.join(", "))}` : `${t("None missing")} ✅`,
    scan.missing.includes("HSTS") ? `<i>${t("No HSTS: the site can be reached over plain HTTP.")}</i>` : "",
    scan.missing.includes("CSP") ? `<i>${t("No CSP: the site has no rule against injected scripts.")}</i>` : "",
    scan.cookies.length > 0 ? "" : "",
    scan.cookies.length > 0 ? `<b>${t("Cookies")}</b>: ${escapeHtml(scan.cookies.join(", "))}` : "",
  ].filter((item) => item.length > 0);

  return [`🛡 <b>${t("Header check")}</b>`, "", quote(box(inner.join("\n")))].join("\n");
}

export function headCardKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `🔁 ${t("Another site")}`, "dev:head", "success").row();
  return devBack(keyboard);
}

export type ShotDevice = "desktop" | "mobile";

const SHOT_LABEL: Record<ShotDevice, string> = { desktop: "Desktop", mobile: "Mobile" };

export function shotHtml(device: ShotDevice): string {
  const inner = [
    `<b>${t("Website picture")}</b>`,
    "",
    t("Pick the screen size, then send the website link."),
    `<code>? https://example.com</code>`,
    "",
    `${t("Screen")}: ${t(SHOT_LABEL[device])}`,
  ].join("\n");

  return [`🌐 <b>${t("Website picture")}</b>`, "", quote(box(inner))].join("\n");
}

export function shotKeyboard(device: ShotDevice): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  const mark = (on: boolean): string => (on ? "✅" : "▫️");
  button(keyboard, `${mark(device === "desktop")} 🖥 ${t("Desktop")}`, "shot:d:desktop", "primary");
  button(keyboard, `${mark(device === "mobile")} 📱 ${t("Mobile")}`, "shot:d:mobile", "success").row();
  return devBack(keyboard);
}

// ---------------------------------------------------------------------------
// Music
// ---------------------------------------------------------------------------

const MAX_LABEL = 60;

function short(text: string, limit = MAX_LABEL): string {
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

/** Ask the user for a song name. */
export function musicPromptHtml(): string {
  const inner = [
    `<b>${t("Find a song")}</b>`,
    "",
    t("Send the song name or the artist name in a message."),
    "<code>? Alone</code>",
    "<code>? Marshmello Alone</code>",
    "",
    `<i>${t("Then choose the song from the list and the bot sends the audio file.")}</i>`,
  ].join("\n");

  return [`🎵 <b>${t("Music")}</b>`, "", quote(box(inner))].join("\n");
}

export function musicPromptKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "primary");
  return keyboard;
}

/** The five results, as a list with one button per song. */
export function musicResultsHtml(query: string, tracks: Track[]): string {
  const lines = tracks.map((track, index) => {
    const mark = track.explicit ? " 🔞" : "";
    return `${index + 1}. <b>${escapeHtml(short(track.title, 90))}</b>${mark}\n   ${escapeHtml(short(track.artist, 90))}`;
  });

  const inner = [
    `<b>${t("Results for")}</b>`,
    escapeHtml(short(query, 90)),
    "",
    ...lines,
  ].join("\n");

  return [
    `🎵 <b>${t("Music")}</b> (${tracks.length})`,
    "",
    quote(box(inner)),
    "",
    `<i>${t("Tap a song below to get the file.")}</i>`,
  ].join("\n");
}

/** One button per result; the index maps to the last search we ran. */
export function musicResultsKeyboard(tracks: Track[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  tracks.forEach((track, index) => {
    const mark = track.explicit ? "🔞" : "🎧";
    button(
      keyboard,
      `${mark} ${index + 1}. ${short(track.title, 40)}`.slice(0, 64),
      `music:dl:${index}`,
      "primary",
    ).row();
  });
  button(keyboard, `🔍 ${t("Search again")}`, "menu:music", "success");
  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "danger");
  return keyboard;
}

/** The card that stays after the audio file. */
export function musicDoneHtml(title: string, artist: string, duration: string): string {
  const inner = [
    `<b>${escapeHtml(short(title, 90))}</b>`,
    escapeHtml(short(artist, 90)),
    duration ? `${t("Length")}: ${escapeHtml(duration)}` : "",
    "",
    `${t("The audio file is above.")}`,
  ]
    .filter((line) => line.length > 0)
    .join("\n");

  return [`✅ <b>${t("Download ready")}</b>`, "", quote(box(inner))].join("\n");
}

export function musicDoneKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `🔍 ${t("Search again")}`, "menu:music", "success");
  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "primary");
  return keyboard;
}

/** One button per listed message; the index maps to the last list we fetched. */
export function inboxKeyboard(messages: InboxMessage[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  messages.slice(0, 10).forEach((message, index) => {
    const label = `📩 ${index + 1}. ${message.subject.trim() || t("no subject")}`.slice(0, 64);
    button(keyboard, label, `mail:read:${index}`, "primary").row();
  });
  button(keyboard, `🔄 ${t("Refresh")}`, "mail:inbox", "success");
  button(keyboard, `⬅️ ${t("Back")}`, "menu:mail", "danger");
  return keyboard;
}

// ---------------------------------------------------------------------------
// Invite gate
// ---------------------------------------------------------------------------

/** The invite card. It shows the link and how many friends still must join. */
export function inviteHtml(joined: number, needed: number, link: string): string {
  const left = Math.max(0, needed - joined);
  const inner = [
    `<b>${t("Invite and unlock")}</b>`,
    "",
    t("Invite 4 friends to use the bot. A friend counts after they join the channels."),
    "",
    `${t("Joined with your link")}: <b>${joined}</b> / ${needed}`,
    left > 0 ? `${t("Still to join")}: <b>${left}</b>` : `✅ ${t("Unlocked")}`,
  ].join("\n");

  return [
    `🎁 <b>${t("Invite")}</b>`,
    "",
    quote(box(inner)),
    "",
    `<b>${t("Your invite link")}</b>`,
    `<code>${escapeHtml(link)}</code>`,
    `<i>${t("Tap the link to copy it, then send it to a friend.")}</i>`,
  ].join("\n");
}

export function inviteKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "primary");
  return keyboard;
}
