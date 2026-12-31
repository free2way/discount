import assert from "node:assert/strict";
import test from "node:test";
import { FEED_SOURCE_DEFINITIONS, canonicalFeedUrl, feedResultsToDeals, feedResultsToReviewCandidates, loadFeedSource, loadRedditSources, parseEpicFreePromotions, parseLinuxDoMarkdown, parseSyndicationFeed, parseTelegramPreview, parseV2exTopics } from "./feed-sources.mts";

test("LINUX DO Markdown parses title, topic link, and RFC822 date", () => {
  const input = "### [免费工具](https://linux.do/t/topic/12345)\n\nhttps://linux.do/t/topic/12345\n\nMon, 09 Nov 2026 06:00:00 +0000";
  const [item] = parseLinuxDoMarkdown(input);
  assert.equal(item?.title, "免费工具");
  assert.equal(item?.url, "https://linux.do/t/topic/12345");
  assert.equal(item?.publishedAt, Date.parse("Mon, 09 Nov 2026 06:00:00 +0000"));
});

test("V2EX Atom parses entries and canonical URL removes reply hash", () => {
  const xml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><title>新人优惠</title><link rel="alternate" href="https://www.v2ex.com/t/123#reply0"/><updated>2026-11-10T05:00:00Z</updated><summary>测试摘要</summary></entry></feed>`;
  const [item] = parseSyndicationFeed(xml, Date.parse("2026-11-10T06:00:00Z"));
  assert.equal(canonicalFeedUrl(item!.url), "https://v2ex.com/t/123");
  assert.equal(item?.summary, "测试摘要");
});

test("V2EX free-node JSON parses topic metadata", () => {
  const now = Date.parse("2026-11-15T06:00:00Z");
  const [item] = parseV2exTopics([{
    id: 123,
    title: "免费赠送开发者额度",
    url: "https://www.v2ex.com/t/123",
    content: "新用户可以领取",
    created: now / 1_000,
  }], now);
  assert.equal(item?.url, "https://www.v2ex.com/t/123");
  assert.equal(item?.summary, "新用户可以领取");
  assert.equal(item?.publishedAt, now);
});

test("Telegram public preview parses messages without executing page scripts", () => {
  const html = `<div class="tgme_widget_message_wrap"><div data-post="freegamesnews/456"><div class="tgme_widget_message_text js-message_text" dir="auto">Limited-time <b>free game</b></div><time datetime="2026-11-15T05:00:00+00:00"></time></div></div>`;
  const [item] = parseTelegramPreview(html, "freegamesnews");
  assert.equal(item?.url, "https://t.me/freegamesnews/456");
  assert.equal(item?.title, "Limited-time free game");
  assert.equal(item?.publishedAt, Date.parse("2026-11-15T05:00:00+00:00"));
});

test("RSS parser rejects HTML challenge pages", () => {
  assert.throws(() => parseSyndicationFeed("<!doctype html><html>blocked</html>", Date.now()), /网页|阻断/);
});

test("Epic keeps only active zero-price promotion windows", () => {
  const now = Date.parse("2026-11-10T06:00:00Z");
  const payload = { data: { Catalog: { searchStore: { elements: [
    { title: "Free now", productSlug: "free-now", price: { totalPrice: { discountPrice: 0 } }, promotions: { promotionalOffers: [{ promotionalOffers: [{ startDate: "2026-11-09T00:00:00Z", endDate: "2026-11-12T00:00:00Z", discountSetting: { discountPercentage: 0 } }] }] } },
    { title: "Paid", productSlug: "paid", price: { totalPrice: { discountPrice: 100 } }, promotions: { promotionalOffers: [{ promotionalOffers: [{ startDate: "2026-11-09T00:00:00Z", endDate: "2026-11-12T00:00:00Z", discountSetting: { discountPercentage: 50 } }] }] } },
  ] } } } };
  assert.deepEqual(parseEpicFreePromotions(payload, now).map((item) => item.title), ["Free now"]);
});

test("feed publishing keeps deal candidates and removes ordinary news", () => {
  const scannedAt = "2026-11-10T06:00:00.000Z";
  const deals = feedResultsToDeals([{
    source: { id: "test", name: "Test feed", url: "https://example.com/feed", format: "feed", allowedHosts: ["example.com"] },
    ok: true,
    finalUrl: "https://example.com/feed",
    error: null,
    attempts: 1,
    responseMs: 20,
    items: [
      { url: "https://example.com/deal", title: "限时免费领取一年会员", summary: "新用户优惠", publishedAt: Date.parse(scannedAt), expiresAt: null },
      { url: "https://example.com/news", title: "浏览器发布新版本", summary: "普通更新日志", publishedAt: Date.parse(scannedAt), expiresAt: null },
    ],
  }], scannedAt);
  assert.deepEqual(deals.map((deal) => deal.name), ["限时免费领取一年会员"]);
});

test("feed publishing and review queue reject future and stale entries", () => {
  const now = Date.parse("2026-11-10T06:00:00.000Z");
  const result = {
    source: { id: "test", name: "Test feed", url: "https://example.com/feed", format: "feed" as const, allowedHosts: ["example.com"] },
    ok: true,
    finalUrl: "https://example.com/feed",
    error: null,
    attempts: 1,
    responseMs: 20,
    items: [
      { url: "https://example.com/current", title: "当前限时免费", summary: "领取福利", publishedAt: now, expiresAt: null },
      { url: "https://example.com/future", title: "未来限时免费", summary: "领取福利", publishedAt: now + 86_400_000, expiresAt: null },
      { url: "https://example.com/stale", title: "过期限时免费", summary: "领取福利", publishedAt: now - 8 * 86_400_000, expiresAt: null },
    ],
  };
  assert.deepEqual(feedResultsToDeals([result], new Date(now).toISOString()).map((deal) => deal.name), ["当前限时免费"]);
  assert.deepEqual(feedResultsToReviewCandidates([result], now).map((candidate) => candidate.title), ["当前限时免费"]);
});

const redditCredentials = { clientId: "fixture-id", clientSecret: "fixture-secret", username: "fixture-user" };

test("Reddit uses shared OAuth and keeps only approved subreddit permalinks", async () => {
  const now = Date.parse("2026-12-31T12:00:00Z");
  const requests: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    requests.push(url.pathname);
    const headers = new Headers(init?.headers);
    assert.equal(init?.redirect, "error");
    assert.match(headers.get("user-agent") ?? "", /by \/u\/fixture-user/);
    if (url.hostname === "www.reddit.com") {
      assert.equal(init?.method, "POST");
      assert.equal(String(init?.body), "grant_type=client_credentials");
      assert.match(headers.get("authorization") ?? "", /^Basic /);
      return Response.json({ access_token: "fixture-access-token" });
    }
    assert.equal(url.hostname, "oauth.reddit.com");
    assert.equal(headers.get("authorization"), "Bearer fixture-access-token");
    const subreddit = url.pathname.includes("/freebies/") ? "freebies" : "VPS";
    const fields = { title: "Free annual plan", selftext: "Post body", created_utc: now / 1_000 };
    return Response.json({ kind: "Listing", data: { children: [
      { kind: "t3", data: { ...fields, permalink: `/r/${subreddit}/comments/abc/free_post/` } },
      { kind: "t3", data: { ...fields, permalink: "/r/unrelated/comments/abc/free_post/" } },
      { kind: "t3", data: { ...fields, permalink: `/r/${subreddit}/comments/def/deleted_post/`, removed_by_category: "deleted" } },
      { kind: "t3", data: { ...fields, permalink: "https://evil.example/free_post" } },
    ] } });
  };
  const results = await loadRedditSources(now, fetchImpl, redditCredentials);
  assert.deepEqual(requests, ["/api/v1/access_token", "/r/freebies/new", "/r/selfhosted+VPS+webhosting+CryptoAirdrops/new"]);
  assert.deepEqual(results.map((result) => [result.source.id, result.ok, result.items.map(({ url, summary }) => [url, summary])]), [
    ["reddit_freebies", true, [["https://reddit.com/r/freebies/comments/abc/free_post", ""]]],
    ["reddit_tech_deals", true, [["https://reddit.com/r/VPS/comments/abc/free_post", ""]]],
  ]);
});

test("Reddit 404 is reported, while a 429 cooldown stops future requests until Retry-After", async () => {
  const now = Date.parse("2026-12-31T12:00:00Z");
  let requests = 0;
  const fetchImpl: typeof fetch = async () => {
    requests++;
    if (requests === 1) return Response.json({ access_token: "fixture-access-token" });
    if (requests === 2) return new Response(null, { status: 404 });
    return new Response(null, { status: 429, headers: { "retry-after": "14400" } });
  };
  const [freebies, tech] = await loadRedditSources(now, fetchImpl, redditCredentials);
  assert.match(freebies!.error ?? "", /404/);
  assert.match(tech!.error ?? "", /429/);
  assert.ok(tech!.retryAt && tech!.retryAt >= now + 4 * 60 * 60_000);
  const coolingDown = await loadRedditSources(now + 2 * 60 * 60_000, fetchImpl, redditCredentials, tech!.retryAt);
  assert.equal(requests, 3);
  assert.ok(coolingDown.every((result) => !result.ok && result.attempts === 0 && result.retryAt === tech!.retryAt));

  const unconfigured = await loadRedditSources(now, fetchImpl, {});
  assert.equal(requests, 3);
  assert.ok(unconfigured.every((result) => !result.ok && /待授权/.test(result.error ?? "")));
});

test("Slickdeals RSS fixture keeps allowed links and dates", async () => {
  const now = Date.parse("2026-11-12T06:00:00.000Z");
  const source = FEED_SOURCE_DEFINITIONS.find((item) => item.id === "slickdeals")!;
  const xml = `<?xml version="1.0"?><rss><channel><item><title>$20 off annual plan</title><link>https://slickdeals.net/f/123-example</link><pubDate>Thu, 12 Nov 2026 05:00:00 +0000</pubDate></item></channel></rss>`;
  const fetchImpl = async () => new Response(xml, { status: 200 });
  const result = await loadFeedSource(source, now, fetchImpl as typeof fetch);
  assert.equal(result.ok, true);
  assert.equal(result.items[0]?.publishedAt, Date.parse("Thu, 12 Nov 2026 05:00:00 +0000"));
  assert.equal(result.items[0]?.url, "https://slickdeals.net/f/123-example");
});

