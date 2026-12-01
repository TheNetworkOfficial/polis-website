const { test, expect } = require("@playwright/test");
const nodePath = require("node:path");

const pixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nAAAAABJRU5ErkJggg==",
  "base64",
);

function mediaItem(order, overrides = {}) {
  return {
    assetId: `asset-${order}`,
    sourceAssetVersionId: `asset-version-${order}`,
    mediaType: "image",
    altText: `Photo ${order}`,
    crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
    order,
    publicDerivative: {
      derivativeId: `derivative-${order}`,
      provider: "cloudflare",
      url: `/test-media/photo-${order}.png`,
      status: "ready",
    },
    ...overrides,
  };
}

function feedItems() {
  return [
    {
      postId: "carousel-post",
      displayName: "Jordan Candidate",
      username: "jordan",
      description: "Fourth of July in District 3",
      mediaItems: [
        mediaItem(2, { altText: "Third photo" }),
        mediaItem(0, {
          altText: "First photo",
          usages: [
            {
              usageId: "published-link",
              sourceAssetVersionId: "asset-version-0",
              derivativeId: "derivative-0",
              organization: { displayName: "Florida State Party" },
              post: { postId: "used-post", status: "published" },
              badgeVisible: true,
              canOpenPost: true,
              postPath: "/posts/used-post",
            },
            {
              usageId: "published-no-link",
              organization: { displayName: "View-only Team" },
              post: { postId: "view-only", status: "published" },
              badgeVisible: true,
              canOpenPost: false,
              postPath: "/posts/view-only",
            },
            {
              usageId: "external-link",
              organization: { displayName: "External Link Team" },
              post: { postId: "external", status: "published" },
              badgeVisible: true,
              canOpenPost: true,
              postPath: "https://example.invalid/posts/external",
            },
            {
              usageId: "draft",
              organization: { displayName: "Draft Team" },
              post: { postId: "draft", status: "draft" },
              badgeVisible: true,
              canOpenPost: true,
              postPath: "/posts/draft",
            },
            {
              usageId: "hidden",
              organization: { displayName: "Hidden Team" },
              post: { postId: "hidden", status: "published" },
              badgeVisible: false,
              canOpenPost: true,
              postPath: "/posts/hidden",
            },
          ],
        }),
        mediaItem(1, {
          mediaType: "video",
          altText: "Parade video",
          publicDerivative: {
            derivativeId: "derivative-1",
            provider: "cloudflare",
            url: "/test-media/parade.mp4",
            thumbnailUrl: "/test-media/parade.png",
            status: "ready",
          },
        }),
      ],
    },
    {
      postId: "legacy-post",
      displayName: "Legacy Organizer",
      type: "image",
      imageUrl: "/test-media/legacy.png",
      altText: "Legacy single photo",
      description: "A post created before carousels",
    },
  ];
}

async function mockSharedFeed(page, items = feedItems()) {
  await page.addInitScript(() => {
    let runtimeConfig;
    Object.defineProperty(window, "__POLIS_WEB_APP__", {
      configurable: true,
      get() {
        return runtimeConfig;
      },
      set(value) {
        runtimeConfig = {
          ...(value || {}),
          apiBaseUrl: window.location.origin,
        };
      },
    });
  });
  await page.route("**/test-media/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith(".mp4")) {
      return route.fulfill({
        status: 200,
        contentType: "video/mp4",
        body: Buffer.alloc(0),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pixelPng,
    });
  });
  await page.route("**/api/public/posts/carousel-post/web-feed**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items, nextCursor: null }),
    }),
  );
}

