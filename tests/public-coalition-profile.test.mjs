import assert from "node:assert/strict";
import test from "node:test";
import { moduleUrl } from "./texting/module-fixture.mjs";

const {
  createPublicCoalitionProfile,
  postAuthorCoalitionId,
  publicCoalitionProfilePath,
} = await import(await moduleUrl("publicCoalitionProfile"));

test("a coalition feed author links to its public profile, with a typed legacy fallback", () => {
  assert.equal(
    postAuthorCoalitionId({
      authorScopeType: "coalition",
      authorScopeId: "river county",
      userId: "another-id",
    }),
    "river county",
  );
  assert.equal(
    postAuthorCoalitionId({
      authorType: "coalition",
      userId: "coalition:river",
    }),
    "river",
  );
  assert.equal(postAuthorCoalitionId({ userId: "coalition:river" }), "");
  assert.equal(
    publicCoalitionProfilePath("river county"),
    "/coalitions/river%20county/profile",
  );
});

function harness(request, actor = "") {
  const context = { actor, coalitionId: "river" };
  const followChanges = [];
  const page = createPublicCoalitionProfile({
    request,
    currentCoalitionId: () => context.coalitionId,
    viewerId: () => context.actor,
    changed() {},
    normalizePost: (post) => post,
    onFollowingChanged: (...change) => followChanges.push(change),
  });
  return { context, followChanges, page };
}

test("signed-out public profile loads allowlisted links and deduplicates paginated posts", async () => {
  const paths = [];
  const { page } = harness(async (path, options) => {
    paths.push(path);
    assert.equal(options, undefined);
    if (path === "/api/public/coalitions/river") {
      return {
        coalition: {
          name: "River County",
          links: [
            { type: "website", label: "Website", url: "https://example.test/" },
            { label: "Invalid", url: "javascript:alert(1)" },
          ],
        },
      };
    }
    if (path.includes("cursor=next")) {
      return { items: [{ postId: "first" }, { postId: "second" }] };
    }
    return { items: [{ postId: "first" }], nextCursor: "next" };
  });
  await page.load();
  assert.deepEqual(page.getCurrent().coalition.links, [
    { type: "website", label: "Website", url: "https://example.test/" },
  ]);
  await page.load({ more: true });
  assert.deepEqual(
    page.getCurrent().posts.map((post) => post.postId),
    ["first", "second"],
  );
  assert.deepEqual(paths, [
    "/api/public/coalitions/river",
    "/api/public/coalitions/river/posts?limit=12",
    "/api/public/coalitions/river/posts?limit=12&cursor=next",
  ]);
});

test("invalidating a saved organization drops its cached public identity", async () => {
  const { page } = harness(async (path) =>
    path.includes("/posts?")
      ? { items: [] }
      : { coalition: { displayName: "Original" } },
  );
  await page.load();
  page.invalidate("other");
  assert.equal(page.getCurrent().coalition.name, "Original");
  page.invalidate("river");
  assert.equal(page.getCurrent(), null);
});

test("follow state uses the authenticated endpoint and explicit POST and DELETE", async () => {
  const requests = [];
  const { page, followChanges } = harness(async (path, options) => {
    requests.push({ path, options });
    if (path.endsWith("/follow")) {
      return { following: options.method !== "DELETE" };
    }
    return path.includes("/posts?")
      ? { items: [] }
      : { coalition: { name: "River County" }, viewer: { isFollowing: false } };
  }, "actor");
  await page.load();
  assert.equal(page.getCurrent().isFollowing, true);
  await page.setFollowing("river", false);
  assert.equal(page.getCurrent().isFollowing, false);
  await page.setFollowing("river", true);
  assert.equal(page.getCurrent().isFollowing, true);
  assert.deepEqual(
    requests
      .filter(({ path }) => path.endsWith("/follow"))
      .map(({ options }) => options),
    [
      { auth: true },
      { auth: true, method: "DELETE" },
      { auth: true, method: "POST" },
    ],
  );
  assert.deepEqual(followChanges, [
    ["river", false],
    ["river", true],
  ]);
});

test("a follow request completed after account change cannot update the active feed", async () => {
  let resolveFollow;
  const { context, page, followChanges } = harness(
    () =>
      new Promise((resolve) => {
        resolveFollow = resolve;
      }),
    "first",
  );
  const pending = page.setFollowing("river", true);
  assert.equal(page.isFollowPending("river"), true);
  context.actor = "second";
  resolveFollow({ following: true });
  await pending;
  assert.equal(page.isFollowPending("river"), false);
  assert.deepEqual(followChanges, []);
});
