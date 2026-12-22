/* Runs built source by default. Pass a directory containing packaged scripts to check each route family. */
const { chromium, expect } = require("@playwright/test");
const path = require("node:path");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const crypto = require("node:crypto");
const base = "http://127.0.0.1:19475";
process.env.POLIS_TEST_BASE_URL = base;
const {
  mockAdministrationWorkspace,
} = require("./administration/fixtures/administration-workspace.cjs");
const dist = path.resolve(__dirname, "../frontend/dist");
const release = process.argv[2];
const variants = release
  ? require(path.resolve(release, "proof.json"))
  : { source: {} };
const api = "/api/organizations/coalition/cedar-valley/social/connections";
const pagePath = "/workspace/coalition/cedar-valley/more/social-connections";
const composePath = "/workspace/coalition/cedar-valley/work/publishing/new";
const post = {
  id: "post_1",
  message: "Community update <b>today</b>",
  pageName: "Cedar Valley",
  createdAt: "2026-11-01T12:00:00.000Z",
  permalinkUrl: "https://www.facebook.com/cedar/posts/1234",
  canEdit: true,
  canDelete: true,
  version: "version-1",
};
const revised = "Community update tomorrow #Cedar";
const facebook = {
  provider: "meta",
  accountLabel: post.pageName,
  connectionId: "CONN#meta#demo",
  status: "connected",
  canManageFacebookPosts: true,
  allowCrosspostMentions: false,
  targets: [
    {
      targetId: "facebook_page:1234",
      label: post.pageName,
      kind: "facebook_page",
      provider: "meta",
    },
  ],
};
const instagram = {
  provider: "instagram",
  accountLabel: "Cedar Photos",
  connectionId: "CONN#instagram#demo",
  providerUserId: "12345678",
  providerUsername: "cedar.photos",
  status: "connected",
  allowCrosspostMentions: false,
  targets: [
    {
      targetId: "instagram_account:12345678",
      label: "Cedar Photos",
      kind: "instagram_account",
      provider: "instagram",
    },
  ],
};

