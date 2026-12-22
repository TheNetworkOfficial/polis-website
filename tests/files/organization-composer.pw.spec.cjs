const { test: base, expect, chromium } = require("@playwright/test");
// A fresh process per test keeps Chromium's synthetic Windows camera available.
const test = base.extend({
  page: async ({ baseURL, launchOptions }, use) => {
    const browser = await chromium.launch({
      ...launchOptions,
      args: [
        ...(launchOptions.args || []),
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
      ],
    });
    try {
      const context = await browser.newContext({
        baseURL,
        permissions: ["camera", "microphone"],
        viewport: { width: 1280, height: 900 },
      });
      await use(await context.newPage());
    } finally {
      await browser.close();
    }
  },
});
const path = require("node:path");
const fs = require("node:fs");
const sourceVideo = fs.readFileSync(
  path.join(__dirname, "fixtures/saved-editor-source.mp4"),
);
const BASE = "/workspace/coalition/org-one/work/publishing";
const API = "/api/organizations/coalition/org-one";
const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aBK8AAAAASUVORK5CYII=",
  "base64",
);
const pinned = [
  {
    assetId: "photo",
    sourceAssetVersionId: "version-one",
    mediaType: "image",
    altText: "Community photo",
    order: 0,
  },
];

async function fixture(
  page,
  {
    draft,
    permissions = ["posts_submit"],
    conflict = false,
    workspaceGate,
    descriptorVersion,
    sourceDenied = false,
    sourceDurationMs = 3000,
  } = {},
) {
  const writes = [],
    moderationOptIns = [],
    uploads = [],
    errors = [],
    sourceFetches = [];
  const origin = new URL(test.info().project.use.baseURL).origin;
  let current = draft || {
    draftId: "draft-one",
    version: 4,
    state: "editing",
    actorUserId: "actor",
    content: {
      type: "image",
      imageUrl: "/test-media/photo.png",
      description: "Saved caption",
      visibility: "public",
    },
  };
  await page.addInitScript(() => {
    const token = `e30.${btoa(JSON.stringify({ sub: "actor", name: "Test author" }))}.test`;
    sessionStorage.setItem(
      "sharedFeedSession.v1",
      JSON.stringify({
        idToken: token,
        accessToken: token,
        expiresAt: Date.now() + 3600000,
      }),
    );
    let config;
    Object.defineProperty(window, "__POLIS_WEB_APP__", {
      configurable: true,
      get: () => config,
      set: (value) => {
        config = { ...value, apiBaseUrl: location.origin };
      },
    });
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  await page.route("**/test-media/**", (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.includes("source-")) sourceFetches.push(pathname);
    return route.fulfill(
      pathname.endsWith(".mp4")
        ? { contentType: "video/mp4", body: sourceVideo }
        : { contentType: "image/png", body: pixel },
    );
  });
  await page.route("**/test-upload", (route) => {
    uploads.push(route.request().postDataBuffer()?.length || 0);
    return route.fulfill({ contentType: "application/json", body: "{}" });
  });
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      method = request.method();
    const reply = (body, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(body),
      });
    const body = method === "GET" ? null : request.postDataJSON();
    if (
      request.headers()["x-polis-publication-moderation"] !== undefined ||
      body?.publicationModerationDraftId !== undefined ||
      body?.publicationModerationCoverAssetId !== undefined
    ) {
      moderationOptIns.push(url.pathname);
    }
    if (body) writes.push({ path: url.pathname, method, body });
    if (url.pathname === "/api/profile/me")
      return reply({
        profile: { userId: "actor", displayName: "Test author" },
      });
    if (url.pathname === "/api/me/policy-acceptance")
      return reply({ ok: true, accepted: true });
    if (url.pathname === "/api/me/organization-workspaces") {
      if (workspaceGate) await workspaceGate;
      return reply({
        workspaces: [
          {
            scopeType: "coalition",
            scopeId: "org-one",
            displayName: "Community Alliance",
            permissions,
          },
        ],
      });
    }
    if (url.pathname === "/api/coalitions/org-one")
      return reply({
        coalition: { coalitionId: "org-one", name: "Community Alliance" },
        membership: { status: "active", roleKey: "member", permissions },
      });
    if (url.pathname === "/api/issues")
      return reply({ issues: [{ issueId: "education", label: "Education" }] });
    if (url.pathname.endsWith("/audience-groups"))
      return reply({ groups: [{ groupId: "neighbors", name: "Neighbors" }] });
    if (url.pathname.endsWith("/social/connections"))
      return reply({
        connections: [
          {
            connectionId: "instagram-one",
            provider: "instagram",
            targets: [
              {
                targetId: "channel-one",
                provider: "instagram",
                label: "Community channel",
                canPublishVideo: true,
                canPublishImage: true,
              },
            ],
          },
        ],
      });
    if (url.pathname === "/api/uploads/create")
      return reply({
        uid: `upload-${writes.length}`,
        uploadUrl: `${url.origin}/test-upload`,
        deliveryUrl: `${url.origin}/test-media/photo.png`,
        requiresMultipart: true,
        method: "POST",
      });
    if (url.pathname === "/api/posts/metadata") return reply({ ok: true });
    if (url.pathname === "/api/posts")
      return reply({ postId: "personal-created" });
    if (url.pathname.endsWith("/preview"))
      return reply({
        url: `${url.origin}/test-media/photo.png`,
        contentType: "image/png",
        expiresInSeconds: 300,
      });
    if (url.pathname === `${API}/post-drafts` && method === "GET")
      return reply({ drafts: [current] });
    if (url.pathname === `${API}/post-drafts/draft-one` && method === "GET")
      return reply({ draft: current });
    if (url.pathname === `${API}/post-drafts/revision-one` && method === "GET")
      return reply({ draft: current });
    if (url.pathname.endsWith("/editable-media") && method === "GET") {
      if (sourceDenied) return reply({ error: "forbidden" }, 403);
      const items = current.content.mediaItems?.length
        ? current.content.mediaItems
        : [{ mediaType: current.content.type }];
      return reply({
        ok: true,
        draftId: current.draftId,
        version: descriptorVersion ?? current.version,
        expiresInSeconds: 300,
        items: items.map((item, order) => ({
          order,
          sourceKey: `source-${order}`,
          mediaType: item.mediaType,
          filename: `source-${order}.${item.mediaType === "video" ? "mp4" : "png"}`,
          contentType: item.mediaType === "video" ? "video/mp4" : "image/png",
          durationMs: item.mediaType === "video" ? sourceDurationMs : undefined,
          url: `${url.origin}/test-media/source-${order}.${item.mediaType === "video" ? "mp4" : "png"}`,
          recipe:
            current.content.mediaEdits?.[order]?.recipe ||
            (items.length === 1
              ? {
                  trim: current.content.trim,
                  editTimeline: current.content.editTimeline,
                  cover: current.content.cover,
                }
              : {}),
        })),
      });
    }
    if (url.pathname.endsWith("/revise")) {
      current = {
        ...current,
        draftId: "revision-one",
        state: "editing",
        version: 1,
      };
      return reply({ draft: current });
    }
    if (
      url.pathname.includes("/post-drafts") &&
      ["POST", "PATCH"].includes(method)
    ) {
      if (conflict && method === "PATCH")
        return reply({ error: "draft_version_conflict" }, 409);
      if (url.pathname.endsWith("/submit") || url.pathname.endsWith("/approve"))
        return reply({ draft: { ...current, state: "pending_approval" } });
      current = {
        ...current,
        version: current.version + 1,
        state:
          body.mediaEdits && current.state === "pending_approval"
            ? "editing"
            : current.state,
        content: { ...current.content, ...body },
      };
      return reply({ draft: current });
    }
    return reply({ items: [], connections: [], groups: [] });
  });
  return {
    writes,
    moderationOptIns,
    uploads,
    errors,
    sourceFetches,
    get draft() {
      return current;
    },
  };
}

