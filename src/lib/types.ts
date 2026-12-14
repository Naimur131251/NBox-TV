export type Category =
  | "Bangla"
  | "News"
  | "Sports"
  | "Movies"
  | "Music"
  | "Kids"
  | "Entertainment"
  | "Indian"
  | "International";

export interface Channel {
  id: string;
  number: number;
  name: string;
  logo: string | null;
  category: Category;
  country: string | null;
  quality: string | null; // e.g. "1080p", "720p", "HD"
  streamUrl: string;
  proxyUrl: string;
  /** Up to 3 stream URLs for this channel, best quality first.
   *  streamUrls[0] === streamUrl; the rest are alternates the player
   *  tries when the primary is dead. proxyUrls[i] proxies streamUrls[i]. */
  streamUrls: string[];
  proxyUrls: string[];
  /** "hls" = direct stream; "youtube" = official YouTube live embed */
  streamType: "hls" | "youtube";
  youtubeChannelId: string | null;
}

export interface ChannelsResponse {
  channels: Channel[];
  counts: Record<string, number>;
  total: number;
  generatedAt: string;
}

export const CATEGORIES: { key: Category | "All"; label: string }[] = [
  { key: "All", label: "সব চ্যানেল" },
  { key: "Bangla", label: "বাংলা" },
  { key: "News", label: "খবর" },
  { key: "Sports", label: "খেলাধুলা" },
  { key: "Movies", label: "সিনেমা" },
  { key: "Music", label: "গান" },
  { key: "Kids", label: "শিশু" },
  { key: "Entertainment", label: "বিনোদন" },
  { key: "Indian", label: "Indian" },
  { key: "International", label: "আন্তর্জাতিক" },
];

export const CATEGORY_LABEL: Record<Category, string> = {
  Bangla: "বাংলা",
  News: "খবর",
  Sports: "খেলাধুলা",
  Movies: "সিনেমা",
  Music: "গান",
  Kids: "শিশু",
  Entertainment: "বিনোদন",
  Indian: "Indian",
  International: "আন্তর্জাতিক",
};
