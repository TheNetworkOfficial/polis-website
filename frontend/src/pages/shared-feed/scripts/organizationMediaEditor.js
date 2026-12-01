const text = (value) => String(value ?? "").trim();

function timeline(value) {
  if (value && typeof value === "object") return value;
  try {
    return JSON.parse(text(value)) || {};
  } catch {
    return {};
  }
}

/** Adapt a saved render recipe to the exact state used by the shared editor. */
export function organizationMediaEditorSeed(recipe = {}) {
  const editTimeline = timeline(recipe.editTimeline);
  const ops = Array.isArray(editTimeline.ops) ? editTimeline.ops : [];
  const trim = recipe.trim || ops.find((op) => op.type === "trim");
  const overlay =
    recipe.overlayTextOps?.[0] ||
    editTimeline.overlayTextOps?.[0] ||
    ops.find((op) => op.type === "overlay_text");
  const captions =
    recipe.captionTracks?.[0] ||
    editTimeline.captionTracks?.[0] ||
    ops.find((op) => op.type === "caption_track");
  const cover = recipe.cover || {};
  const title = cover.title || {};
  const layer = cover.textLayers?.[0] || {};
  return {
    edit: {
      trimEnabled: Boolean(trim),
      trimStartMs: trim?.startMs,
      trimEndMs: trim?.endMs,
      textOverlayEnabled: Boolean(overlay),
      overlayText: overlay?.text,
      overlayX: overlay?.x,
      overlayY: overlay?.y,
      overlayScale: overlay?.scale,
      overlayRotationDeg: overlay?.rotationDeg,
      overlayStartMs: overlay?.startMs,
      overlayEndMs: overlay?.endMs,
      overlayColor: overlay?.color,
      overlayBackgroundEnabled: Boolean(overlay?.backgroundColorHex),
      overlayBackgroundColor: overlay?.backgroundColorHex,
      captionsEnabled: Boolean(captions),
      captionText: (captions?.segments || [])
        .map((segment) => segment.text)
        .join("\n"),
      captionSegments: captions?.segments,
      captionStyleId: captions?.styleId,
      captionTextCase: captions?.textCase,
      captionX: captions?.x,
      captionY: captions?.y,
      captionScale: captions?.scale,
      captionWidthFactor: captions?.widthFactor,
      captionColor: captions?.color,
      captionBackgroundColor: captions?.backgroundColorHex,
    },
    cover: {
      source: cover.source,
      frameMs:
        cover.frameMs ??
        recipe.posterFrameMs ??
        recipe.coverFrameMs ??
        editTimeline.posterFrameMs,
      renderedUploadId: cover.sourceUploadId || cover.renderedUploadId,
      renderedUrl: cover.renderedUrl,
      titleText: title.text ?? layer.text,
      presetId: title.presetId ?? layer.backdropStyle,
      textColorHex: title.textColorHex ?? layer.colorHex,
      backgroundColorHex: title.backgroundColorHex,
      x: title.x ?? layer.x,
      y: title.y ?? layer.y,
      scale: title.scale ?? (layer.fontSize ? layer.fontSize / 34 : undefined),
      textAlign: title.textAlign ?? layer.textAlign,
    },
  };
}

/** Signed source bytes are read without sending Polis credentials to storage. */
export async function downloadOrganizationMediaSource(
  source,
  { signal, fetchMedia = fetch } = {},
) {
  const url = new URL(text(source.url));
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error("The media source address is unavailable.");
  const response = await fetchMedia(url.href, {
    signal,
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
  });
  if (!response.ok)
    throw new Error(
      "The media source could not be loaded. Reopen the editor to refresh access.",
    );
  const blob = await response.blob();
  if (!blob.size) throw new Error("The media source is empty.");
  const contentType = text(source.contentType || blob.type).split(";")[0];
  if (!/^(image|video)\//u.test(contentType))
    throw new Error("Choose an image or video source.");
  const type = contentType.startsWith("video/") ? "video" : "image";
  return new File(
    [blob],
    text(source.filename || source.fileName) ||
      `saved-${type}.${type === "video" ? "mp4" : "jpg"}`,
    { type: contentType },
  );
}

/** Keep each original binding and any additional layers when the shared primary editor changes. */
export function organizationMediaEditorRecipe(previous = {}, update = {}) {
  const nextTimeline = timeline(update.editTimeline);
  const recipe = { ...previous };
  const changes = update.changes || {
    trim: true,
    overlay: true,
    captions: true,
    cover: true,
  };
  if (changes.trim) {
    if (update.trim) recipe.trim = update.trim;
    else delete recipe.trim;
  }
  const overlays = [
    ...(nextTimeline.overlayTextOps || []),
    ...(previous.overlayTextOps || []).slice(1),
  ];
  const captions = [
    ...(nextTimeline.captionTracks || []),
    ...(previous.captionTracks || []).slice(1),
  ];
  if (changes.overlay) {
    if (overlays.length) recipe.overlayTextOps = overlays;
    else delete recipe.overlayTextOps;
  }
  if (changes.captions) {
    if (captions.length) recipe.captionTracks = captions;
    else delete recipe.captionTracks;
  }
  const cover = update.cover;
  if (cover && changes.cover) {
    const layers = [
      ...(cover.textLayers || []),
      ...(previous.cover?.textLayers || []).slice(1),
    ];
    recipe.cover = {
      source: cover.source,
      ...(cover.source === "uploaded_image"
        ? { sourceUploadId: cover.renderedUploadId || cover.sourceUploadId }
        : { frameMs: cover.frameMs || 0 }),
      ...(layers.length ? { textLayers: layers } : {}),
    };
    recipe.posterFrameMs = update.coverFrameMs || 0;
  }
  return recipe;
}
