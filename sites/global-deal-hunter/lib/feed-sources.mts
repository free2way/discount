import { XMLParser } from "fast-xml-parser";
import type { Deal } from "@/components/deal-dashboard";
import { assessDealQuality } from "./deal-quality.mts";
import { canonicalKey } from "./deal-identity.ts";

export type FeedSourceDefinition = {
  id: string;
  name: string;
  url: string;
  format: "linuxdo_markdown" | "feed" | "epic_json" | "v2ex_json" | "telegram_html" | "reddit_json";
  allowedHosts: string[];
  categoryHint?: Deal["category"];
  sourceType?: Deal["source_type"];
  sourceSubreddit?: string;
  sourceAccount?: string;
};

export type FeedItem = {
  url: string;
  title: string;
  summary: string;
  publishedAt: number | null;
  expiresAt: number | null;
};

export type FeedSourceResult = {
  source: FeedSourceDefinition;
  ok: boolean;
  finalUrl: string | null;
  items: FeedItem[];
  error: string | null;
  attempts: number;
  responseMs: number;
  retryAt?: number;
};

export type ReviewCandidate = {
  key: string;
  source_id: string;
  source_name: string;
  source_url: string;
  title: string;
  summary: string;
  published_at: string | null;
  expires_at: string | null;
  relevance_score: number;
  risk_score: number;
  risk_flags: string[];
  reasons: string[];
  review_status: "queued" | "rejected";
};

// Source selection and parsing rules are adapted from PerkRadar and
// freebie-radar (both MIT).
// See THIRD_PARTY_NOTICES.md. URLs are fixed so callers cannot turn the
// scanner into an arbitrary network fetcher.
const FIXED_FEED_SOURCE_DEFINITIONS: FeedSourceDefinition[] = [
  {
    id: "linuxdo",
    name: "LINUX DO 福利羊毛",
    url: "https://r.jina.ai/https://linux.do/c/welfare/36.rss",
    format: "linuxdo_markdown",
    allowedHosts: ["linux.do"],
  },
  {
    id: "linuxdo_resource",
    name: "LINUX DO 资源荟萃",
    url: "https://r.jina.ai/https://linux.do/c/resource/14.rss",
    format: "linuxdo_markdown",
    allowedHosts: ["linux.do"],
  },
  {
    id: "v2ex",
    name: "V2EX 推广",
    url: "https://www.v2ex.com/feed/promotions.xml",
    format: "feed",
    allowedHosts: ["v2ex.com"],
  },
  {
    id: "v2ex_free",
    name: "V2EX 免费赠送",
    url: "https://www.v2ex.com/api/topics/show.json?node_name=free",
    format: "v2ex_json",
    allowedHosts: ["v2ex.com"],
  },
  {
    id: "epic",
    name: "Epic Games",
    url: "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=zh-CN&country=CN&allowCountries=CN",
    format: "epic_json",
    allowedHosts: ["store.epicgames.com"],
  },
  {
    id: "nodeseek",
    name: "NodeSeek 福利情报",
    url: "https://rss.nodeseek.com/",
    format: "feed",
    allowedHosts: ["nodeseek.com"],
    categoryHint: "cloud",
  },
  {
    id: "deepflood",
    name: "DeepFlood AI 与实用资源",
    url: "https://deepflood.com/rss.xml",
    format: "feed",
    allowedHosts: ["deepflood.com"],
  },
  {
    id: "nodeloc",
    name: "NodeLoc 中文羊毛与 VPS",
    url: "https://www.nodeloc.com/latest.rss",
    format: "feed",
    allowedHosts: ["nodeloc.com"],
    categoryHint: "cloud",
  },
  {
    id: "appinn",
    name: "小众软件",
    url: "https://www.appinn.com/feed/",
    format: "feed",
    allowedHosts: ["appinn.com"],
  },
  {
    id: "ghxi",
    name: "果核剥壳",
    url: "https://www.ghxi.com/feed",
    format: "feed",
    allowedHosts: ["ghxi.com"],
  },
  {
    id: "iplaysoft",
    name: "异次元软件世界",
    url: "https://www.iplaysoft.com/feed",
    format: "feed",
    allowedHosts: ["iplaysoft.com"],
  },
  {
    id: "slickdeals",
    name: "Slickdeals Frontpage",
    url: "https://feeds.feedburner.com/SlickdealsnetFP",
    format: "feed",
    allowedHosts: ["slickdeals.net"],
  },
  {
    id: "reddit_freebies",
    name: "Reddit r/freebies",
    url: "https://oauth.reddit.com/r/freebies/new?limit=25",
    format: "reddit_json",
    allowedHosts: ["reddit.com", "redd.it"],
    sourceType: "reddit",
    sourceSubreddit: "freebies",
  },
  {
    id: "reddit_tech_deals",
    name: "Reddit IT / VPS / Crypto / Hosting",
    url: "https://oauth.reddit.com/r/selfhosted+VPS+webhosting+CryptoAirdrops/new?limit=50",
    format: "reddit_json",
    allowedHosts: ["reddit.com", "redd.it"],
    sourceType: "reddit",
    sourceSubreddit: "selfhosted+VPS+webhosting+CryptoAirdrops",
  },
  {
    id: "producthunt",
    name: "Product Hunt",
    url: "https://www.producthunt.com/feed",
    format: "feed",
    allowedHosts: ["producthunt.com"],
  },
  {
    id: "telegram_freegames",
    name: "Telegram 免费游戏情报",
    url: "https://t.me/s/freegamesnews",
    format: "telegram_html",
    allowedHosts: ["t.me"],
    categoryHint: "software",
    sourceType: "community",
    sourceAccount: "freegamesnews",
  },
  {
    id: "telegram_cn_deals",
    name: "Telegram 中文科技与羊毛",
    url: "https://t.me/s/zaihuapd",
    format: "telegram_html",
    allowedHosts: ["t.me"],
    sourceType: "community",
    sourceAccount: "zaihuapd",
  },
];