test("new community source registry includes requested public sources", () => {
  const ids = new Set(FEED_SOURCE_DEFINITIONS.map((source) => source.id));
  for (const id of [
    "linuxdo",
    "linuxdo_resource",
    "deepflood",
    "nodeloc",
    "nodeseek",
    "v2ex",
    "v2ex_free",
    "telegram_freegames",
    "telegram_cn_deals",
    "reddit_freebies",
    "reddit_tech_deals",
  ]) assert.ok(ids.has(id), id);
});

test("Reddit VPS and crypto items keep community metadata and category hints", () => {
  const scannedAt = "2026-11-15T06:00:00.000Z";
  const source = FEED_SOURCE_DEFINITIONS.find((item) => item.id === "reddit_tech_deals")!;
  const deals = feedResultsToDeals([{
    source,
    ok: true,
    finalUrl: source.url,
    error: null,
    attempts: 1,
    responseMs: 20,
    items: [
      { url: "https://reddit.com/r/VPS/comments/one/deal", title: "Limited-time VPS deal $20 off", summary: "annual hosting", publishedAt: Date.parse(scannedAt), expiresAt: null },
      { url: "https://reddit.com/r/CryptoAirdrops/comments/two/drop", title: "New testnet airdrop task rewards", summary: "verify official terms", publishedAt: Date.parse(scannedAt), expiresAt: null },
    ],
  }], scannedAt);
  assert.deepEqual(deals.map((deal) => [deal.category, deal.source_type, deal.source_subreddit]), [
    ["cloud", "reddit", "VPS"],
    ["crypto", "reddit", "CryptoAirdrops"],
  ]);
});