test("ordered post media supports keyboard, mobile controls, and legacy fallback", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockSharedFeed(page);
  await page.goto("/posts/carousel-post");

  const post = page.locator('article[data-post-id="carousel-post"]');
  const carousel = post.locator("[data-post-carousel]");
  await expect(carousel).toHaveAttribute(
    "aria-label",
    "Post media carousel, item 1 of 3",
  );
  await expect(post.getByAltText("First photo")).toBeVisible();

  const next = post.getByRole("button", { name: "Next media" });
  const target = await next.boundingBox();
  const actionTarget = await post
    .getByRole("button", { name: "Like post" })
    .boundingBox();
  expect(target.width).toBeGreaterThanOrEqual(44);
  expect(target.height).toBeGreaterThanOrEqual(44);
  expect(target.x + target.width).toBeLessThanOrEqual(actionTarget.x);
  await next.click();
  await expect(carousel).toBeFocused();
  await expect(carousel).toHaveAttribute(
    "aria-label",
    "Post media carousel, item 2 of 3",
  );
  const video = post.locator("video[data-video-key]");
  await expect(video).toHaveCount(1);
  await expect(video).toHaveAttribute("data-video-url", "");
  await expect(video).toHaveAttribute("data-mp4-url", "/test-media/parade.mp4");
  await expect
    .poll(() => video.evaluate((element) => new URL(element.src).pathname))
    .toBe("/test-media/parade.mp4");

  await carousel.press("End");
  await expect(post.getByAltText("Third photo")).toBeVisible();
  await carousel.press("ArrowLeft");
  await expect(post.locator("video[data-video-key]")).toHaveCount(1);
  await carousel.press("Home");
  await expect(post.getByAltText("First photo")).toBeVisible();

  const legacy = page.locator('article[data-post-id="legacy-post"]');
  await expect(legacy.getByAltText("Legacy single photo")).toHaveCount(1);
  await expect(legacy.locator("[data-post-carousel]")).toHaveCount(0);
  if (process.env.POLIS_VISUAL_QA_OUTPUT) {
    await page.screenshot({
      path: nodePath.join(
        process.env.POLIS_VISUAL_QA_OUTPUT,
        "shared-feed-carousel-mobile.png",
      ),
    });
  }
});

test("canonical HLS and MP4 slides never inherit the first slide playback source", async ({
  page,
}) => {
  const items = feedItems();
  items[0].mediaItems = [
    mediaItem(0, {
      mediaType: "video",
      publicDerivative: {
        derivativeId: "hls-derivative",
        url: "/test-media/first.m3u8",
        status: "ready",
      },
    }),
    mediaItem(1, {
      mediaType: "video",
      publicDerivative: {
        derivativeId: "mp4-derivative",
        url: "/test-media/second.mp4",
        status: "ready",
      },
    }),
  ];
  items.push({
    postId: "legacy-video",
    displayName: "Legacy Video Author",
    type: "video",
    videoUrl: "/test-media/legacy.m3u8",
    mp4Url: "/test-media/legacy.mp4",
    posterUrl: "/test-media/legacy.png",
  });
  await mockSharedFeed(page, items);
  await page.goto("/posts/carousel-post");
  const post = page.locator('article[data-post-id="carousel-post"]');
  const video = post.locator("video[data-video-key]");
  await expect(video).toHaveAttribute(
    "data-video-url",
    "/test-media/first.m3u8",
  );
  await expect(video).toHaveAttribute("data-mp4-url", "");

  await post.getByRole("button", { name: "Next media" }).click();
  await expect(video).toHaveAttribute("data-video-url", "");
  await expect(video).toHaveAttribute("data-mp4-url", "/test-media/second.mp4");
  await expect
    .poll(() => video.evaluate((element) => new URL(element.src).pathname))
    .toBe("/test-media/second.mp4");
  await post.getByRole("button", { name: "Previous media" }).click();
  await expect(video).toHaveAttribute(
    "data-video-url",
    "/test-media/first.m3u8",
  );
  await expect(video).toHaveAttribute("data-mp4-url", "");

  const legacyVideo = page.locator(
    'article[data-post-id="legacy-video"] video',
  );
  await expect(legacyVideo).toHaveAttribute(
    "data-video-url",
    "/test-media/legacy.m3u8",
  );
  await expect(legacyVideo).toHaveAttribute(
    "data-mp4-url",
    "/test-media/legacy.mp4",
  );
  await expect(legacyVideo).toHaveAttribute("poster", "/test-media/legacy.png");
});

test("consumer post media omits source labels and links from older payloads", async ({
  page,
}) => {
  await mockSharedFeed(page);
  await page.goto("/posts/carousel-post");

  const post = page.locator('article[data-post-id="carousel-post"]');
  await expect(post.locator(".shared-feed-post__provenance")).toHaveCount(0);
  await expect(post.getByText("Florida State Party")).toHaveCount(0);
  await expect(post.locator('a[href="/posts/used-post"]')).toHaveCount(0);
  await expect(post.getByText("View-only Team")).toHaveCount(0);
  await expect(post.getByText("External Link Team")).toHaveCount(0);
  await expect(post.getByText("Draft Team")).toHaveCount(0);
  await expect(post.getByText("Hidden Team")).toHaveCount(0);
  const nextTarget = await post
    .getByRole("button", { name: "Next media" })
    .boundingBox();
  const actionTarget = await post
    .getByRole("button", { name: "Like post" })
    .boundingBox();
  expect(nextTarget.x + nextTarget.width).toBeLessThanOrEqual(actionTarget.x);
  if (process.env.POLIS_VISUAL_QA_OUTPUT) {
    await page.screenshot({
      path: nodePath.join(
        process.env.POLIS_VISUAL_QA_OUTPUT,
        "shared-feed-carousel-desktop.png",
      ),
    });
  }
});

