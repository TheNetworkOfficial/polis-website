const text = (value) => String(value ?? "").trim();

export function publicCoalitionProfilePath(coalitionId) {
  return `/coalitions/${encodeURIComponent(coalitionId)}/profile`;
}

export function postAuthorCoalitionId(post = {}) {
  const scope = text(post.authorScopeType).toLowerCase();
  if (scope === "coalition" && text(post.authorScopeId)) {
    return text(post.authorScopeId);
  }
  if (text(post.authorType).toLowerCase() !== "coalition") return "";
  const principal = text(post.userId || post.authorUserId || post.authorId);
  return principal.startsWith("coalition:") ? principal.slice(10) : "";
}

function safeExternalUrl(value) {
  try {
    const url = new URL(text(value));
    return ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password
      ? url.href
      : "";
  } catch {
    return "";
  }
}

export function createPublicCoalitionProfile({
  request,
  currentCoalitionId,
  viewerId,
  changed,
  normalizePost,
  onFollowingChanged,
}) {
  let resource = null;
  const pendingFollows = new Set();
  const isCurrent = (profile) =>
    profile === resource &&
    profile.coalitionId === currentCoalitionId() &&
    profile.viewerId === viewerId();
  const getCurrent = () => (resource && isCurrent(resource) ? resource : null);
  const followEndpoint = (coalitionId) =>
    `/api/organizations/coalition/${encodeURIComponent(coalitionId)}/follow`;

  async function load({ more = false } = {}) {
    const coalitionId = currentCoalitionId();
    if (!coalitionId) return;
    const actor = viewerId();
    const previous = getCurrent();
    if (more && (!previous?.nextCursor || previous.loading)) return;
    const profile = more
      ? previous
      : {
          coalitionId,
          viewerId: actor,
          coalition: null,
          posts: [],
          nextCursor: "",
          isFollowing: actor ? null : false,
        };
    resource = profile;
    profile.loading = true;
    profile.error = "";
    changed();
    const base = `/api/public/coalitions/${encodeURIComponent(coalitionId)}`;
    const params = new URLSearchParams({ limit: "12" });
    if (more) params.set("cursor", profile.nextCursor);
    try {
      const [profileResult, postsResult, followingResult] =
        await Promise.allSettled([
          more ? null : request(base),
          request(`${base}/posts?${params}`),
          !more && actor
            ? request(followEndpoint(coalitionId), { auth: true })
            : null,
        ]);
      if (!isCurrent(profile)) return;
      if (profileResult.status === "rejected") throw profileResult.reason;
      if (!more) {
        if (!profileResult.value?.coalition) throw new Error();
        const coalition = profileResult.value.coalition;
        profile.coalition = {
          name: text(coalition.displayName || coalition.name) || "Coalition",
          description: text(coalition.description),
          avatarUrl: safeExternalUrl(coalition.avatarUrl),
          links: (Array.isArray(coalition.links) ? coalition.links : [])
            .map((link) => ({
              type: text(link?.type).toLowerCase(),
              label: text(link?.label || link?.type),
              url: safeExternalUrl(link?.url),
            }))
            .filter((link) => link.label && link.url),
        };
        if (followingResult.status === "fulfilled" && followingResult.value) {
          profile.isFollowing = followingResult.value.following === true;
        }
      }
      if (postsResult.status === "rejected") throw postsResult.reason;
      const posts = (postsResult.value.items || [])
        .map(normalizePost)
        .filter((item) => item.postId);
      profile.posts = [
        ...new Map(
          [...profile.posts, ...posts].map((item) => [item.postId, item]),
        ).values(),
      ];
      profile.nextCursor = text(postsResult.value.nextCursor);
    } catch {
      if (isCurrent(profile)) {
        profile.error = profile.coalition
          ? "Posts could not be loaded."
          : "Coalition profile unavailable.";
      }
    } finally {
      if (isCurrent(profile)) {
        profile.loading = false;
        changed();
      }
    }
  }

  async function setFollowing(coalitionId, following) {
    const actor = viewerId();
    if (!actor || !coalitionId) return;
    const key = JSON.stringify([actor, coalitionId]);
    if (pendingFollows.has(key)) return;
    pendingFollows.add(key);
    changed();
    try {
      const payload = await request(followEndpoint(coalitionId), {
        auth: true,
        method: following ? "POST" : "DELETE",
      });
      if (viewerId() !== actor) return;
      const profile = getCurrent();
      const isFollowing = payload.following === true;
      if (profile?.coalitionId === coalitionId) {
        profile.isFollowing = isFollowing;
      }
      onFollowingChanged(coalitionId, isFollowing);
    } finally {
      pendingFollows.delete(key);
      if (viewerId() === actor) changed();
    }
  }

  function isFollowPending(coalitionId) {
    return pendingFollows.has(JSON.stringify([viewerId(), coalitionId]));
  }

  function invalidate(coalitionId) {
    if (resource?.coalitionId === coalitionId) {
      resource = null;
      changed();
    }
  }

  return { getCurrent, load, setFollowing, isFollowPending, invalidate };
}
