export type Category =
  | "Bangla"
  | "News"
  | "Sports"
  | "Movies"
  | "Music"
  | "Kids"
  | "Entertainment"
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
  { key: "All", label: "All" },
  { key: "Bangla", label: "Bangla" },
  { key: "News", label: "News" },
  { key: "Sports", label: "Sports" },
  { key: "Movies", label: "Movies" },
  { key: "Music", label: "Music" },
  { key: "Kids", label: "Kids" },
  { key: "Entertainment", label: "Entertainment" },
  { key: "International", label: "International" },
];

export const CATEGORY_LABEL: Record<Category, string> = {
  Bangla: "Bangla",
  News: "News",
  Sports: "Sports",
  Movies: "Movies",
  Music: "Music",
  Kids: "Kids",
  Entertainment: "Entertainment",
  International: "International",
};