async function scenario(browser, variant) {
  const asset = fs.readFileSync(
    release
      ? path.join(release, variant + ".js")
      : path.join(dist, "scripts/shared-feed.js"),
  );
  if (release)
    assert.equal(
      crypto.createHash("sha256").update(asset).digest("hex"),
      variants[variant].after,
    );
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: { width: 1360, height: 790 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [],
    writes = [];
  let mode = "new",
    manager = true;
  page.on("pageerror", (e) => errors.push(e.message));
  await mockAdministrationWorkspace(page, { revisionMode: "modern" });
  // All pages, media, JavaScript and styles are supplied locally.
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    if (url.pathname.startsWith("/api/")) return route.fallback();
    if ([pagePath, composePath].includes(url.pathname))
      return route.fulfill({ path: path.join(dist, "workspace/index.html") });
    if (url.pathname === "/scripts/shared-feed.js")
      return route.fulfill({
        contentType: "application/javascript",
        body: asset,
      });
    if (url.pathname === "/css/shared-feed.css")
      return route.fulfill({ path: path.join(dist, "css/shared-feed.css") });
    return route.abort();
  });
  await page.route(base + "/api/me/organization-workspaces", (route) =>
    route.fulfill({
      json: {
        workspaces: [
          {
            scopeType: "coalition",
            scopeId: "cedar-valley",
            displayName: "Cedar Valley",
            isAdmin: manager,
            permissions: ["posts_submit"],
          },
        ],
      },
    }),
  );
  await page.route("**/audience-groups", (route) =>
    route.fulfill({ json: { groups: [] } }),
  );
  await page.route("**/api/issues", (route) =>
    route.fulfill({ json: { issues: [] } }),
  );
  await page.route(base + api + "**", (route) => {
    const req = route.request(),
      pathname = new URL(req.url()).pathname;
    const at = api + "/CONN%23meta%23demo/facebook-posts";
    if (pathname === api && mode === "new") {
      const providerAvailability = Object.fromEntries(
        ["meta", "instagram", "threads"].map((provider) => [
          provider,
          { canStartNewConnection: true },
        ]),
      );
      return route.fulfill({ json: { connections: [], providerAvailability } });
    }
    if (pathname === api)
      return route.fulfill({ json: { connections: [facebook, instagram] } });
    if (!req.headers().authorization)
      return route.fulfill({ status: 401, json: {} });
    if (pathname === at && req.method() === "GET") {
      if (mode === "stillPending")
        return route.fulfill({
          status: 409,
          json: { error: "facebook_change_unconfirmed" },
        });
      if (mode === "unrelated")
        return route.fulfill({
          json: { ok: true, posts: [], unpublishedIds: ["different"] },
        });
      if (mode === "missing")
        return route.fulfill({ json: { ok: true, posts: [] } });
      if (mode === "unpublished")
        return route.fulfill({
          json: { ok: true, posts: [], unpublishedIds: [post.id] },
        });
      if (mode === "invalidPublication")
        return route.fulfill({
          json: { ok: true, posts: [post], unpublishedIds: [post.id] },
        });
      return route.fulfill({
        json: {
          ok: true,
          posts: [
            post,
            {
              ...post,
              id: "readonly",
              message: "Read only",
              canEdit: "true",
              canDelete: false,
              pictureUrl: "https://evil.test/picture",
              permalinkUrl: "https://facebook.com.evil.test/",
            },
          ],
        },
      });
    }
    if (pathname === at + "/" + post.id) {
      writes.push([req.method(), req.postDataJSON()]);
      if (mode === "delayed")
        return route.fulfill({
          status: 409,
          json: { ok: false, error: "facebook_change_unconfirmed" },
        });
      if (mode === "conflict")
        return route.fulfill({
          status: 409,
          json: { message: "private error details" },
        });
      if (mode === "denied") return route.fulfill({ status: 403, json: {} });
      if (req.method() === "PATCH")
        return route.fulfill({
          json: {
            ok: true,
            post: {
              ...post,
              version: "version-2",
              message: mode === "mismatch" ? "other" : revised,
            },
          },
        });
      if (req.method() === "DELETE")
        return route.fulfill({
          json: {
            ok: true,
            deleted: true,
            id: mode === "mismatch" ? "other" : post.id,
          },
        });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const panel = page.locator("[data-facebook-results]");
  const open = async () => {
    await btn("View Page posts").click();
    await expect(panel).toContainText(post.message);
    await expect(btn("Edit post")).toHaveCount(1);
    await expect(btn("Delete post")).toHaveCount(1);
    await expect(panel.locator("b,img")).toHaveCount(0);
    await expect(panel.locator("a")).toHaveAttribute("href", post.permalinkUrl);
  };
  async function screenshot(name) {
    if (!process.env.POLIS_TEST_SCREENSHOTS) return;
    await page.screenshot({
      path: path.join(
        process.env.POLIS_TEST_SCREENSHOTS,
        variant + "-" + name + ".png",
      ),
    });
  }
  try {
    await page.goto(base + pagePath, { waitUntil: "domcontentloaded" });
    const cards = page.locator(".shared-settings-provider-grid");
    await expect(cards).toContainText("Polis lists your Pages");
    await expect(cards).toContainText("Polis reads your professional profile");
    await expect(cards).toContainText("Polis reads your Threads profile");
    await expect(btn("View Page posts")).toHaveCount(0);
    await cards.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.evaluate(() => window.scrollBy(0, -90));
    await screenshot("permissions");
    mode = "success";
    await page.reload();
    await expect(btn("View Page posts")).toBeEnabled();
    await expect(cards).toContainText("Instagram account ID · 12345678");
    await expect(cards).toContainText("cedar.photos");
    await expect(cards).not.toContainText("CONN#");
    await cards.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.evaluate(() => window.scrollBy(0, -90));
    await screenshot("accounts");
    await open();
    await panel
      .getByText(post.message)
      .evaluate((el) => el.scrollIntoView({ block: "center" }));
    await screenshot("read");
    await btn("Edit post").click();
    const field = page.getByRole("textbox", { name: "Facebook message" });
    await expect(field).toHaveValue(post.message);
    await field.fill("    ");
    await expect(btn("Save to Facebook")).toBeDisabled();
    await field.fill("  " + revised + "  ");
    await screenshot("edit");
    await btn("Save to Facebook").click();
    await expect(panel).toContainText("Facebook confirmed the updated post.");
    await expect(panel).toContainText(revised);
    await btn("Delete post").click();
    await btn("Cancel").click();
    assert.deepEqual(writes, [
      ["PATCH", { version: "version-1", message: revised }],
    ]);
    await btn("Delete post").click();
    await screenshot("confirm");
    await btn("Confirm delete").click();
    await expect(panel).toContainText("Facebook confirmed deletion");
    await expect(panel).not.toContainText(revised);
    assert.deepEqual(writes[1], ["DELETE", { version: "version-2" }]);
    mode = "delayed";
    await btn("Hide Page posts").click();
    await open();
    await btn("Delete post").click();
    await btn("Confirm delete").click();
    await expect(panel).toContainText(
      "Wait 30 seconds, then select Reload posts",
    );
    await expect(btn("Delete post")).toHaveCount(0);
    await screenshot("delayed");
    for (mode of ["stillPending", "missing", "unrelated"]) {
      await btn("Reload posts").click();
      await expect(panel).toContainText("Wait 30 seconds");
      await expect(panel).not.toContainText("no longer lists");
      await expect(panel).not.toContainText("confirmed deletion");
    }
    mode = "invalidPublication";
    await btn("Reload posts").click();
    await expect(panel).toContainText("Could not load posts");
    mode = "unpublished";
    await btn("Reload posts").click();
    await expect(panel).toContainText(
      "Facebook no longer lists this Page post as published.",
    );
    await expect(panel).not.toContainText("confirmed deletion");
    await expect(btn("Delete post")).toHaveCount(0);
    await expect(btn("Reload posts")).toHaveCount(0);
    await screenshot("unpublished");
    await btn("Hide Page posts").click();
    await btn("View Page posts").click();
    await expect(panel).toContainText(
      "Facebook no longer lists this Page post as published.",
    );
    assert.equal(writes.length, 3);
    for (mode of ["conflict", "mismatch", "denied"]) {
      await btn("Hide Page posts").click();
      await open();
      await btn("Delete post").click();
      await btn("Confirm delete").click();
      await expect(panel).toContainText(
        mode === "conflict"
          ? "could not confirm"
          : mode === "denied"
            ? "unavailable"
            : "unconfirmed",
      );
      await expect(panel).not.toContainText("private error");
      await expect(panel).not.toContainText("Facebook confirmed");
      await expect(btn("Edit post")).toHaveCount(0);
    }
    mode = "mismatch";
    await btn("Hide Page posts").click();
    await open();
    await btn("Edit post").click();
    await field.fill(revised);
    await btn("Save to Facebook").click();
    await expect(panel).toContainText("Change unconfirmed");
    manager = false;
    await page.reload();
    await expect(cards).toContainText("cedar.photos");
    await expect(cards).not.toContainText("Instagram account ID");
    await expect(btn("View Page posts")).toHaveCount(0);
    if (["review", "source"].includes(variant)) {
      await page.goto(base + composePath);
      const target = page
        .locator(".shared-create-crosspost-target")
        .filter({ hasText: "Cedar Photos" });
      await expect(target).toHaveCount(1);
      const caption = page.locator("[data-create-caption-input]");
      await caption.fill("Community news #Cedar");
      await expect(page.locator("[data-create-caption-count]")).toContainText(
        "1/5",
      );
      await target.click();
      await expect(page.getByText("Instagram · Feed photo")).toBeVisible();
      await expect(caption).toHaveValue("Community news #Cedar");
      await screenshot("instagram");
      await target.click();
      await expect(page.getByText("Instagram · Feed photo")).toHaveCount(0);
    }
    assert.deepEqual(errors, []);
    console.log(variant, "passed");
  } catch (e) {
    await screenshot("failure");
    console.error(
      errors,
      (await page.locator("body").innerText()).slice(-1200),
    );
    throw e;
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.POLIS_CHROMIUM_PATH,
    headless: true,
  });
  try {
    for (const variant of Object.keys(variants))
      await scenario(browser, variant);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