test("a coalition author name and avatar open its candidate-style public profile", async ({
  page,
}) => {
  const items = feedItems();
  Object.assign(items[0], {
    authorType: "coalition",
    authorScopeType: "coalition",
    authorScopeId: "river",
    userId: "coalition:river",
    displayName: "River County Coalition",
  });
  await mockSharedFeed(page, items);
  await page.route("**/api/public/coalitions/river**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(
        path.endsWith("/posts")
          ? { items: [items[0]] }
          : {
              coalition: {
                name: "River County Coalition",
                links: [
                  {
                    type: "website",
                    label: "Website",
                    url: "https://river.example/",
                  },
                  ...[
                    "facebook",
                    "threads",
                    "bluesky",
                    "instagram",
                    "tiktok",
                    "x",
                    "youtube",
                  ].map((type) => ({
                    type,
                    label: {
                      facebook: "Facebook",
                      threads: "Threads",
                      bluesky: "Bluesky",
                      instagram: "Instagram",
                      tiktok: "TikTok",
                      x: "X",
                      youtube: "YouTube",
                    }[type],
                    url: `https://${type}.example/river`,
                  })),
                ],
              },
            },
      ),
    });
  });
  await page.goto("/posts/carousel-post");
  const post = page.locator('article[data-post-id="carousel-post"]');
  await expect(post.getByText("View coalition", { exact: true })).toHaveCount(
    0,
  );
  await post
    .getByRole("button", { name: "River County Coalition", exact: true })
    .click();
  await expect(page).toHaveURL(/\/coalitions\/river\/profile$/);
  await expect(
    page.locator(".shared-candidate-page .shared-page__hero h1"),
  ).toHaveText("River County Coalition");
  await expect(
    page.locator(".shared-candidate-page .shared-media-grid"),
  ).toBeVisible();
  const connect = page.locator(".shared-page__hero .shared-profile-links");
  await expect(connect).toHaveAttribute("aria-label", "Profile links");
  await expect(connect.locator("a svg")).toHaveCount(8);
  for (const [label, url] of [
    ["Website", "https://river.example/"],
    ...Object.entries({
      facebook: "Facebook",
      threads: "Threads",
      bluesky: "Bluesky",
      instagram: "Instagram",
      tiktok: "TikTok",
      x: "X",
      youtube: "YouTube",
    }).map(([type, label]) => [label, `https://${type}.example/river`]),
  ]) {
    await expect(
      connect.getByRole("link", { name: label, exact: true }),
    ).toHaveAttribute("href", url);
    await expect(
      connect.getByRole("link", { name: label, exact: true }),
    ).toHaveAttribute("target", "_blank");
  }
  await page.goto("/posts/carousel-post");
  await page
    .getByRole("button", { name: "View River County Coalition", exact: true })
    .click();
  await expect(page).toHaveURL(/\/coalitions\/river\/profile$/);
});

test("the main feed opens a coalition profile from the author name", async ({
  page,
}) => {
  const items = feedItems();
  Object.assign(items[0], {
    authorType: "coalition",
    authorScopeType: "coalition",
    authorScopeId: "river",
    userId: "coalition:river",
    displayName: "River County Coalition",
  });
  await mockSharedFeed(page, items);
  await page.addInitScript(() => {
    const token = `e30.${btoa(JSON.stringify({ sub: "fixture-viewer" }))}.test`;
    sessionStorage.setItem(
      "sharedFeedSession.v1",
      JSON.stringify({
        idToken: token,
        accessToken: token,
        expiresAt: Date.now() + 3600000,
      }),
    );
  });
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const response =
      path === "/api/feed/for-you"
        ? { items }
        : path === "/api/me/policy-acceptance"
          ? { ok: true, accepted: true }
          : path === "/api/public/coalitions/river"
            ? { coalition: { name: "River County Coalition" } }
            : {};
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(response),
    });
  });
  await page.goto("/feed");
  await expect(page.getByText("View coalition", { exact: true })).toHaveCount(
    0,
  );
  const author = page.getByRole("link", {
    name: "River County Coalition",
    exact: true,
  });
  await expect(author).toHaveAttribute("href", "/coalitions/river/profile");
  await author.click();
  await expect(page).toHaveURL(/\/coalitions\/river\/profile$/);
  await expect(page.locator(".shared-profile-links")).toHaveCount(0);
});