async function capture(page, name, fullPage = true) {
  if (process.env.POLIS_VISUAL_QA_OUTPUT)
    await page.screenshot({
      path: path.join(process.env.POLIS_VISUAL_QA_OUTPUT, `${name}.png`),
      fullPage,
    });
}

test("workspace creation waits for its organization identity before showing tools", async ({
  page,
}) => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  await fixture(page, { workspaceGate: gate });
  try {
    await page.goto(`${BASE}/new`);
    await expect(
      page.getByText("Checking organization access…", { exact: true }),
    ).toBeVisible();
    await expect(page.locator(".shared-create-layout")).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.locator(".shared-create-hero h1")).toHaveText(
    "Posting as Community Alliance",
  );
});

for (const organization of [false, true]) {
  test.describe(
    organization ? "organization capture" : "personal capture",
    () => {
      test(`${organization ? "workspace" : "personal"} creation shares camera, teleprompter and video edit tools`, async ({
        page,
      }) => {
        const f = await fixture(page);
        await page.goto(organization ? `${BASE}/new` : "/create");
        await expect(page.locator(".shared-create-hero h1")).toHaveText(
          organization
            ? "Posting as Community Alliance"
            : "Create a Polis post",
        );
        await expect(page.locator(".shared-create-teleprompter")).toBeVisible();
        await page
          .locator('[data-action="post-composer-teleprompter-toggle"]')
          .click();
        await page
          .locator('[data-create-field="teleprompter.script"]')
          .fill("Our community deserves a clear voice.");
        await page
          .locator('[data-action="post-composer-camera-start"]')
          .click();
        await expect
          .poll(() =>
            page
              .locator("[data-create-camera-preview]")
              .evaluate((video) => video.readyState),
          )
          .toBeGreaterThan(1);
        await expect(
          page.locator(".shared-create-teleprompter-overlay"),
        ).toContainText("Our community deserves a clear voice.");
        await page
          .locator('[data-action="post-composer-record-start"]')
          .click();
        await expect(
          page.locator(".shared-create-teleprompter-overlay.is-scrolling"),
        ).toBeVisible();
        await expect(
          page.locator(".shared-create-camera__hud strong"),
        ).toContainText("0:02");
        const controlLines = () =>
          page
            .locator(
              ".shared-create-source-row .shared-feed-chip > span, .shared-create-camera__actions .shared-feed-chip > span, .shared-create-teleprompter__actions .shared-feed-chip",
            )
            .evaluateAll((nodes) =>
              nodes.map((node) => {
                const range = document.createRange();
                range.selectNodeContents(node);
                return {
                  label: node.textContent.trim(),
                  lines: range.getClientRects().length,
                };
              }),
            );
        expect(
          (await controlLines()).every((control) => control.lines === 1),
        ).toBe(true);
        expect(
          await page
            .locator("[data-create-file]")
            .first()
            .evaluate((input) => getComputedStyle(input).opacity),
        ).toBe("0");
        await page
          .locator(".shared-create-camera__actions")
          .scrollIntoViewIfNeeded();
        await capture(
          page,
          `${organization ? "workspace" : "personal"}-teleprompter-recording-viewport`,
          false,
        );
        await page
          .locator(".shared-create-source-row")
          .evaluate((node) => node.scrollIntoView({ block: "center" }));
        await capture(
          page,
          `${organization ? "workspace" : "personal"}-source-controls-viewport`,
          false,
        );
        await page
          .locator(".shared-create-teleprompter__header")
          .evaluate((node) => node.scrollIntoView({ block: "center" }));
        await capture(
          page,
          `${organization ? "workspace" : "personal"}-teleprompter-controls-viewport`,
          false,
        );
        await page.setViewportSize({ width: 390, height: 844 });
        expect(
          (await controlLines()).every((control) => control.lines === 1),
        ).toBe(true);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        await page
          .locator(".shared-create-camera__actions")
          .scrollIntoViewIfNeeded();
        await capture(
          page,
          `${organization ? "workspace" : "personal"}-teleprompter-mobile-viewport`,
          false,
        );
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.locator('[data-action="post-composer-record-stop"]').click();
        for (const name of ["trim", "captions", "text-panel", "cover"])
          await expect(page.locator(`.shared-create-${name}`)).toBeVisible();
        await page
          .locator('[data-create-field="edit.textOverlayEnabled"]')
          .check();
        await page
          .locator('[data-create-field="edit.overlayText"]')
          .fill("Community update");
        await page
          .locator('[data-action="post-composer-caption-seed"]')
          .click();
        await expect(page.locator(".shared-create-caption-rows")).toContainText(
          "Our community deserves a clear voice.",
        );
        await page
          .locator("[data-create-caption-input]")
          .fill("An update for our neighbors.");
        await page.locator('[name="allowComments"]').uncheck();
        await capture(
          page,
          `${organization ? "workspace" : "personal"}-video-editor`,
        );
        await page
          .getByRole("button", {
            name: organization ? "Save draft" : "Publish video",
            exact: true,
          })
          .click();
        if (organization) await expect(page).toHaveURL(new RegExp(`${BASE}$`));
        else
          await expect(page.locator(".shared-page__banner")).toHaveText(
            "Video upload started. It will appear when processing finishes.",
          );
        const saved = f.writes.find(
          (write) =>
            write.path === (organization ? `${API}/post-drafts` : "/api/posts"),
        );
        expect(saved.body.type).toBe("video");
        const edit = JSON.parse(saved.body.editTimeline);
        expect(
          edit.ops.some(
            (op) =>
              op.type === "overlay_text" && op.text === "Community update",
          ),
        ).toBe(true);
        expect(edit.captionTracks).toHaveLength(1);
        expect(saved.body.postReviewPreferences.allowComments).toBe(false);
        if (organization) {
          expect(saved.body.expectedActorUserId).toBe("actor");
          expect(f.writes.some((write) => write.path === "/api/posts")).toBe(
            false,
          );
        }
        expect(f.uploads.length).toBeGreaterThan(0);
        expect(f.errors).toEqual([]);
      });

      test(`${organization ? "workspace" : "personal"} image upload preserves review settings`, async ({
        page,
      }) => {
        const f = await fixture(page);
        await page.goto(organization ? `${BASE}/new` : "/create");
        await expect(page.locator(".shared-create-hero h1")).toHaveText(
          organization
            ? "Posting as Community Alliance"
            : "Create a Polis post",
        );
        const chooser = page.waitForEvent("filechooser");
        await page.locator(".shared-create-file-chip").first().click();
        await (
          await chooser
        ).setFiles({
          name: "photo.png",
          mimeType: "image/png",
          buffer: pixel,
        });
        await expect(
          page.locator(".shared-create-media-meta strong"),
        ).toHaveText("photo.png");
        await page
          .locator("[data-create-caption-input]")
          .fill("A community photo.");
        await page.locator('[name="visibility"]').selectOption("followers");
        await page.locator('[name="aiGeneratedContent"]').check();
        await page
          .getByRole("button", {
            name: organization ? "Save draft" : "Publish image",
            exact: true,
          })
          .click();
        if (organization) await expect(page).toHaveURL(new RegExp(`${BASE}$`));
        else
          await expect(page.locator(".shared-page__banner")).toHaveText(
            "Post published.",
          );
        const saved = f.writes.find(
          (write) =>
            write.path === (organization ? `${API}/post-drafts` : "/api/posts"),
        );
        expect(saved.body).toMatchObject({
          type: "image",
          description: "A community photo.",
          visibility: "followers",
          postReviewPreferences: { aiGeneratedContent: true },
        });
        expect(saved.body.imageUrl).toContain("/test-media/photo.png");
        expect(f.moderationOptIns).toEqual([]);
        expect(f.errors).toEqual([]);
      });
    },
  );
}

