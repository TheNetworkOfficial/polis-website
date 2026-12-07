import assert from "node:assert/strict";
import test from "node:test";
import { createMetaPublishingScope } from "../frontend/src/pages/shared-feed/scripts/metaPublishingScope.js";

function fixture(scope = null, connections = [], canManage = false) {
  return createMetaPublishingScope({
    getScope: () => scope,
    getSocial: () => ({ connections, canManage }),
    escapeHtml: (v) => String(v),
  });
}

const account = {
  provider: "threads",
  connectionId: "CONN#threads#1",
  accountLabel: "Example",
};
const org = { scopeType: "coalition", scopeId: "example" };
const providers = [{ key: "meta" }, { key: "instagram" }, { key: "threads" }];

test("new reviewed providers require an explicit boolean in the current workspace", () => {
  let scope = null;
  let social = { connections: [] };
  const policy = createMetaPublishingScope({
    getScope: () => scope,
    getSocial: () => social,
    escapeHtml: String,
  });
  const pending = () =>
    policy.card(
      { key: "meta", label: "Facebook Pages", description: "Facebook Pages" },
      null,
      "Connect",
    );
  for (const value of [
    undefined,
    {},
    { meta: {} },
    { meta: { canStartNewConnection: "true" } },
    { meta: { canStartNewConnection: false } },
  ]) {
    social.availability = { providers: value };
    assert.match(pending(), /Awaiting Approval/);
    assert.doesNotMatch(pending(), /data-action=/);
    assert.equal(
      policy.startRequest("meta", null, true).message,
      "Awaiting Approval",
    );
    assert.equal(policy.canStartNew("bluesky"), true);
  }
  social.availability.providers = {
    meta: { canStartNewConnection: true },
    threads: { canStartNewConnection: true },
  };
  assert.equal(pending(), "Connect");
  assert.deepEqual(policy.startRequest("meta", null, true), {
    body: { allowCrosspostMentions: true },
  });
  assert.equal(policy.canStartNew("threads"), false);
  scope = org;
  social = {
    connections: [],
    availability: { providers: { instagram: { canStartNewConnection: true } } },
  };
  assert.equal(policy.canStartNew("meta"), false);
  assert.equal(policy.canStartNew("instagram"), true);
  assert.equal(policy.canStartNew("threads"), false);
});

test("existing account actions retain their identity, consent, and disconnect-only rules", () => {
  const first = { ...account, allowCrosspostMentions: true };
  const second = {
    ...account,
    connectionId: "CONN#threads#2",
    allowCrosspostMentions: false,
  };
  const policy = fixture(org, [first, second]);
  assert.equal(policy.card({ key: "threads" }, second, "Existing"), "Existing");
  assert.deepEqual(policy.startRequest("threads", second.connectionId, true), {
    body: { connectionId: second.connectionId, allowCrosspostMentions: false },
  });
  assert.ok(
    policy.startRequest("instagram", second.connectionId, false).message,
  );
  assert.ok(policy.startRequest("threads", "missing", true).message);
  assert.ok(
    fixture(null, [first]).startRequest("threads", first.connectionId, true)
      .message,
  );
  assert.ok(
    fixture(org, [{ ...first, disconnectOnly: true }]).startRequest(
      "threads",
      first.connectionId,
      true,
    ).message,
  );
  assert.deepEqual(policy.startRequest("x", "unrelated", true), {
    body: { allowCrosspostMentions: true },
  });
});

test("a newly imposed server hold updates just its provider when the start returns 403", () => {
  const social = {
    connections: [],
    availability: {
      providers: {
        meta: { canStartNewConnection: true },
        instagram: { canStartNewConnection: true },
      },
    },
  };
  const policy = createMetaPublishingScope({
    getScope: () => org,
    getSocial: () => social,
  });
  assert.equal(
    policy.startError(social, "meta", {
      status: 403,
      payload: { error: "forbidden" },
    }),
    "",
  );
  assert.equal(policy.canStartNew("meta"), true);
  assert.equal(
    policy.startError(social, "meta", {
      status: 403,
      payload: { error: "provider_pending_approval" },
    }),
    "Awaiting Approval",
  );
  assert.equal(policy.canStartNew("meta"), false);
  assert.equal(policy.canStartNew("instagram"), true);
});

test("personal Threads has no new connection and a legacy grant offers only disconnect", () => {
  assert.deepEqual(
    fixture()
      .providers(providers)
      .map((x) => x.key),
    ["meta", "instagram"],
  );
  const held = fixture(null, [account]);
  assert.equal(held.providers(providers).length, 3);
  assert.equal(held.disconnectOnly(account), true);
  const markup = held.card(
    { label: "Threads" },
    account,
    "<article>Connect</article>",
  );
  assert.match(markup, /settings-social-disconnect/);
  assert.doesNotMatch(
    markup,
    /settings-social-connect|settings-threads-own-posts/,
  );
});

test("legacy Facebook-routed Instagram is filtered without changing the raw grant, Facebook Page or direct Instagram", () => {
  const policy = fixture(org),
    targets = [
      { kind: "instagram_account", targetId: "instagram_account:1" },
      { kind: "facebook_page", targetId: "facebook_page:2" },
    ];
  const record = { provider: "meta", targets };
  assert.deepEqual(policy.connection({}, record).targets, [targets[1]]);
  assert.deepEqual(record.targets, targets);
  assert.deepEqual(
    policy.connection({}, { provider: "instagram", targets: [targets[0]] })
      .targets,
    [targets[0]],
  );
  assert.deepEqual(
    policy.connection(
      { disconnectOnly: true },
      { provider: "threads", targets },
    ).targets,
    [],
  );
});

test("saved retired destinations have a removal path while organization Threads remains selectable", () => {
  const keys = (key) => ({ selectedCrosspostTargetKeys: [key] });
  assert.match(
    fixture().retiredSelection(keys("CONN#threads#1::threads:1")).reason,
    /organization workspace/,
  );
  assert.match(
    fixture(org).retiredSelection(keys("CONN#meta#1::instagram_account:2"))
      .reason,
    /directly with Instagram/,
  );
  assert.equal(
    fixture(org).retiredSelection(keys("CONN#threads#1::threads:1")),
    null,
  );
  assert.equal(
    fixture(org).retiredSelection(
      keys("CONN#instagram#1::instagram_account:2"),
    ),
    null,
  );
});

test("private reading requires the backend capability and remains available to an original creator with submission access", () => {
  const owned = { ...account, canViewOwnThreadsPosts: true };
  assert.equal(fixture(org, [account]).readOnlyReaders(), "");
  assert.match(
    fixture(org, [owned]).readOnlyReaders(),
    /View my Threads posts/,
  );
  assert.equal(fixture(org, [owned], true).readOnlyReaders(), "");
  assert.match(
    fixture(org, [owned], true).card(
      { label: "Threads" },
      owned,
      "<article></article>",
    ),
    /View my Threads posts/,
  );
  assert.equal(fixture(null, [owned]).readOnlyReaders(), "");
});
