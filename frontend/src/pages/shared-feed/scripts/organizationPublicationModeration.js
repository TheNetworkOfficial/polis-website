const text = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase();

export function publicationHeaders(enabled) {
  return enabled === true
    ? { headers: { "X-Polis-Publication-Moderation": "1" } }
    : {};
}

/** One key for the primary, cover, metadata and final request. */
export function publicationIntent(composer, enabled) {
  if (enabled !== true) return null;
  const id = composer.organization?.requestId || crypto.randomUUID();
  return {
    publicationModerationDraftId: id,
    visibility: composer.visibility,
  };
}

export function publicationFields(intent, cover) {
  if (!intent) return {};
  return {
    ...intent,
    ...(cover?.renderedUploadId
      ? { publicationModerationCoverAssetId: cover.renderedUploadId }
      : {}),
  };
}

/** A server hold wins even on an old page or after rolling admission back. */
export function publicationNotice(receipt, httpStatus) {
  const rows = [receipt, receipt?.post, receipt?.item].filter(Boolean);
  let held = false;
  for (const row of rows) {
    const status = text(row.publicationModerationStatus);
    if (status === "rejected") return "Post not approved.";
    if (["failed", "media_failed"].includes(status))
      return "Post could not be published.";
    if (status === "under_review") return "Post under review.";
    // Approved owner profile rows carry the revision and READY, without
    // repeating the status. A pending replacement is still private.
    if (
      row.pendingPublicationModerationRevision ||
      (status && status !== "approved") ||
      (row.publicationModerationRevision &&
        status !== "approved" &&
        text(row.status) !== "ready")
    )
      held = true;
  }
  if (held) return "Checking your post.";
  if (httpStatus === 202) return "Post received. Processing is underway.";
  return "";
}

/** Never reconstruct a provider URL when the reviewer grant is unavailable. */
export function organizationReviewMedia(result) {
  if (!Object.hasOwn(result, "publicationModerationPreview")) {
    if (!publicationNotice(result.draft)) return null;
    return [{ error: "Private preview unavailable." }];
  }
  const previews = result.publicationModerationPreview;
  if (!Array.isArray(previews) || !previews.length)
    return [{ error: "Private preview unavailable." }];
  return previews.map((item) => {
    try {
      const parsed = new URL(item?.url);
      if (
        parsed.protocol === "https:" &&
        !parsed.username &&
        !parsed.password &&
        ["video", "image"].includes(item.kind) &&
        Number.isFinite(item.expiresAt) &&
        item.expiresAt > Date.now()
      )
        return { url: parsed.href, type: item.kind, expiresAt: item.expiresAt };
    } catch {
      // Do not include the signed URL in errors.
    }
    return { error: "Private preview unavailable." };
  });
}