test("Files draft edits preserve pinned sources and submit the saved version", async ({
  page,
}) => {
  const f = await fixture(page, {
    draft: {
      draftId: "draft-one",
      version: 4,
      state: "editing",
      actorUserId: "actor",
      content: {
        type: "image",
        mediaItems: pinned,
        description: "Files caption",
        visibility: "public",
      },
    },
  });
  await page.goto(`${BASE}/drafts/draft-one`);
  await expect(page.locator("[data-create-caption-input]")).toHaveValue(
    "Files caption",
  );
  await expect(page.locator("[data-create-file]").first()).toBeDisabled();
  await expect(page.locator(".shared-create-teleprompter")).toHaveCount(0);
  await expect(page.locator(".shared-create-upload-note")).toContainText(
    "Open saved media in the editor",
  );
  await page
    .locator("[data-create-caption-input]")
    .fill("Reviewed Files caption");
  await page.locator('[name="visibility"]').selectOption("custom");
  await page.getByLabel("Neighbors", { exact: true }).check();
  await page.locator('[name="allowComments"]').uncheck();
  await capture(page, "files-draft-review");
  await page
    .getByRole("button", { name: "Submit for approval", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`${BASE}$`));
  const save = f.writes.find((write) => write.method === "PATCH");
  expect(save.body).toMatchObject({
    expectedVersion: 4,
    expectedActorUserId: "actor",
    description: "Reviewed Files caption",
    visibility: "custom",
    audienceGroupIds: ["neighbors"],
    postReviewPreferences: { allowComments: false },
  });
  expect(save.body.mediaItems).toBeUndefined();
  expect(f.draft.content.mediaItems).toEqual(pinned);
  expect(
    f.writes.find((write) => write.path.endsWith("/submit")).body
      .expectedVersion,
  ).toBe(5);
  expect(f.uploads).toEqual([]);
});

