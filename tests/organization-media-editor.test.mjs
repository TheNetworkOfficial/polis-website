import test from "node:test";
import assert from "node:assert/strict";
import { moduleUrl } from "./texting/module-fixture.mjs";
const {
  organizationMediaEditorSeed,
  organizationMediaEditorRecipe,
  downloadOrganizationMediaSource,
} = await import(await moduleUrl("organizationMediaEditor"));

test("saved trim, text, timed captions and cover reopen in shared editor state", () => {
  const seed = organizationMediaEditorSeed({
    trim: { startMs: 250, endMs: 1800 },
    editTimeline: JSON.stringify({
      ops: [
        {
          type: "overlay_text",
          text: "Community",
          x: 0.2,
          y: 0.4,
          color: "#aabbcc",
          backgroundColorHex: "#001122",
        },
      ],
      captionTracks: [
        {
          segments: [{ text: "Hello", startMs: 300, endMs: 900 }],
          styleId: "clean",
          textCase: "original",
          x: 0.3,
          y: 0.8,
        },
      ],
    }),
    cover: {
      source: "frame",
      frameMs: 700,
      title: { text: "Neighbors", presetId: "outline", x: 0.4, y: 0.6 },
    },
  });
  assert.equal(seed.edit.trimEnabled, true);
  assert.equal(seed.edit.trimStartMs, 250);
  assert.equal(seed.edit.overlayText, "Community");
  assert.equal(seed.edit.overlayBackgroundEnabled, true);
  assert.equal(seed.edit.captionText, "Hello");
  assert.equal(seed.edit.captionSegments[0].startMs, 300);
  assert.equal(seed.edit.captionTextCase, "original");
  assert.equal(seed.cover.titleText, "Neighbors");
  assert.equal(seed.cover.frameMs, 700);
});

test("changing a caption preserves crop and other recipe groups and strips local cover URLs", () => {
  const previous = {
    crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
    posterFrameMs: 500,
    overlayTextOps: [{ text: "Existing overlay" }],
    cover: { source: "frame", frameMs: 500 },
  };
  const recipe = organizationMediaEditorRecipe(previous, {
    changes: { captions: true },
    editTimeline: JSON.stringify({
      captionTracks: [
        {
          type: "caption_track",
          segments: [{ text: "Updated captions", startMs: 0, endMs: 1000 }],
        },
      ],
    }),
  });
  assert.deepEqual(recipe.crop, previous.crop);
  assert.deepEqual(recipe.overlayTextOps, previous.overlayTextOps);
  assert.deepEqual(recipe.cover, previous.cover);
  assert.equal(recipe.posterFrameMs, 500);
  assert.equal(recipe.captionTracks[0].segments[0].text, "Updated captions");
  const custom = organizationMediaEditorRecipe(
    {},
    {
      changes: { cover: true },
      cover: {
        source: "uploaded_image",
        renderedUploadId: "owned-cover",
        renderedUrl: "blob:local-only",
        textLayers: [{ text: "Cover title" }],
      },
    },
  );
  assert.equal(custom.cover.sourceUploadId, "owned-cover");
  assert.equal(JSON.stringify(custom).includes("blob:"), false);
  assert.equal("renderedUrl" in custom.cover, false);
});

test("source downloads omit browser credentials and reject unsafe, empty or non-media sources", async () => {
  let options;
  const file = await downloadOrganizationMediaSource(
    {
      url: "https://media.example.test/signed",
      contentType: "video/webm",
      fileName: "approved.webm",
    },
    {
      fetchMedia: async (_url, init) => {
        options = init;
        return new Response(
          new Blob(["synthetic media"], { type: "video/webm" }),
        );
      },
    },
  );
  assert.equal(file.name, "approved.webm");
  assert.equal(file.type, "video/webm");
  assert.equal(options.credentials, "omit");
  assert.equal(options.redirect, "error");
  assert.equal(options.referrerPolicy, "no-referrer");
  for (const url of [
    "file:///private",
    "https://user:password@example.test/source",
  ])
    await assert.rejects(downloadOrganizationMediaSource({ url }));
  await assert.rejects(
    downloadOrganizationMediaSource(
      { url: "https://example.test/source" },
      { fetchMedia: async () => new Response(new Blob()) },
    ),
    /empty/,
  );
  await assert.rejects(
    downloadOrganizationMediaSource(
      { url: "https://example.test/source", contentType: "text/html" },
      { fetchMedia: async () => new Response("html") },
    ),
    /image or video/,
  );
});
