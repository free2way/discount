import assert from "node:assert/strict";
import test from "node:test";
import { FEED_SOURCE_DEFINITIONS, canonicalFeedUrl, feedResultsToDeals, feedResultsToReviewCandidates, loadFeedSource, loadRedditSources, parseEpicFreePromotions, parseSyndicationFeed, parseTelegramPreview, parseV2exTopics } from "./feed-sources.mts";

test("LINUX DO Telegram collects original topic links across pages and ignores reply and body links", async () => {
  const source = FEED_SOURCE_DEFINITIONS.find((item) => item.id === "linuxdo_telegram")!;
  const now = Date.parse("2027-01-01T10:00:00Z");
  const message = (id: number, href: string, title: string, time: string, body = "") =>
    `<div class="tgme_widget_message_wrap"><div data-post="linux_do_channel/${id}"><div class="tgme_widget_message_text js-message_text"><a href="https://t.me/account">author</a> 在 <a href="${href}">${title}</a> 中发帖<br/><br/><pre>${body}</pre></div><time datetime="2027-01-01T${time}:00+00:00"></time></div></div>`;
  const pages = [
    message(42, "https://linux.do/t/topic/12345/1", "限时免费 &amp; 新人福利", "09:44", '<a href="https://linux.do/t/topic/999">Unrelated</a>') +
      message(43, "https://linux.do/t/topic/12347/2", "Reply", "09:45"),
    message(40, "https://linux.do/t/another-title/12346/1", "免费工具", "07:15") +
      message(41, "https://linux.do/t/topic/12345", "Duplicate announcement", "08:00"),
  ];
  const requests: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    requests.push(String(input));
    return new Response(pages[requests.length - 1]);
  };
  const result = await loadFeedSource(source, now, fetchImpl);
  assert.deepEqual(requests, [source.url, `${source.url}?before=42`]);
  assert.equal(result.ok, true);
  assert.deepEqual(result.items.map(({ url, title, summary }) => [url, title, summary]), [
    ["https://linux.do/t/topic/12345", "限时免费 & 新人福利", ""],
    ["https://linux.do/t/topic/12346", "免费工具", ""],
  ]);
  assert.equal(result.items[0]?.publishedAt, Date.parse("2027-01-01T09:44:00Z"));
  assert.equal(feedResultsToDeals([result], new Date(now).toISOString())[0]?.verification_status, "pending");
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

const monidKey = "fixture-monid-key";

test("Monid reads five subreddit listings for the two Reddit sources at zero max cost", async () => {
  const now = Date.parse("2026-12-31T12:00:00Z");
  const requests: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    assert.equal(String(input), "https://api.monid.ai/v1/run");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.method, "POST");
    assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${monidKey}`);
    const request = JSON.parse(String(init?.body));
    const { subreddit } = request.input.body;
    requests.push(subreddit);
    assert.deepEqual(request, {
      provider: "sft",
      endpoint: "/free/reddit/subreddit-posts",
      maxCost: 0,
      input: { body: { subreddit, sort: "new", limit: 25 } },
    });
    const fields = { title: "Free annual plan", text: "Post body", postedAt: new Date(now).toISOString() };
    const url = `https://www.reddit.com/r/${subreddit}/comments/abc/free_post/`;
    return Response.json({ status: "COMPLETED", providerResponse: { httpStatus: 200 }, output: { subreddit, posts: [
      { ...fields, url },
      { ...fields, url: `${url}?utm_source=test` },
      { ...fields, url: "https://www.reddit.com/r/unrelated/comments/abc/free_post/" },
      { ...fields, url: `https://www.reddit.com/r/${subreddit}/comments/def/deleted_post/`, text: "[deleted]" },
      { ...fields, url: `https://evil.reddit.com/r/${subreddit}/comments/abc/free_post/` },
    ] } });
  };
  const results = await loadRedditSources(now, fetchImpl, monidKey);
  assert.deepEqual(requests, ["freebies", "selfhosted", "VPS", "webhosting", "CryptoAirdrops"]);
  assert.deepEqual(results.map((result) => [result.source.id, result.ok, result.items.map(({ url, summary }) => [url, summary])]), [
    ["reddit_freebies", true, [["https://reddit.com/r/freebies/comments/abc/free_post", ""]]],
    ["reddit_tech_deals", true, requests.slice(1).map((name) => [`https://reddit.com/r/${name}/comments/abc/free_post`, ""])],
  ]);
});

test("Monid reports a provider 404 and honors HTTP 429 Retry-After across scans", async () => {
  const now = Date.parse("2026-12-31T12:00:00Z");
  let requests = 0;
  const fetchImpl: typeof fetch = async () => {
    requests++;
    if (requests === 1) return Response.json({ status: "COMPLETED", providerResponse: { httpStatus: 404 } });
    return new Response(null, { status: 429, headers: { "retry-after": "14400" } });
  };
  const [freebies, tech] = await loadRedditSources(now, fetchImpl, monidKey);
  assert.match(freebies!.error ?? "", /404/);
  assert.match(tech!.error ?? "", /429/);
  assert.ok(tech!.retryAt && tech!.retryAt >= now + 4 * 60 * 60_000);
  const coolingDown = await loadRedditSources(now + 2 * 60 * 60_000, fetchImpl, monidKey, tech!.retryAt);
  assert.equal(requests, 2);
  assert.ok(coolingDown.every((result) => !result.ok && result.attempts === 0 && result.retryAt === tech!.retryAt));

  const unconfigured = await loadRedditSources(now, fetchImpl, undefined);
  assert.equal(requests, 2);
  assert.ok(unconfigured.every((result) => !result.ok && /MONID_API_KEY/.test(result.error ?? "")));
});

test("A failed tech subreddit retains successful items and doesn't mark the source healthy", async () => {
  const now = Date.parse("2026-12-31T12:00:00Z");
  const fetchImpl: typeof fetch = async (_input, init) => {
    const { subreddit } = JSON.parse(String(init?.body)).input.body;
    if (subreddit === "selfhosted") return new Response(null, { status: 404 });
    return Response.json({
      status: "COMPLETED",
      providerResponse: { httpStatus: 200 },
      output: { subreddit, posts: [{ title: "Limited-time VPS deal $20 off", url: `https://www.reddit.com/r/${subreddit}/comments/abc/free_post/`, postedAt: new Date(now).toISOString() }] },
    });
  };
  const [freebies, tech] = await loadRedditSources(now, fetchImpl, monidKey);
  assert.equal(freebies?.ok, true);
  assert.equal(tech?.ok, false);
  assert.match(tech?.error ?? "", /selfhosted.*404/);
  assert.equal(tech?.items.length, 3);
  assert.equal(feedResultsToDeals([tech!], new Date(now).toISOString()).length, 3);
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
    "linuxdo_telegram",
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
