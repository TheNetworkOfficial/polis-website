import { createFacebookPagePosts } from "./facebookPagePosts.js";

export function createMetaPublishingScope({
  getScope,
  getSocial,
  apiBase,
  fetchJson,
  escapeHtml,
}) {
  const isOrganization = () => {
    const scope = getScope();
    return Boolean(
      scope?.scopeId && ["coalition", "candidate"].includes(scope.scopeType),
    );
  };
  const linkedInstagram = (provider, kind, id) =>
    provider === "meta" &&
    (kind === "instagram_account" ||
      String(id || "").startsWith("instagram_account:"));
  const disconnectOnly = (connection) =>
    connection?.disconnectOnly === true ||
    (connection?.provider === "threads" && !isOrganization());
  const facebook = createFacebookPagePosts({
    getScope,
    getSocial,
    isOrganization,
    apiBase,
    fetchJson,
    escapeHtml,
    checkedUrl,
  });

  const requiresApproval = (provider) =>
    ["meta", "instagram", "threads"].includes(provider);
  const canStartNew = (provider) =>
    !requiresApproval(provider) ||
    (getSocial().availability?.providers?.[provider]?.canStartNewConnection ===
      true &&
      (provider !== "threads" || isOrganization()));

  const pendingStatus = {
    label: "Awaiting Approval",
    detail:
      "New connections will be available after Meta approves this integration.",
    tone: "pending",
  };

  function startRequest(provider, connectionId, allowCrosspostMentions) {
    const body = { allowCrosspostMentions };
    if (!requiresApproval(provider)) return { body };
    if (provider === "threads" && !isOrganization())
      return { message: "Connect Threads from an organization workspace." };
    if (!connectionId)
      return canStartNew(provider)
        ? { body }
        : { message: pendingStatus.label };
    const connection = getSocial().connections.find(
      (item) =>
        item.provider === provider && item.connectionId === connectionId,
    );
    if (!connection || disconnectOnly(connection))
      return {
        message: "Refresh connected accounts to check this connection.",
      };
    return {
      body: {
        allowCrosspostMentions: connection.allowCrosspostMentions,
        connectionId,
      },
    };
  }

  function startError(social, provider, error) {
    if (
      !requiresApproval(provider) ||
      error?.status !== 403 ||
      ![error.payload?.error, error.payload?.code].includes(
        "provider_pending_approval",
      )
    )
      return "";
    social.availability = {
      providers: {
        ...social.availability?.providers,
        [provider]: { canStartNewConnection: false },
      },
    };
    return pendingStatus.label;
  }

  function providers(items) {
    const includeThreads =
      isOrganization() ||
      getSocial().connections.some((item) => item.provider === "threads");
    return items
      .filter((item) => item.key !== "threads" || includeThreads)
      .map((item) => {
        if (item.key === "meta")
          return {
            ...item,
            label: "Facebook Pages",
            description: isOrganization()
              ? "Choose a Page you manage. Polis lists your Pages, reads Page posts published through Polis, and lets authorized publishers create, edit and delete those posts on Facebook."
              : "Polis lists your Facebook Pages, reads Page details and publishes posts to the Page you choose.",
          };
        if (item.key === "instagram")
          return {
            ...item,
            label: "Instagram",
            description:
              "Sign in directly with Instagram. Polis reads your professional profile and publishes photos and Reels with your caption and hashtags.",
          };
        if (item.key === "threads")
          return {
            ...item,
            description:
              "Polis reads your Threads profile and recent posts, and publishes approved organization posts. Only you can view your recent Threads posts here.",
          };
        return item;
      });
  }

  function connection(raw, item) {
    return {
      ...item,
      disconnectOnly: raw.disconnectOnly === true,
      canManageFacebookPosts: raw.canManageFacebookPosts === true,
      canViewOwnThreadsPosts: raw.canViewOwnThreadsPosts === true,
      targets: raw.disconnectOnly
        ? []
        : item.targets.filter(
            (target) =>
              !linkedInstagram(item.provider, target.kind, target.targetId),
          ),
    };
  }

  function retiredSelection(composer) {
    const keys = composer.selectedCrosspostTargetKeys || [];
    for (const key of keys) {
      const [id, target] = String(key).split("::");
      if (
        linkedInstagram(id?.startsWith("CONN#meta#") ? "meta" : "", "", target)
      ) {
        return {
          target: { label: "Instagram via Facebook" },
          reason:
            "Remove this saved destination, then connect your professional account directly with Instagram.",
          retiredScope: true,
        };
      }
      if (id?.startsWith("CONN#threads#") && !isOrganization()) {
        return {
          target: { label: "Threads" },
          reason:
            "Remove this saved destination. To publish to Threads, create the post in an organization workspace.",
          retiredScope: true,
        };
      }
    }
    return null;
  }

  function instagramSummary(selectedTargets, composer) {
    if (!selectedTargets.some((target) => target.provider === "instagram"))
      return "";
    const format =
      composer.mediaType === "video" ? "Reel shared to feed" : "Feed photo";
    return `<div class="shared-create-inline-status"><strong>Instagram · ${format}</strong> · Your caption and hashtags go with this post. Use Hashtag in the caption editor to add one.</div>`;
  }

  function card(provider, item, original) {
    const disclosure = provider.description
      ? `<p>${escapeHtml(provider.description)}</p>`
      : "";
    if (!item && !canStartNew(provider.key)) {
      return `<article class="shared-settings-provider"><div class="shared-settings-panel__header"><h3>${escapeHtml(provider.label)}</h3><span class="shared-settings-status">${pendingStatus.label}</span></div>${disclosure}<p>${pendingStatus.detail}</p></article>`;
    }
    if (!item && requiresApproval(provider.key)) {
      // Use the full card width for the permission explanation before sign-in.
      const controls = '<label class="shared-settings-toggle">';
      return original.includes(controls)
        ? original
            .replace(disclosure, "")
            .replace(controls, () => disclosure + controls)
        : original;
    }
    if (item && disconnectOnly(item)) {
      return `<article class="shared-settings-provider"><div class="shared-settings-provider__top"><div><h3>${escapeHtml(provider.label)}</h3><p>${escapeHtml(item.accountLabel)}</p></div></div>
        <p>Threads publishing is available in organization workspaces. You can disconnect this personal account here.</p>
        <button class="shared-feed-chip" type="button" data-action="settings-social-disconnect" data-connection-id="${escapeHtml(item.connectionId)}">Disconnect</button></article>`;
    }
    if (!item || !requiresApproval(item.provider)) return original;
    const manager = getSocial().canManage === true;
    let details = "";
    if (
      item.provider === "instagram" &&
      (!isOrganization() || manager) &&
      /^\d+$/.test(item.providerUserId || "")
    ) {
      details = `<span>Instagram account ID · ${escapeHtml(item.providerUserId)}</span>`;
    }
    const actions =
      item.provider === "meta"
        ? facebook.reader(item)
        : manager &&
            isOrganization() &&
            item.provider === "threads" &&
            item.canViewOwnThreadsPosts
          ? reader(item)
          : "";
    const heading = '<div class="shared-settings-provider__meta">';
    return original
      .replace(heading, () => disclosure + heading + details)
      .replace("</article>", () => actions + "</article>");
  }

  function reader(item) {
    return `<div data-threads-reader><button class="shared-feed-chip" type="button" data-action="settings-threads-own-posts" data-connection-id="${escapeHtml(item.connectionId)}" aria-expanded="false">View my Threads posts</button><div data-threads-results role="status" aria-live="polite"></div></div>`;
  }

  function readOnlyReaders() {
    const social = getSocial();
    if (!isOrganization() || social.canManage) return "";
    return social.connections
      .filter(
        (item) => item.provider === "threads" && item.canViewOwnThreadsPosts,
      )
      .map(
        (item) =>
          `<section class="shared-settings-provider"><h3>${escapeHtml(item.accountLabel || "Threads")}</h3>${reader(item)}</section>`,
      )
      .join("");
  }

  function checkedUrl(value, hostnamePattern) {
    if (!value) return null;
    try {
      const url = new URL(value);
      if (
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        !url.port &&
        hostnamePattern.test(url.hostname)
      )
        return url;
    } catch {
      /* Omit malformed provider URLs. */
    }
    return null;
  }

  function mediaControl(entry, post) {
    const allowed =
      /(?:^|\.)(?:fbcdn\.net|cdninstagram\.com)$|^lookaside\.fbsbx\.com$/;
    const media = checkedUrl(post.mediaUrl, allowed);
    const preview = checkedUrl(post.thumbnailUrl, allowed);
    const type = String(post.mediaType || "").toUpperCase();
    if (type === "VIDEO" && media) {
      // An explicit link uses the browser's media player without preloading a private video.
      const link = document.createElement("a");
      link.href = media.href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.referrerPolicy = "no-referrer";
      link.textContent = "View video";
      entry.append(" ", link);
    }
    const image = (type === "IMAGE" ? media : null) || preview;
    if (!image) return;
    const control = document.createElement("button");
    control.type = "button";
    control.className = "shared-feed-chip";
    control.textContent = type === "IMAGE" ? "View image" : "View preview";
    control.addEventListener(
      "click",
      () => {
        const img = document.createElement("img");
        img.alt =
          type === "IMAGE"
            ? "Image from your Threads post"
            : "Preview of your Threads post";
        img.referrerPolicy = "no-referrer";
        img.style.maxWidth = "100%";
        img.src = image.href;
        control.replaceWith(img);
      },
      { once: true },
    );
    entry.append(" ", control);
  }

  async function readOwnPosts(button) {
    const panel = button
      .closest("[data-threads-reader]")
      ?.querySelector("[data-threads-results]");
    if (!panel || !isOrganization()) return;
    const id = button.getAttribute("data-connection-id");
    const social = getSocial();
    const eligible = () =>
      social.connections.some(
        (item) =>
          item.connectionId === id &&
          item.provider === "threads" &&
          item.canViewOwnThreadsPosts,
      );
    if (!eligible()) return;
    if (button.getAttribute("aria-expanded") === "true") {
      panel.replaceChildren();
      button.setAttribute("aria-expanded", "false");
      button.textContent = "View my Threads posts";
      return;
    }
    button.setAttribute("aria-expanded", "true");
    button.textContent = "Hide my Threads posts";
    panel.textContent = "Loading your Threads posts…";
    button.disabled = true;
    try {
      const response = await fetchJson(
        `${apiBase()}/${encodeURIComponent(id)}/threads-posts`,
        { auth: true },
      );
      if (!panel.isConnected || getSocial() !== social || !eligible()) return;
      if (!Array.isArray(response.posts))
        throw new Error("threads_posts_unavailable");
      const list = document.createElement("ul");
      for (const post of response.posts.slice(0, 10)) {
        const entry = document.createElement("li");
        entry.textContent = post.text || post.mediaType || "Threads post";
        if (post.timestamp && Number.isFinite(Date.parse(post.timestamp))) {
          const time = document.createElement("time");
          time.dateTime = new Date(post.timestamp).toISOString();
          time.textContent = new Date(post.timestamp).toLocaleDateString();
          entry.append(" ", time);
        }
        mediaControl(entry, post);
        const url = checkedUrl(
          post.permalink,
          /^(?:www\.)?threads\.(?:com|net)$/,
        );
        if (url) {
          const link = document.createElement("a");
          link.href = url.href;
          link.textContent = "Open on Threads";
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          entry.append(" ", link);
        }
        list.append(entry);
      }
      if (list.childElementCount) panel.replaceChildren(list);
      else
        panel.textContent = "This Threads profile has no recent posts to show.";
    } catch {
      if (panel.isConnected && getSocial() === social)
        panel.textContent =
          "Polis could not load your Threads posts. Close this list and try again.";
    } finally {
      button.disabled = false;
    }
  }

  return {
    isOrganization,
    canStartNew,
    pendingStatus,
    startRequest,
    startError,
    linkedInstagram,
    disconnectOnly,
    providers,
    connection,
    retiredSelection,
    card,
    readOnlyReaders,
    readOwnPosts,
    togglePagePosts: facebook.toggle,
    instagramSummary,
  };
}