test("a published Files post opens a revision with the same pinned source", async ({
  page,
}) => {
  const f = await fixture(page, {
    draft: {
      draftId: "draft-one",
      version: 7,
      state: "published",
      actorUserId: "actor",
      content: {
        type: "image",
        mediaItems: pinned,
        description: "Published Files post",
        visibility: "public",
      },
    },
  });
  await page.goto(`${BASE}/drafts/draft-one`);
  await expect(page.locator("[data-create-caption-input]")).toBeDisabled();
  await expect(
    page.locator('[data-action="post-composer-topic-picker-toggle"]'),
  ).toBeDisabled();
  await expect(page.locator("[data-create-crosspost-target]")).toBeDisabled();
  await page
    .getByRole("button", { name: "Create revision", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`${BASE}/drafts/revision-one$`));
  await expect(page.locator("[data-create-caption-input]")).toBeEnabled();
  expect(
    f.writes.find((write) => write.path.endsWith("/revise")).body,
  ).toMatchObject({ expectedVersion: 7, expectedActorUserId: "actor" });
  expect(f.draft.content.mediaItems).toEqual(pinned);
});

test("another author’s draft stays read-only for a member without approval authority", async ({
  page,
}) => {
  const f = await fixture(page, {
    draft: {
      draftId: "draft-one",
      version: 4,
      state: "pending_approval",
      actorUserId: "writer",
      content: {
        type: "image",
        imageUrl: "/test-media/photo.png",
        visibility: "public",
        description: "Another author",
      },
    },
  });
  await page.goto(`${BASE}/drafts/draft-one`);
  await expect(page.locator("[data-create-caption-input]")).toHaveValue(
    "Another author",
  );
  await expect(page.locator("[data-create-caption-input]")).toBeDisabled();
  await expect(page.locator('[name="visibility"]')).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Save draft", exact: true }),
  ).toBeDisabled();
  expect(f.writes).toEqual([]);
});