function optionalXiaohongshuSource(): FeedSourceDefinition[] {
  const raw = process.env.XHS_RSS_URL?.trim();
  if (!raw) return [];
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password) return [];
    return [{
      id: "xiaohongshu_connector",
      name: "小红书福利搜索（登录态连接器）",
      url: url.toString(),
      format: "feed",
      allowedHosts: ["xiaohongshu.com", "xhslink.com"],
      sourceType: "community",
    }];
  } catch {
    return [];
  }
}

export const FEED_SOURCE_DEFINITIONS: FeedSourceDefinition[] = [
  ...FIXED_FEED_SOURCE_DEFINITIONS,
  ...optionalXiaohongshuSource(),
];

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  trimValues: true,
  textNodeName: "#text",
  processEntities: false,
});

const RFC822_DATE = /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} [+-]\d{4}\b/;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_RESPONSE_CHARS = 1_500_000;
const MAX_FEED_ITEMS = 2_000;
const MAX_DASHBOARD_ITEMS_PER_SOURCE = 12;
const MIN_PUBLISH_TIME = Date.parse("2000-01-01T00:00:00.000Z");

function cleanText(value: string, limit: number) {
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, decimal: string) => String.fromCodePoint(Number.parseInt(decimal, 10)))
    .replace(/\u001b?\[(?:\d{1,2};?)+m/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);
}

function nodeText(node: unknown): string {
  if (node == null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).filter(Boolean).join(" ");
  if (typeof node === "object") {
    const record = node as Record<string, unknown>;
    if ("#text" in record) return nodeText(record["#text"]);
  }
  return "";
}

function linkValue(node: unknown): string {
  if (typeof node === "string") return node.trim();
  if (Array.isArray(node)) {
    const alternate = node.find((entry) => entry && typeof entry === "object" && (entry as Record<string, unknown>)["@_rel"] === "alternate");
    return linkValue(alternate ?? node[0]);
  }
  if (node && typeof node === "object") {
    const href = (node as Record<string, unknown>)["@_href"];
    if (typeof href === "string") return href.trim();
    return nodeText(node).trim();
  }
  return "";
}

function list(node: unknown): unknown[] {
  if (node == null) return [];
  return Array.isArray(node) ? node : [node];
}

