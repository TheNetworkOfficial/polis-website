/** Only an eligible workspace manager can read or change a Page's Polis posts. */
export function createFacebookPagePosts({
  getScope,
  getSocial,
  isOrganization,
  apiBase,
  fetchJson,
  escapeHtml,
  checkedUrl,
}) {
  function allowed(item) {
    const social = getSocial();
    return Boolean(
      isOrganization() &&
        social.canManage === true &&
        !social.loading &&
        !social.error &&
        !social.actionPendingKey &&
        item?.provider === "meta" &&
        item.connectionId &&
        !item.disconnectOnly &&
        item.canManageFacebookPosts === true,
    );
  }

  function reader(item) {
    if (!allowed(item)) return "";
    return `<div class="shared-settings-form" data-facebook-reader>
      <button class="shared-feed-chip" type="button" data-action="settings-facebook-page-posts" data-connection-id="${escapeHtml(item.connectionId)}" aria-expanded="false">View Page posts</button>
      <div class="shared-settings-form" data-facebook-results></div>
    </div>`;
  }

  function element(tag, content, className) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content) node.textContent = content;
    return node;
  }

  function button(text, action, primary = false) {
    const node = element(
      "button",
      text,
      "shared-feed-chip" + (primary ? " shared-feed-chip--primary" : ""),
    );
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  }

  /** Use only the provider readback, never a local draft or a crosspost job caption. */
  function renderPost(post) {
    const entry = element("section", "", "shared-settings-panel");
    entry.append(element("h3", post.pageName || "Facebook Page"));
    if (Number.isFinite(Date.parse(post.createdAt))) {
      const date = new Date(post.createdAt);
      const time = element("time", date.toLocaleString());
      time.dateTime = date.toISOString();
      entry.append(time);
    }
    const photo = checkedUrl(
      post.pictureUrl,
      /(?:^|\.)fbcdn\.net$|^lookaside\.fbsbx\.com$/,
    );
    if (photo) {
      const image = document.createElement("img");
      image.alt = "Photo from Facebook";
      image.width = 144;
      image.loading = "lazy";
      image.referrerPolicy = "no-referrer";
      image.src = photo.href;
      entry.append(image);
    }
    const message = element("p");
    for (const line of post.message.split(/\r?\n/)) {
      if (message.hasChildNodes()) message.append(document.createElement("br"));
      message.append(line);
    }
    entry.append(message);
    const permalink = checkedUrl(
      post.permalinkUrl,
      /^(?:www\.|m\.)?facebook\.com$/,
    );
    if (
      permalink &&
      !/^\/(?:l\.php|login|dialog|sharer)(?:\/|$)/i.test(permalink.pathname)
    ) {
      const link = element("a", "Open on Facebook");
      link.href = permalink.href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      entry.append(link);
    }
    return entry;
  }

  function validPost(post) {
    return (
      typeof post?.message === "string" &&
      typeof post.id === "string" &&
      /^[A-Za-z0-9_-]+$/.test(post.id) &&
      typeof post.version === "string" &&
      !!post.version
    );
  }

  /** Re-check the actor, connection and rendered panel even after a session renewal. */
  async function toggle(trigger) {
    const panel = trigger
      .closest("[data-facebook-reader]")
      ?.querySelector("[data-facebook-results]");
    if (!panel || trigger.disabled) return;
    panel.replaceChildren();
    if (trigger.getAttribute("aria-expanded") === "true") {
      trigger.setAttribute("aria-expanded", "false");
      trigger.textContent = "View Page posts";
      return;
    }
    const id = trigger.getAttribute("data-connection-id");
    const social = getSocial();
    const item = social.connections.find((c) => c.connectionId === id);
    if (!allowed(item)) return;
    const scope = getScope();
    const base = apiBase();
    const url = `${base}/${encodeURIComponent(id)}/facebook-posts`;
    const current = () => {
      const active = getScope();
      return (
        panel.isConnected &&
        trigger.isConnected &&
        trigger.getAttribute("aria-expanded") === "true" &&
        active?.userId === scope.userId &&
        active?.scopeType === scope.scopeType &&
        active?.scopeId === scope.scopeId &&
        apiBase() === base &&
        getSocial() === social &&
        social.connections.includes(item) &&
        allowed(item)
      );
    };
    function beforeDispatch() {
      if (!current()) throw new Error("facebook_context_changed");
    }

    trigger.setAttribute("aria-expanded", "true");
    trigger.textContent = "Hide Page posts";
    const status = element("p", "Loading Page posts from Facebook…");
    status.setAttribute("role", "status");
    const list = element("div", "", "shared-settings-form");
    panel.append(status, list);
    let pendingDelete = null;

    function offerReload() {
      list.prepend(button("Reload posts", load));
    }

    function failure(error, writing) {
      list.replaceChildren();
      if (!current()) return panel.replaceChildren();
      if ([401, 403, 404].includes(error?.status)) {
        status.textContent =
          "This post or Page is unavailable. Refresh connected accounts to check access.";
      } else if (error?.status === 409) {
        const reasons = new Map([
          [
            "facebook_edit_requires_review",
            "Editing is unavailable because this post requires review.",
          ],
          [
            "facebook_post_changed",
            "The post changed or is being updated. Select Reload posts to check the latest version.",
          ],
          [
            "facebook_post_unsupported",
            "Facebook does not support this change for the selected Page post.",
          ],
          [
            "facebook_change_unconfirmed",
            "Facebook has not confirmed the change yet. Wait 30 seconds, then select Reload posts. Do not repeat the change.",
          ],
        ]);
        status.textContent =
          reasons.get(error.payload?.error) ||
          "Facebook could not confirm this change. Select Reload posts to check the latest version.";
      } else {
        status.textContent = writing
          ? "Change unconfirmed. Wait 30 seconds, then select Reload posts. Do not repeat the change."
          : "Could not load posts from Facebook. Select Reload posts to try again.";
      }
      if (![401, 403, 404].includes(error?.status)) offerReload();
      status.focus();
    }

    async function change(entry, post, message) {
      if (trigger.disabled || !entry.isConnected || !current()) return;
      const editing = message !== undefined;
      if (editing ? post.canEdit !== true : post.canDelete !== true) return;
      trigger.disabled = true;
      const enabled = list.querySelectorAll("button:enabled,textarea:enabled");
      enabled.forEach((node) => {
        node.disabled = true;
      });
      status.textContent = editing
        ? "Saving to Facebook…"
        : "Deleting from Facebook…";
      try {
        const result = await fetchJson(
          `${url}/${encodeURIComponent(post.id)}`,
          {
            auth: true,
            method: editing ? "PATCH" : "DELETE",
            body: editing
              ? { version: post.version, message }
              : { version: post.version },
            beforeDispatch,
          },
        );
        if (!current()) return panel.replaceChildren();
        if (result?.ok !== true) throw new Error("unconfirmed");
        if (editing) {
          const next = result.post;
          if (
            !validPost(next) ||
            next.id !== post.id ||
            next.version === post.version ||
            next.message !== message
          )
            throw new Error("edit_unconfirmed");
          entry.replaceWith(row(next));
          status.textContent = "Facebook confirmed the updated post.";
        } else {
          if (result.deleted !== true || result.id !== post.id)
            throw new Error("deletion_unconfirmed");
          entry.remove();
          status.textContent =
            "Facebook confirmed deletion of the Page post. The Polis post is unchanged.";
        }
        status.focus();
      } catch (error) {
        if (
          !editing &&
          (error?.payload?.error === "facebook_change_unconfirmed" ||
            !error?.status ||
            error.status >= 500)
        )
          pendingDelete = post.id;
        failure(error, true);
      } finally {
        trigger.disabled = false;
        enabled.forEach((node) => {
          node.disabled = false;
        });
      }
    }

    function row(post) {
      const entry = renderPost(post);
      const controls = element("div", "", "shared-settings-provider__actions");
      const edit = button("Edit post", () => {
        const label = element("label", "Facebook message");
        const field = document.createElement("textarea");
        field.maxLength = 5000;
        field.value = post.message;
        label.append(field);
        const save = button(
          "Save to Facebook",
          () => {
            const message = field.value.trim();
            if (
              message &&
              message !== post.message.trim() &&
              message.length <= field.maxLength
            )
              return change(entry, post, message);
          },
          true,
        );
        const validate = () => {
          const message = field.value.trim();
          save.disabled =
            !message ||
            message === post.message.trim() ||
            message.length > field.maxLength;
        };
        field.addEventListener("input", validate);
        validate();
        controls.replaceChildren(label, save, cancel(edit));
        field.focus();
      });
      const remove = button("Delete post", () => {
        const back = cancel(remove);
        controls.replaceChildren(
          element(
            "p",
            "Permanently delete this post from Facebook? This cannot be undone. The Polis post will stay up.",
          ),
          back,
          button("Confirm delete", () => change(entry, post)),
        );
        back.focus();
      });
      function cancel(previous) {
        return button("Cancel", () => {
          controls.replaceChildren();
          actions();
          previous.focus();
        });
      }
      function actions() {
        if (post.canEdit === true) controls.append(edit);
        if (post.canDelete === true) controls.append(remove);
      }
      actions();
      if (controls.childElementCount) entry.append(controls);
      return entry;
    }

    /** A fresh GET can confirm loss of publication, never a deletion receipt. */
    async function load() {
      if (!current() || trigger.disabled) return;
      trigger.disabled = true;
      list.replaceChildren();
      status.textContent = "Loading Page posts from Facebook…";
      try {
        const result = await fetchJson(url, { auth: true, beforeDispatch });
        if (!current()) return panel.replaceChildren();
        const absent = result?.unpublishedIds ?? [];
        if (
          result?.ok !== true ||
          !Array.isArray(result.posts) ||
          !result.posts.every(validPost) ||
          !Array.isArray(absent) ||
          !absent.every(
            (id) => typeof id === "string" && /^[A-Za-z0-9_-]+$/.test(id),
          ) ||
          result.posts.some((post) => absent.includes(post.id))
        )
          throw new Error("facebook_posts_unavailable");
        for (const post of result.posts) list.append(row(post));
        if (pendingDelete && !absent.includes(pendingDelete)) {
          status.textContent =
            "Facebook has not confirmed the change yet. Wait 30 seconds, then select Reload posts. Do not repeat the change.";
          offerReload();
        } else if (absent.length) {
          status.textContent =
            pendingDelete || absent.length === 1
              ? "Facebook no longer lists this Page post as published."
              : "Facebook no longer lists these Page posts as published.";
          pendingDelete = null;
        } else {
          status.textContent = result.posts.length
            ? "Recent posts published through Polis, loaded from Facebook."
            : "No recent Page posts published through Polis.";
        }
      } catch (error) {
        failure(error, false);
      } finally {
        trigger.disabled = false;
      }
    }

    status.tabIndex = -1;
    return load();
  }

  return { reader, toggle };
}
