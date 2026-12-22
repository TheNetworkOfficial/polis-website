import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import { moduleUrl } from "./module-fixture.mjs";

const moderation = await import(
  await moduleUrl("organizationPublicationModeration")
);
const source = await readFile(
  new URL(
    "../../frontend/src/pages/shared-feed/shared-feed.js",
    import.meta.url,
  ),
  "utf8",
);

// Exercise the browser's actual request/receipt path with an in-memory API.
function extract(name) {
  const start = source.match(
    new RegExp("^.*function " + name + "\\(", "m"),
  )?.index;
  assert.notEqual(start, undefined);
  return source.slice(start, source.indexOf("\n}", start) + 2);
}

async function publish({
  enabled,
  image = false,
  cover = false,
  organization = false,
  changeDuringMetadata = false,
  status = 201,
  result = { postId: "post" },
} = {}) {
  const calls = [],
    downloads = [],
    notices = [];
  const composer = {
    file: { type: image ? "image/jpeg" : "video/mp4", name: "test", size: 100 },
    mediaType: image ? "image" : "video",
    visibility: "public",
    description: "Sample",
    createdPostId: "prior",
    saveToDevice: true,
    cover: cover
      ? { source: "uploaded_image", imageFile: { type: "image/jpeg", size: 8 } }
      : { source: "frame" },
    ...(organization
      ? {
          organization: { requestId: "org-request", permissions: {} },
          existingContent: {
            type: "video",
            cfUid: "prior",
            publicationModerationDraftId: "old",
            publicationModerationCoverAssetId: "old-cover",
          },
        }
      : {}),
  };
  const noop = () => {};
  const context = {
    ...moderation,
    state: { pages: { create: composer }, auth: {} },
    window: {},
    publicationModerationClient: enabled,
    normalizeString: (value) => String(value ?? "").trim(),
    scheduleRender: noop,
    syncPostComposerInlineTextFromDom: noop,
    updatePostComposerField: noop,
    currentOrganizationWorkspaceContext: noop,
    postComposerVideoDurationError: noop,
    firstInvalidPostComposerCrosspostSelection: noop,
    postComposerHasSelectedYouTubeTarget: noop,
    postComposerOrganizationAction: () => "direct-publish",
    createPostComposerSaveExportState: () => ({}),
    POST_COMPOSER_MAX_VIDEO_SECONDS: 360,
    normalizeCreateUploadPayload: (payload) => payload,
    uploadPostComposerFile: noop,
    readPostComposerIssueIds: () => [],
    buildPostComposerCrosspostSelections: () => [],
    buildPostComposerCrosspostDraft: () => ({}),
    normalizePostComposerCover: () => composer.cover,
    postComposerCoverFrameMs: () => 0,
    postComposerCoverTextLayer: noop,
    buildPostComposerEditTimeline: () => "",
    postComposerTrimRange: () => ({}),
    normalizePostComposerEdit: () => ({}),
    buildComposerMediaItems: () => [],
    showToast: (value) => notices.push(value),
    preparePostComposerSaveDownload: async (postId) => downloads.push(postId),
    organizationPublishingPage: {
      saveComposer: async (_, body) =>
        calls.push({ path: "organization", body }),
    },
    getApiBaseUrl: () => "https://api.test",
    buildAuthorizedHeaders: () => ({}),
    requestSession: { prepare: async () => ({ assertCurrent: noop }) },
    fetch: async (url, options) => {
      const path = new URL(url).pathname;
      calls.push({
        path,
        headers: options.headers,
        body: JSON.parse(options.body),
      });
      if (changeDuringMetadata && path === "/api/posts/metadata")
        composer.visibility = "private";
      return {
        ok: true,
        status: path === "/api/posts" ? status : 200,
        json: async () =>
          path === "/api/uploads/create"
            ? {
                postId: "post",
                uid: calls.length === 1 ? "primary" : "cover",
                uploadUrl: "https://upload.test",
              }
            : result,
      };
    },
  };
  const submit = vm.runInNewContext(
    [
      "fetchJsonRaw",
      "submitPostComposer",
      "postComposerErrorMessage",
      "postComposerReviewPreferences",
      "organizationComposerContent",
      "textOrganizationComposerAction",
      "postComposerCoverPayload",
      "uploadPostComposerCoverImageIfNeeded",
    ]
      .map(extract)
      .join("\n") + "\nconst fetchJson = fetchJsonRaw; submitPostComposer;",
    context,
  );
  await submit(new FormData());
  if (!changeDuringMetadata) assert.equal(composer.error, "");
  return { calls, downloads, notices, composer };
}

test("ordinary publishes retain existing 201 behavior and do not opt in by default", async () => {
  for (const enabled of [undefined, false, "true"]) {
    const { calls, downloads, composer } = await publish({
      enabled,
      cover: true,
    });
    assert.equal(calls.length, 4);
    for (const { headers, body } of calls) {
      assert.equal(headers["X-Polis-Publication-Moderation"], undefined);
      assert.equal(body.publicationModerationDraftId, undefined);
      assert.equal(body.publicationModerationCoverAssetId, undefined);
    }
    assert.equal(composer.createdPostId, "post");
    assert.deepEqual(downloads, ["post"]);
  }
  assert.equal(
    (await publish({ image: true })).composer.notice,
    "Post published.",
  );
});