test("stale draft edits fail before the approval action", async ({ page }) => {
  const f = await fixture(page, {
    permissions: ["posts_approve_manage"],
    conflict: true,
    draft: {
      draftId: "draft-one",
      version: 4,
      state: "pending_approval",
      actorUserId: "writer",
      content: {
        type: "image",
        imageUrl: "/test-media/photo.png",
        visibility: "public",
        description: "Approval review",
      },
    },
  });
  await page.goto(`${BASE}/drafts/draft-one`);
  await expect(page.locator("[data-create-caption-input]")).toBeEnabled();
  await page
    .locator("[data-create-caption-input]")
    .fill("Edited during review");
  await page
    .getByRole("button", { name: "Approve and publish", exact: true })
    .click();
  await expect(page.locator(".shared-page__error")).toContainText(
    "This draft changed",
  );
  expect(
    f.writes.filter((write) => write.path.endsWith("/approve")),
  ).toHaveLength(0);
});

test("approving an untouched pending draft publishes its reviewed version without a save", async ({
  page,
}) => {
  const f = await fixture(page, {
    permissions: ["posts_approve_manage"],
    draft: {
      draftId: "draft-one",
      version: 4,
      state: "pending_approval",
      actorUserId: "writer",
      content: {
        type: "image",
        imageUrl: "/test-media/photo.png",
        visibility: "public",
        description: "Approval review",
      },
    },
  });
  await page.goto(`${BASE}/drafts/draft-one`);
  await page
    .getByRole("button", { name: "Approve and publish", exact: true })
    .click();
  await expect
    .poll(() => f.writes.filter((w) => w.path.endsWith("/approve")).length)
    .toBe(1);
  expect(f.writes.filter((w) => w.method === "PATCH")).toEqual([]);
  expect(
    f.writes.find((w) => w.path.endsWith("/approve")).body.expectedVersion,
  ).toBe(4);
  expect(f.moderationOptIns).toEqual([]);
});