test("candidate and personal pages share the link strip while retaining contact and custom-link behavior", async ({
  page,
}) => {
  await mockSharedFeed(page);
  await page.addInitScript(() => {
    const token = `e30.${btoa(JSON.stringify({ sub: "fixture-viewer" }))}.test`;
    sessionStorage.setItem(
      "sharedFeedSession.v1",
      JSON.stringify({
        idToken: token,
        accessToken: token,
        expiresAt: Date.now() + 3600000,
      }),
    );
  });
  const socials = {
    phone: "+1 (406) 555-0100",
    email: "hello@candidate.example",
    website: "https://candidate.example/",
    facebook: "https://facebook.com/fixture",
    threads: "https://threads.net/@fixture",
    bluesky: "https://bsky.app/profile/fixture.test",
    instagram: "@fixture",
    tiktok: "https://tiktok.com/@fixture",
    twitter: "https://x.com/fixture",
    youtube: "https://youtube.com/@fixture",
  };
  let empty = false;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const response =
      path === "/api/candidates/linked-candidate"
        ? {
            candidate: {
              candidateId: "linked-candidate",
              displayName: "Morgan Candidate",
              socials: empty ? { website: " " } : socials,
            },
          }
        : path === "/api/profile/me"
          ? {
              profile: {
                userId: "fixture-viewer",
                displayName: "Personal Profile",
                links: [
                  { type: "website", url: "https://personal.example/" },
                  { type: "phone", url: "+1 (406) 555-0100" },
                  { type: "email", url: "hello@personal.example" },
                  {
                    type: "custom",
                    label: "Volunteer",
                    url: "https://volunteer.example/",
                  },
                ],
              },
            }
          : path === "/api/me/policy-acceptance"
            ? { ok: true, accepted: true }
            : { items: [] };
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(response),
    });
  });
  await page.goto("/profile");
  const strip = page.locator(".shared-page__hero .shared-profile-links");
  await expect(strip).toHaveAttribute("aria-label", "Profile links");
  await expect(strip.locator("a.shared-profile-link-chip")).toHaveCount(4);
  await expect(strip.locator("svg")).toHaveCount(0);
  await expect(
    strip.getByRole("link", { name: "Volunteer", exact: true }),
  ).toHaveAttribute("href", "https://volunteer.example/");
  await expect(
    strip.getByRole("link", { name: "Phone", exact: true }),
  ).toHaveAttribute("href", "tel:+14065550100");
  await expect(
    strip.getByRole("link", { name: "Email", exact: true }),
  ).toHaveAttribute("href", "mailto:hello@personal.example");
  await page.goto("/candidates/linked-candidate");
  await expect(page.locator(".shared-page__hero h1")).toHaveText(
    "Morgan Candidate",
  );
  await expect(strip.locator("a.shared-profile-link-chip")).toHaveCount(10);
  await expect(strip.locator("svg")).toHaveCount(10);
  await expect(
    strip.getByRole("link", { name: "Phone", exact: true }),
  ).toHaveAttribute("href", "tel:+14065550100");
  await expect(
    strip.getByRole("link", { name: "Email", exact: true }),
  ).toHaveAttribute("href", "mailto:hello@candidate.example");
  for (const [type, label] of Object.entries({
    website: "Website",
    facebook: "Facebook",
    threads: "Threads",
    bluesky: "Bluesky",
    instagram: "Instagram",
    tiktok: "TikTok",
    twitter: "X",
    youtube: "YouTube",
  })) {
    await expect(
      strip.getByRole("link", { name: label, exact: true }),
    ).toHaveAttribute(
      "href",
      type === "instagram" ? "https://instagram.com/fixture" : socials[type],
    );
    await expect(
      strip.getByRole("link", { name: label, exact: true }),
    ).toHaveAttribute("target", "_blank");
  }
  await expect(
    page
      .locator(".shared-card__actions")
      .getByRole("link", { name: "Website", exact: true }),
  ).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  empty = true;
  await page.reload();
  await expect(page.locator(".shared-page__hero h1")).toHaveText(
    "Morgan Candidate",
  );
  await expect(page.locator(".shared-profile-links")).toHaveCount(0);
});