function safeTime(value: unknown): number | null {
  const raw = nodeText(value).trim();
  if (!raw) return null;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed) || parsed < MIN_PUBLISH_TIME) return null;
  return parsed;
}

export function canonicalFeedUrl(raw: string): string {
  if (raw.length > 2_048) throw new Error("链接过长");
  const url = new URL(raw.trim());
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("无效链接");
  url.hash = "";
  url.hostname = url.hostname.toLowerCase().replace(/^www\./, "");
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|spm$|spm_|ref$|fbclid$|gclid$|mc_)/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
  return url.toString();
}

function onAllowedHost(rawUrl: string, source: FeedSourceDefinition): string | null {
  try {
    const normalized = canonicalFeedUrl(rawUrl);
    const host = new URL(normalized).hostname;
    return source.allowedHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`)) ? normalized : null;
  } catch {
    return null;
  }
}

export function parseLinuxDoMarkdown(markdown: string): FeedItem[] {
  if (!markdown.includes("linux.do/t/topic/")) throw new Error("返回内容不是 LINUX DO 福利列表，可能被阻断");
  const items: FeedItem[] = [];
  for (const chunk of markdown.split(/^### \[/m).slice(1)) {
    const titleEnd = chunk.indexOf("](");
    if (titleEnd < 0) continue;
    const title = cleanText(chunk.slice(0, titleEnd), 300);
    const urlMatch = /^\]\((https?:\/\/linux\.do\/t\/topic\/\d+)\)/.exec(chunk.slice(titleEnd));
    const dateMatch = RFC822_DATE.exec(chunk);
    const publishedAt = dateMatch ? Date.parse(dateMatch[0]) : Number.NaN;
    if (!title || !urlMatch || !Number.isFinite(publishedAt)) continue;
    items.push({ url: urlMatch[1], title, summary: "", publishedAt, expiresAt: null });
  }
  if (!items.length) throw new Error("未能从 LINUX DO Markdown 解析出条目");
  return items;
}

type V2exTopic = {
  id?: number;
  title?: string;
  url?: string;
  content?: string;
  content_rendered?: string;
  created?: number;
};

export function parseV2exTopics(payload: unknown, now: number): FeedItem[] {
  if (!Array.isArray(payload)) throw new Error("V2EX 响应不是主题数组");
  return payload.flatMap((raw) => {
    if (!raw || typeof raw !== "object") return [];
    const topic = raw as V2exTopic;
    const title = cleanText(topic.title ?? "", 300);
    const url = topic.url || (topic.id ? `https://www.v2ex.com/t/${topic.id}` : "");
    const publishedAt = typeof topic.created === "number" ? topic.created * 1_000 : null;
    if (!title || !url || (publishedAt != null && publishedAt > now + SEVEN_DAYS_MS)) return [];
    return [{
      url,
      title,
      summary: cleanText(topic.content_rendered || topic.content || "", 320),
      publishedAt,
      expiresAt: null,
    }];
  });
}

export function parseTelegramPreview(html: string, account: string): FeedItem[] {
  if (!html.includes("tgme_widget_message_wrap")) throw new Error("Telegram 公开页没有可解析消息");
  const items: FeedItem[] = [];
  for (const block of html.split('class="tgme_widget_message_wrap').slice(1)) {
    const idMatch = /data-post="([^"/]+)\/(\d+)"/.exec(block);
    const textMatch = /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(block);
    const timeMatch = /<time[^>]*datetime="([^"]+)"/.exec(block);
    if (!idMatch?.[2] || !textMatch?.[1]) continue;
    const content = cleanText(textMatch[1].replace(/<br\s*\/?>/gi, " "), 600);
    if (!content) continue;
    items.push({
      url: `https://t.me/${account}/${idMatch[2]}`,
      title: content.slice(0, 180),
      summary: content.slice(0, 320),
      publishedAt: timeMatch?.[1] ? safeTime(timeMatch[1]) : null,
      expiresAt: null,
    });
  }
  if (!items.length) throw new Error("Telegram 公开页消息结构已变化或频道不可用");
  return items.slice(-30);
}