test("saved ordinary video opens in the shared editor and saves a recipe without reupload", async ({
  page,
}) => {
  const f = await fixture(page, {
    draft: {
      draftId: "draft-one",
      version: 4,
      state: "editing",
      actorUserId: "actor",
      content: {
        type: "video",
        cfUid: "retained-original",
        videoUrl: "/test-media/source-0.mp4",
        description: "Saved video",
        visibility: "public",
        trim: { startMs: 200, endMs: 2700 },
      },
    },
  });
  await page.goto(`${BASE}/drafts/draft-one`);
  await page
    .getByRole("button", { name: "Edit media 1: Video", exact: true })
    .click();
  await expect(page.locator(".shared-create-trim")).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator(".shared-create-preview-video")
        .evaluate((video) => video.readyState),
    )
    .toBeGreaterThan(1);
  await expect(
    page.locator('[data-create-field="edit.trimStartSeconds"]'),
  ).toHaveValue("0.2");
  await page.locator('[data-create-field="edit.textOverlayEnabled"]').check();
  await page
    .locator('[data-create-field="edit.overlayText"]')
    .fill("Edited from saved original");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${BASE}$`));
  const saved = f.writes.find((write) => write.method === "PATCH").body;
  expect(saved.cfUid).toBe("retained-original");
  expect(saved.mediaEdits).toHaveLength(1);
  expect(saved.mediaEdits[0]).toMatchObject({
    order: 0,
    sourceKey: "source-0",
    recipe: {
      trim: { startMs: 200, endMs: 2700 },
      overlayTextOps: [{ text: "Edited from saved original" }],
    },
  });
  expect(f.uploads).toEqual([]);
  expect(
    f.writes.some(
      (write) =>
        write.path === "/api/uploads/create" || write.path === "/api/posts",
    ),
  ).toBe(false);
});

test("mixed Files collection preserves selected targets and all recipes through save and reopen", async ({
  page,
}) => {
  const items = [
    ...pinned,
    {
      assetId: "video-two",
      sourceAssetVersionId: "version-two",
      mediaType: "video",
      order: 1,
    },
    {
      assetId: "video-three",
      sourceAssetVersionId: "version-three",
      mediaType: "video",
      order: 2,
    },
  ];
  const originalRecipes = [
    { order: 0, sourceKey: "source-0", recipe: {} },
    {
      order: 1,
      sourceKey: "source-1",
      recipe: {
        trim: { startMs: 200, endMs: 2700 },
        overlayTextOps: [
          {
            type: "overlay_text",
            text: "Original second",
            x: 0.5,
            y: 0.5,
            scale: 1,
            startMs: 0,
            endMs: 2700,
            color: "#ffffff",
          },
        ],
      },
    },
    { order: 2, sourceKey: "source-2", recipe: {} },
  ];
  const f = await fixture(page, {
    permissions: ["posts_approve_manage"],
    draft: {
      draftId: "draft-one",
      version: 4,
      state: "pending_approval",
      actorUserId: "writer",
      content: {
        type: "image",
        mediaItems: items,
        mediaEdits: originalRecipes,
        description: "Mixed approved originals",
        visibility: "public",
      },
    },
  });
  await page.goto(`${BASE}/drafts/draft-one`);
  await page
    .getByRole("button", { name: "Edit media 2: Video", exact: true })
    .click();
  await expect(
    page.locator('[data-create-field="edit.overlayText"]'),
  ).toHaveValue("Original second");
  await page
    .locator('[data-create-field="edit.overlayText"]')
    .fill("Edited second video");
  await page
    .locator('[data-create-field="cover.titleText"]')
    .fill("Second cover");
  await page
    .getByRole("button", { name: "Edit media 3: Video", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Edit media 3: Video", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.locator('[data-create-field="edit.textOverlayEnabled"]').check();
  await page
    .locator('[data-create-field="edit.overlayText"]')
    .fill("Edited third video");
  await page
    .getByRole("button", { name: "Edit media 1: Image", exact: true })
    .click();
  await expect(page.locator(".shared-create-trim")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Edit media 2: Video", exact: true })
    .click();
  await expect(
    page.locator('[data-create-field="edit.overlayText"]'),
  ).toHaveValue("Edited second video");
  await expect(
    page.locator('[data-create-field="cover.titleText"]'),
  ).toHaveValue("Second cover");
  await expect(
    page.getByRole("button", { name: "Edit media 2: Video", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(
    f.sourceFetches.filter((url) => url.endsWith("source-1.mp4")),
  ).toHaveLength(1);
  for (const button of await page
    .locator(".shared-create-captions__actions button")
    .all()) {
    expect((await button.boundingBox()).height).toBeLessThan(65);
  }
  await capture(page, "saved-files-shared-editor", false);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await capture(page, "saved-files-shared-editor-mobile", false);
  await page
    .getByRole("button", { name: "Save edits for review", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`${BASE}$`));
  const saved = f.writes.find((write) => write.method === "PATCH").body;
  expect(saved.type).toBe("image");
  expect(saved.mediaItems).toBeUndefined();
  expect(
    saved.mediaEdits.map(({ order, sourceKey }) => ({ order, sourceKey })),
  ).toEqual(
    originalRecipes.map(({ order, sourceKey }) => ({ order, sourceKey })),
  );
  expect(saved.mediaEdits[0].recipe).toEqual({});
  expect(saved.mediaEdits[1].recipe.overlayTextOps[0].text).toBe(
    "Edited second video",
  );
  expect(saved.mediaEdits[1].recipe.cover.textLayers[0].text).toBe(
    "Second cover",
  );
  expect(saved.mediaEdits[2].recipe.overlayTextOps[0].text).toBe(
    "Edited third video",
  );
  expect(f.draft.content.mediaItems).toEqual(items);
  expect(f.draft.state).toBe("editing");
  expect(
    f.writes.some((write) =>
      /\/(approve|direct-publish|submit)$/.test(write.path),
    ),
  ).toBe(false);
  expect(f.uploads).toEqual([]);
  await page.goto(`${BASE}/drafts/draft-one`);
  await page
    .getByRole("button", { name: "Edit media 2: Video", exact: true })
    .click();
  await expect(
    page.locator('[data-create-field="edit.overlayText"]'),
  ).toHaveValue("Edited second video");
});

test("source access denial never downloads or saves media", async ({
  page,
}) => {
  const f = await fixture(page, { sourceDenied: true });
  await page.goto(`${BASE}/drafts/draft-one`);
  await page
    .getByRole("button", { name: "Edit media 1: Image", exact: true })
    .click();
  await expect(page.locator(".shared-page__error")).toContainText(
    "permissions changed",
  );
  expect(f.sourceFetches).toEqual([]);
  expect(f.writes).toEqual([]);
});

test("a custom cover uploads only its new image and saves its ID with the retained original", async ({
  page,
}) => {
  const f = await fixture(page, {
    draft: {
      draftId: "draft-one",
      version: 4,
      state: "editing",
      actorUserId: "actor",
      content: {
        type: "video",
        cfUid: "retained-original",
        description: "Saved video",
        visibility: "public",
      },
    },
  });
  await page.goto(`${BASE}/drafts/draft-one`);
  await page
    .getByRole("button", { name: "Edit media 1: Video", exact: true })
    .click();
  await expect(page.locator(".shared-create-cover")).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await page.locator(".shared-create-cover-upload").click();
  await (
    await chooser
  ).setFiles({ name: "new-cover.png", mimeType: "image/png", buffer: pixel });
  await expect(page.locator(".shared-create-cover-upload em")).toHaveText(
    "new-cover.png",
  );
  await page
    .getByRole("textbox", { name: "Cover text", exact: true })
    .fill("Cover headline");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${BASE}$`));
  const created = f.writes.filter(
    (write) => write.path === "/api/uploads/create",
  );
  expect(created).toHaveLength(1);
  expect(created[0].body).toMatchObject({
    type: "image",
    fileName: "new-cover.png",
  });
  expect(f.uploads).toHaveLength(1);
  const saved = f.writes.find((write) => write.method === "PATCH").body;
  expect(saved.cfUid).toBe("retained-original");
  expect(saved.mediaEdits[0].recipe.cover).toMatchObject({
    source: "uploaded_image",
    sourceUploadId: expect.any(String),
    textLayers: [{ text: "Cover headline" }],
  });
  expect(saved.mediaEdits[0].recipe.cover.renderedUrl).toBeUndefined();
  expect(saved.mediaEdits[0].recipe.cover.renderedUploadId).toBeUndefined();
  expect(JSON.stringify(saved.mediaEdits)).not.toContain("blob:");
});