test("opted-in primary, cover, metadata and create requests bind one private revision", async () => {
  const { calls, downloads, composer } = await publish({
    enabled: true,
    cover: true,
    status: 202,
    result: {
      postId: "post",
      status: "PROCESSING",
      publicationModerationStatus: "checking",
      publicationModerationRevision: "v1",
    },
  });
  const id = calls[0].body.publicationModerationDraftId;
  assert.match(id, /^[\w-]{1,128}$/u);
  assert.deepEqual(
    calls.map(({ path }) => path),
    [
      "/api/uploads/create",
      "/api/uploads/create",
      "/api/posts/metadata",
      "/api/posts",
    ],
  );
  for (const { headers, body } of calls) {
    assert.equal(headers["X-Polis-Publication-Moderation"], "1");
    assert.equal(body.publicationModerationDraftId, id);
    assert.equal(body.visibility, "public");
  }
  for (const { body } of calls.slice(2))
    assert.equal(body.publicationModerationCoverAssetId, "cover");
  assert.deepEqual(downloads, []);
  assert.match(composer.notice, /Checking/);
  assert.equal(composer.createdPostId, "");
});

test("HTTP 202 and nested moderation holds suppress early links and downloads, even after rollback", async () => {
  for (const image of [false, true]) {
    for (const [status, result] of [
      [202, { postId: "pending" }],
      [201, { post: { publicationModerationStatus: "under_review" } }],
      [201, { item: { publicationModerationStatus: "unrecognized" } }],
      [
        201,
        {
          publicationModerationStatus: "approved",
          pendingPublicationModerationRevision: "replacement",
        },
      ],
      [201, { publicationModerationStatus: "rejected" }],
      [201, { publicationModerationStatus: "media_failed" }],
    ]) {
      const { downloads, notices, composer } = await publish({
        image,
        status,
        result,
      });
      assert.equal(composer.createdPostId, "");
      assert.deepEqual(downloads, []);
      assert.equal(notices.length, 1);
      assert.doesNotMatch(notices[0], /Post published|watermarked/);
    }
  }
});

test("organization replacements retain the request key and remove old media references", async () => {
  const { calls } = await publish({ enabled: true, organization: true });
  assert.equal(calls.length, 2);
  for (const { body } of calls)
    assert.equal(body.publicationModerationDraftId, "org-request");
  assert.equal(calls[1].body.cfUid, "primary");
  assert.equal(calls[1].body.publicationModerationCoverAssetId, undefined);
});

test("a changed audience stops finalization after metadata is sent", async () => {
  const { calls, composer, downloads } = await publish({
    enabled: true,
    changeDuringMetadata: true,
  });
  assert.equal(calls.at(-1).path, "/api/posts/metadata");
  assert.equal(composer.createdPostId, "");
  assert.match(composer.error, /audience changed/);
  assert.deepEqual(downloads, []);
});

test("a late export cannot reattach a download to a newer or held post", async () => {
  for (const stale of [false, true]) {
    const composer = { createdPostId: "prior" };
    const calls = [];
    const save = vm.runInNewContext(
      extract("preparePostComposerSaveDownload") +
        "\npreparePostComposerSaveDownload;",
      {
        ...moderation,
        state: { pages: { create: composer } },
        normalizeString: String,
        updatePostComposerSaveExport: () => {},
        createPostComposerSaveExportState: () => ({}),
        scheduleRender: () => {},
        showToast: () => {},
        triggerPostComposerBrowserDownload: (url) => calls.push(url),
        normalizePostComposerSaveAsset: (value) => value,
        postComposerSaveAssetLabel: () => "Ready",
        fetchJson: async () => {
          if (stale) composer.createdPostId = "replacement";
          return {
            status: "ready",
            url: "https://old.test/file",
            ...(!stale ? { publicationModerationStatus: "checking" } : {}),
          };
        },
      },
    );
    await save("prior");
    assert.deepEqual(calls, []);
    assert.equal(composer.createdPostId, stale ? "replacement" : "");
  }
});

test("private previews expire and closed states keep stale media out of links", () => {
  const { publicationNotice, organizationReviewMedia } = moderation;
  assert.equal(
    publicationNotice({
      status: "READY",
      publicationModerationRevision: "approved",
    }),
    "",
  );
  assert.match(
    publicationNotice({
      status: "READY",
      publicationModerationStatus: "checking",
    }),
    /Checking/,
  );
  for (const [url, expiresAt] of [
    ["https://grant.test", Date.now() - 1],
    ["http://grant.test", Date.now() + 1000],
    ["https://user:pass@grant.test", Date.now() + 1000],
  ]) {
    const preview = organizationReviewMedia({
      publicationModerationPreview: [{ kind: "image", url, expiresAt }],
    });
    assert.equal(preview[0].url, undefined);
  }
});