export function parseSyndicationFeed(xml: string, now: number): FeedItem[] {
  const head = xml.slice(0, 400).toLowerCase();
  if (head.includes("<!doctype html") || /<html[\s>]/.test(head)) throw new Error("返回的是网页而不是订阅源，可能被阻断");
  let parsed: unknown;
  try {
    parsed = xmlParser.parse(xml);
  } catch {
    throw new Error("未能解析 RSS/Atom");
  }
  const root = parsed as { rss?: { channel?: { item?: unknown } }; feed?: { entry?: unknown } };
  const records = root.rss?.channel ? list(root.rss.channel.item) : root.feed ? list(root.feed.entry) : null;
  if (!records) throw new Error("未能解析 RSS/Atom");
  const items: FeedItem[] = [];
  for (const raw of records.slice(0, MAX_FEED_ITEMS)) {
    if (!raw || typeof raw !== "object") continue;
    const record = raw as Record<string, unknown>;
    const title = cleanText(nodeText(record.title), 300);
    const url = linkValue(record.link);
    if (!title || !url) continue;
    const summary = cleanText(nodeText(record.description) || nodeText(record.summary) || nodeText(record.encoded) || nodeText(record.content), 320);
    const publishedAt = safeTime(record.pubDate) ?? safeTime(record.published) ?? safeTime(record.updated) ?? safeTime(record.date);
    if (publishedAt != null && publishedAt > now + SEVEN_DAYS_MS) continue;
    items.push({ url, title, summary, publishedAt, expiresAt: null });
  }
  return items;
}

type EpicOffer = { startDate?: string; endDate?: string; discountSetting?: { discountPercentage?: number } };
type EpicElement = {
  title?: string;
  description?: string;
  productSlug?: string | null;
  offerMappings?: { pageSlug?: string; pageType?: string }[];
  catalogNs?: { mappings?: { pageSlug?: string; pageType?: string }[] };
  price?: { totalPrice?: { discountPrice?: number } };
  promotions?: { promotionalOffers?: { promotionalOffers?: EpicOffer[] }[] };
};

export function parseEpicFreePromotions(payload: unknown, now: number): FeedItem[] {
  const elements = (payload as { data?: { Catalog?: { searchStore?: { elements?: unknown } } } })?.data?.Catalog?.searchStore?.elements;
  if (!Array.isArray(elements)) throw new Error("Epic 响应缺少商品列表");
  if (!elements.length) throw new Error("Epic 商品列表为空");
  const items: FeedItem[] = [];
  const seen = new Set<string>();
  for (const raw of elements) {
    if (!raw || typeof raw !== "object") continue;
    const element = raw as EpicElement;
    if (element.price?.totalPrice?.discountPrice !== 0) continue;
    const activeOffers = (element.promotions?.promotionalOffers ?? [])
      .flatMap((group) => group.promotionalOffers ?? [])
      .filter((offer) => {
        const start = Date.parse(offer.startDate ?? "");
        const end = Date.parse(offer.endDate ?? "");
        const percentage = offer.discountSetting?.discountPercentage;
        return Number.isFinite(start) && Number.isFinite(end) && start <= now && now < end && (percentage === 0 || percentage === 100);
      });
    if (!activeOffers.length) continue;
    const mappings = [...(element.offerMappings ?? []), ...(element.catalogNs?.mappings ?? [])];
    const mapped = mappings.find((entry) => entry.pageType === "productHome" && entry.pageSlug && entry.pageSlug !== "home")?.pageSlug;
    const slug = mapped ?? element.productSlug;
    const title = cleanText(element.title ?? "", 300);
    if (!slug || slug.includes("..") || !title) continue;
    const url = `https://store.epicgames.com/zh-CN/p/${slug}`;
    if (seen.has(url)) continue;
    seen.add(url);
    items.push({
      url,
      title,
      summary: cleanText(element.description ?? "", 320),
      publishedAt: Math.min(...activeOffers.map((offer) => Date.parse(offer.startDate ?? ""))),
      expiresAt: Math.max(...activeOffers.map((offer) => Date.parse(offer.endDate ?? ""))),
    });
  }
  return items;
}