test("descriptor version changes never download or overwrite a stale draft", async ({
  page,
}) => {
  const f = await fixture(page, { descriptorVersion: 5 });
  await page.goto(`${BASE}/drafts/draft-one`);
  await page
    .getByRole("button", { name: "Edit media 1: Image", exact: true })
    .click();
  await expect(page.locator(".shared-page__error")).toContainText(
    "This draft changed",
  );
  expect(f.sourceFetches).toEqual([]);
  expect(f.writes).toEqual([]);
});

test("approved saved sources over six minutes open without new-upload duration rejection", async ({
  page,
}) => {
  const f = await fixture(page, {
    sourceDurationMs: 20 * 60 * 1000,
    draft: {
      draftId: "draft-one",
      version: 4,
      state: "editing",
      actorUserId: "actor",
      content: {
        type: "video",
        cfUid: "long-approved-original",
        description: "Existing long source",
        visibility: "public",
      },
    },
  });
  await page.goto(`${BASE}/drafts/draft-one`);
  await page
    .getByRole("button", { name: "Edit media 1: Video", exact: true })
    .click();
  await expect(page.locator(".shared-create-timeline")).toContainText(
    "20:00 source",
  );
  await expect(
    page.getByRole("button", { name: "Save draft", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${BASE}$`));
  expect(
    f.writes.find((write) => write.method === "PATCH").body.mediaEdits[0]
      .recipe,
  ).toEqual({});
  expect(f.uploads).toEqual([]);
});
