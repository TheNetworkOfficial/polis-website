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