async function readLimitedResponse(response: Response): Promise<string> {
  const announced = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(announced) && announced > MAX_RESPONSE_CHARS) throw new Error("响应过大");
  if (!response.body) {
    const body = await response.text();
    if (body.length > MAX_RESPONSE_CHARS) throw new Error("响应过大");
    return body;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let body = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    body += decoder.decode(value, { stream: true });
    if (body.length > MAX_RESPONSE_CHARS) {
      await reader.cancel().catch(() => undefined);
      throw new Error("响应过大");
    }
  }
  body += decoder.decode();
  return body;
}

class HttpStatusError extends Error {
  status: number;
  retryAfterMs: number | null;

  constructor(status: number, retryAfter: number | null) {
    super(`HTTP ${status}`);
    this.status = status;
    this.retryAfterMs = retryAfter;
  }
}

function retryAfterMs(response: Response, now = Date.now()): number | null {
  const value = response.headers.get("retry-after")?.trim();
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(seconds * 1_000, 1_000);
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? Math.max(timestamp - now, 1_000) : null;
}

export async function loadFeedSource(source: FeedSourceDefinition, now: number, fetchImpl: typeof fetch = fetch): Promise<FeedSourceResult> {
  const startedAt = Date.now();
  let lastError = "抓取失败";
  for (let attempt = 1; attempt <= 3; attempt += 1) {
   try {
    const headers: Record<string, string> = {
      accept: "application/rss+xml, application/atom+xml, application/xml, application/json, text/markdown, text/plain, */*",
      "user-agent": "Mozilla/5.0 (compatible; GlobalDealHunter/1.0; +https://github.com/free2way/discount)",
    };
    if (new URL(source.url).hostname === "r.jina.ai" && process.env.JINA_API_KEY?.trim()) {
      headers.authorization = `Bearer ${process.env.JINA_API_KEY.trim()}`;
    }
    const response = await fetchImpl(source.url, { headers, redirect: "follow", signal: AbortSignal.timeout(25_000) });
    if (!response.ok) throw new HttpStatusError(response.status, retryAfterMs(response));
    const body = await readLimitedResponse(response);
    let parsed: FeedItem[];
    if (source.format === "linuxdo_markdown") parsed = parseLinuxDoMarkdown(body);
    else if (source.format === "epic_json") {
      try {
        parsed = parseEpicFreePromotions(JSON.parse(body), now);
      } catch (error) {
        if (error instanceof SyntaxError) throw new Error("Epic 响应不是 JSON");
        throw error;
      }
    } else if (source.format === "v2ex_json") {
      try {
        parsed = parseV2exTopics(JSON.parse(body), now);
      } catch (error) {
        if (error instanceof SyntaxError) throw new Error("V2EX 响应不是 JSON");
        throw error;
      }
    } else if (source.format === "telegram_html") {
      parsed = parseTelegramPreview(body, source.sourceAccount ?? "");
    } else parsed = parseSyndicationFeed(body, now);
    const items = parsed.flatMap((item) => {
      const allowed = onAllowedHost(item.url, source);
      return allowed ? [{ ...item, url: allowed }] : [];
    });
    return { source, ok: true, finalUrl: response.url || source.url, items, error: null, attempts: attempt, responseMs: Date.now() - startedAt };
   } catch (error) {
    lastError = (error instanceof Error ? error.message : String(error)).slice(0, 180) || "抓取失败";
    if (attempt < 3) {
      const waitMs = error instanceof HttpStatusError && error.status === 429
        ? Math.min(error.retryAfterMs ?? attempt * 12_000, 30_000)
        : attempt * 750;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
   }
  }
  return { source, ok: false, finalUrl: null, items: [], error: lastError, attempts: 3, responseMs: Date.now() - startedAt };
}

function parseRedditListing(body: string, source: FeedSourceDefinition, now: number): FeedItem[] {
  const payload = JSON.parse(body) as { kind?: string; data?: { children?: unknown[] } };
  if (payload?.kind !== "Listing" || !Array.isArray(payload.data?.children)) {
    throw new Error("Reddit 响应缺少帖子列表");
  }
  const subreddits = source.sourceSubreddit?.toLowerCase().split("+") ?? [];
  const posts = new Map<string, FeedItem>();
  for (const child of payload.data.children) {
    const post = child as { kind?: string; data?: Record<string, unknown> } | null;
    const data = post?.data;
    if (post?.kind !== "t3" || !data || data.over_18 === true || data.removed_by_category || data.selftext === "[deleted]" || data.selftext === "[removed]") continue;
    const permalink = typeof data.permalink === "string" ? data.permalink : "";
    const subreddit = /^\/r\/([\w]+)\/comments\/[a-z0-9]+(?:\/[^/?#\\]+)?\/?$/i.exec(permalink)?.[1];
    if (!subreddit || !subreddits.includes(subreddit.toLowerCase())) continue;
    const publishedAt = typeof data.created_utc === "number" ? data.created_utc * 1_000 : Number.NaN;
    const title = typeof data.title === "string" ? cleanText(data.title, 300) : "";
    const url = onAllowedHost(`https://www.reddit.com${permalink}`, source);
    if (!title || !url || !Number.isFinite(publishedAt) || publishedAt < MIN_PUBLISH_TIME || publishedAt > now) continue;
    posts.set(url, { url, title, summary: "", publishedAt, expiresAt: null });
  }
  return [...posts.values()];
}

function redditRetryAt(response: Response, now: number): number | undefined {
  const resetHeader = response.headers.get("x-ratelimit-reset");
  const resetSeconds = resetHeader === null ? Number.NaN : Number(resetHeader);
  const resetMs = Number.isFinite(resetSeconds) && resetSeconds >= 0 ? (resetSeconds + 1) * 1_000 : 0;
  if (response.status === 429) {
    const retryMs = Math.max(retryAfterMs(response, now) ?? 0, resetMs);
    return now + (retryMs || 15 * 60_000);
  }
  const remaining = response.headers.get("x-ratelimit-remaining");
  if (remaining !== null && Number(remaining) === 0) return now + (resetMs || 60_000);
  return undefined;
}

export async function loadRedditSources(
  now: number,
  fetchImpl: typeof fetch,
  credentials: { clientId?: string; clientSecret?: string; username?: string },
  previousRetryAt = 0,
): Promise<FeedSourceResult[]> {
  const startedAt = Date.now();
  const currentTime = () => now + (Date.now() - startedAt);
  const sources = FEED_SOURCE_DEFINITIONS.filter((source) => source.format === "reddit_json");
  const failure = (source: FeedSourceDefinition, error: string, attempts = 0, responseMs = 0, retryAt?: number): FeedSourceResult =>
    ({ source, ok: false, finalUrl: null, items: [], error, attempts, responseMs, retryAt });
  const failureForBoth = (error: string, retryAt?: number) => sources.map((source) => failure(source, error, 0, 0, retryAt));
  const cooldown = (retryAt: number) => `Reddit 限流，等待至 ${new Date(retryAt).toISOString()}`;
  const clientId = credentials.clientId?.trim();
  const clientSecret = credentials.clientSecret?.trim();
  const username = credentials.username?.trim();
  if (!clientId || !clientSecret || !username || !/^[\w-]+$/.test(username)) {
    return failureForBoth("待授权：需配置获准的 Reddit Data API OAuth 凭据");
  }
  if (previousRetryAt > now) return failureForBoth(cooldown(previousRetryAt), previousRetryAt);

  const userAgent = `node:com.github.free2way.discount:1.0 (by /u/${username})`;
  let token: string;
  try {
    const response = await fetchImpl("https://www.reddit.com/api/v1/access_token", {
      method: "POST",
      headers: {
        "user-agent": userAgent,
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
      },
      body: new URLSearchParams({ grant_type: "client_credentials" }),
      redirect: "error",
      signal: AbortSignal.timeout(25_000),
    });
    if (!response.ok) return failureForBoth(`Reddit OAuth HTTP ${response.status}`, redditRetryAt(response, currentTime()));
    const payload = JSON.parse(await readLimitedResponse(response)) as { access_token?: unknown };
    if (typeof payload?.access_token !== "string" || !payload.access_token) {
      return failureForBoth("Reddit OAuth 未返回访问令牌；请检查授权和凭据");
    }
    token = payload.access_token;
  } catch {
    return failureForBoth("Reddit OAuth 请求或响应异常");
  }

  const results: FeedSourceResult[] = [];
  let retryAt: number | undefined;
  for (const source of sources) {
    if (retryAt !== undefined) {
      results.push(failure(source, cooldown(retryAt), 0, 0, retryAt));
      continue;
    }
    const requestStartedAt = Date.now();
    try {
      const response = await fetchImpl(source.url, {
        headers: { accept: "application/json", "user-agent": userAgent, authorization: `Bearer ${token}` },
        redirect: "error",
        signal: AbortSignal.timeout(25_000),
      });
      retryAt = redditRetryAt(response, currentTime());
      if (!response.ok) {
        results.push(failure(source, `Reddit Data API HTTP ${response.status}`, 1, Date.now() - requestStartedAt, retryAt));
        continue;
      }
      const items = parseRedditListing(await readLimitedResponse(response), source, now);
      results.push({ source, ok: true, finalUrl: source.url, items, error: null, attempts: 1, responseMs: Date.now() - requestStartedAt, retryAt });
    } catch (error) {
      const message = error instanceof SyntaxError ? "Reddit Data API 响应不是 JSON" : "Reddit Data API 请求或列表响应异常";
      results.push(failure(source, message, 1, Date.now() - requestStartedAt, retryAt));
    }
  }
  return results;
}

export async function scanFeedSources(now = Date.now(), fetchImpl: typeof fetch = fetch, redditRetryAt = 0): Promise<FeedSourceResult[]> {
  const otherSources = FEED_SOURCE_DEFINITIONS.filter((source) => source.format !== "reddit_json");
  const [otherResults, redditResults] = await Promise.all([
    Promise.all(otherSources.map((source) => loadFeedSource(source, now, fetchImpl))),
    loadRedditSources(now, fetchImpl, {
      clientId: process.env.REDDIT_CLIENT_ID,
      clientSecret: process.env.REDDIT_CLIENT_SECRET,
      username: process.env.REDDIT_USERNAME,
    }, redditRetryAt),
  ]);
  const collected = new Map([...otherResults, ...redditResults].map((result) => [result.source.id, result]));
  return FEED_SOURCE_DEFINITIONS.flatMap((source) => collected.get(source.id) ?? []);
}

function stableId(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return 100_000 + (hash >>> 0) % 1_900_000_000;
}

function categoryFor(title: string, source: FeedSourceDefinition, itemUrl: string): Deal["category"] {
  if (source.id === "epic") return "software";
  const value = title.toLowerCase();
  if (/chatgpt|claude|gemini|midjourney|suno|人工智能|大模型|\b(?:ai|gpt|llm)\b/.test(value)) return "ai";
  if (/vps|服务器|云主机|主机|域名|cloud|hosting|docker|kubernetes/.test(value)) return "cloud";
  if (/crypto|空投|airdrop|交易所|区块链|web3|usdt|btc|eth/.test(value)) return "crypto";
  if (/银行卡|信用卡|借记卡|返现|开户|银行|虚拟卡|u卡/.test(value)) return "cards";
  if (/软件|限免|app|工具|开源|license|会员|订阅|pro/.test(value)) return "software";
  if (/\/r\/cryptoairdrops\//i.test(itemUrl)) return "crypto";
  if (/\/r\/(?:selfhosted|vps|webhosting)\//i.test(itemUrl)) return "cloud";
  return source.categoryHint ?? "other";
}

function subredditFromUrl(itemUrl: string, fallback: string | undefined) {
  const match = /\/r\/([^/]+)/i.exec(itemUrl);
  return match?.[1] ?? fallback ?? null;
}

export function feedResultsToDeals(
  results: FeedSourceResult[],
  scannedAt: string,
  previousFirstSeen: Map<string, string> = new Map(),
): Deal[] {
  const now = Date.parse(scannedAt);
  const cutoff = now - SEVEN_DAYS_MS;
  return results.flatMap((result) => {
    if (!result.ok) return [];
    return result.items
      .filter((item) => (item.expiresAt == null || item.expiresAt > now)
        && (item.publishedAt == null || (item.publishedAt >= cutoff && item.publishedAt <= now)))
      .filter((item) => result.source.id === "epic" || assessDealQuality(item.title, item.summary).publish)
      .sort((a, b) => (b.publishedAt ?? now) - (a.publishedAt ?? now))
      .slice(0, MAX_DASHBOARD_ITEMS_PER_SOURCE)
      .map((item) => {
        const official = result.source.id === "epic";
        const category = categoryFor(item.title, result.source, item.url);
        const endingSoon = item.expiresAt != null && item.expiresAt - now <= SEVEN_DAYS_MS;
        const firstSeen = previousFirstSeen.get(canonicalKey(item.url, item.title)) ?? scannedAt;
        return {
          id: stableId(item.url),
          name: item.title,
          category,
          summary: item.summary || `${result.source.name} 返回的公开线索；原始订阅未提供摘要。`,
          value_amount: official ? 0 : null,
          value_currency: official ? "USD" : null,
          value_label: official ? "当前免费（0元）" : "待核实线索",
          value_score: official ? 78 : category === "ai" || category === "cloud" ? 52 : 42,
          requirements: official ? "在 Epic Games 账户所在地区可领取；以商店页显示为准。" : "需打开原文确认活动、资格、地区与有效期。",
          regions: official ? "Epic 支持地区" : "来源未注明",
          hidden_conditions: official ? "仅收录当前促销窗口内折扣价为 0 的项目；地区库存可能不同。" : "来源标题只代表发现线索，需核实价格、折扣及有效期。",
          starts_at: item.publishedAt == null ? null : new Date(item.publishedAt).toISOString(),
          ends_at: item.expiresAt == null ? null : new Date(item.expiresAt).toISOString(),
          steps: official ? "打开 Epic 官方商品页，登录后核对价格为 0，再完成领取。" : "打开原始来源；回溯品牌或项目官方页面；核对条件后再参与。",
          official_url: item.url,
          source_url: item.url,
          source_name: result.source.name,
          source_type: official ? "official" : result.source.sourceType ?? "feed",
          source_subreddit: result.source.sourceType === "reddit"
            ? subredditFromUrl(item.url, result.source.sourceSubreddit)
            : null,
          source_account: result.source.sourceAccount ?? null,
          source_official: official,
          verification_status: official ? "verified" : "pending",
          status: endingSoon ? "ending_soon" : "active",
          confidence: official ? 96 : 55,
          risk_notes: official ? "领取前确认结算价为 0；不要使用第三方代领或共享账号。" : "未完成官方交叉验证；不要转账、授权钱包、提供验证码、助记词或私钥。",
          first_seen_at: firstSeen,
          last_verified_at: scannedAt,
        } satisfies Deal;
      });
  });
}

export function feedResultsToReviewCandidates(results: FeedSourceResult[], now = Date.now()): ReviewCandidate[] {
  const cutoff = now - SEVEN_DAYS_MS;
  return results.flatMap((result) => result.items
    .filter((item) => (item.expiresAt == null || item.expiresAt > now)
      && (item.publishedAt == null || (item.publishedAt >= cutoff && item.publishedAt <= now)))
    .map((item) => {
    const quality = result.source.id === "epic"
      ? { relevanceScore: 100, riskScore: 0, publish: true, riskFlags: [], reasons: ["官方零价促销"] }
      : assessDealQuality(item.title, item.summary);
    return {
      key: `${result.source.id}:${canonicalFeedUrl(item.url)}`,
      source_id: result.source.id,
      source_name: result.source.name,
      source_url: item.url,
      title: item.title,
      summary: item.summary,
      published_at: item.publishedAt == null ? null : new Date(item.publishedAt).toISOString(),
      expires_at: item.expiresAt == null ? null : new Date(item.expiresAt).toISOString(),
      relevance_score: quality.relevanceScore,
      risk_score: quality.riskScore,
      risk_flags: quality.riskFlags,
      reasons: quality.reasons,
      review_status: quality.riskFlags.length ? "rejected" : "queued",
    } satisfies ReviewCandidate;
  }));
}
