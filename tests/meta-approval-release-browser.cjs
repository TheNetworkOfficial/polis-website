const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const work = process.argv[2];
const artifacts = process.argv[3];
const { chromium, expect } = require(
  path.join(work, "node_modules/@playwright/test"),
);
const base = "http://127.0.0.1:19475";
process.env.POLIS_TEST_BASE_URL = base;
const { mockAdministrationWorkspace } = require(
  path.join(work, "tests/administration/fixtures/administration-workspace.cjs"),
);
const hashes = require(path.join(artifacts, "release/proof.json"));
const cache = new Map();
const records = [];

async function serve(request, response) {
  try {
    const url = new URL(request.url, base);
    if (
      request.method !== "GET" ||
      url.origin !== base ||
      /^\/(?:api|prod|graphql)(\/|$)/.test(url.pathname)
    ) {
      response.writeHead(405);
      response.end();
      return;
    }
    const key = url.pathname + url.search;
    if (!cache.has(key))
      cache.set(
        key,
        (async () => {
          const document = await fetch("https://polisapp.io" + key, {
            redirect: "manual",
          });
          return {
            status: document.status,
            type: document.headers.get("content-type"),
            location: document.headers.get("location"),
            body: Buffer.from(await document.arrayBuffer()),
          };
        })(),
      );
    const document = await cache.get(key);
    const headers = { "content-type": document.type || "text/plain" };
    if (document.location)
      headers.location = document.location.replace("https://polisapp.io", base);
    response.writeHead(document.status, headers);
    response.end(document.body);
  } catch {
    response.writeHead(502);
    response.end();
  }
}

async function scenario(browser, variant, personal) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  const providerNames = {
    meta: "Facebook Pages",
    instagram: "Instagram",
    threads: "Threads",
  };
  const visibleProviders = personal
    ? ["meta", "instagram"]
    : ["meta", "instagram", "threads"];
  const orgBase =
    "/api/organizations/coalition/cedar-valley/social/connections";
  const expectedBase = personal ? "/api/social/connections" : orgBase;
  const routePath = personal
    ? "/settings/connected-accounts"
    : "/workspace/coalition/cedar-valley/more/social-connections";
  const fixture = await mockAdministrationWorkspace(page, {
    revisionMode: "modern",
  });
  await page.route("**/api/me/organization-workspaces", (route) =>
    route.fulfill({
      json: {
        workspaces: [
          {
            scopeType: "coalition",
            scopeId: "cedar-valley",
            displayName: "Fixture organization",
            isAdmin: true,
            permissions: [],
          },
        ],
      },
    }),
  );
  const posts = [];
  const recoveryMessage = {
    legacyPending:
      "The saved Facebook authorization could not be verified. Keep this connection and contact Polis support while new Facebook connections are awaiting approval.",
    legacyEnabled:
      "The saved provider account could not be verified. To replace it, disconnect the saved account, then choose Connect and authorize the account again.",
  };
  let state = "missing",
    requestCount = 0,
    assetSeen = false;
  const connection = (id, consent) => ({
    provider: "meta",
    connectionId: "CONN#meta#" + id,
    accountLabel: "Page " + id,
    allowCrosspostMentions: consent,
    targets: [
      {
        targetId: "facebook_page:" + id,
        kind: "facebook_page",
        label: "Destination " + id,
        provider: "meta",
      },
    ],
  });
  const card = (key) =>
    page.locator(".shared-settings-provider").filter({
      has: page.getByRole("heading", {
        name: providerNames[key] || key,
        exact: true,
      }),
    });
  const awaiting = (key) =>
    card(key).getByText("Awaiting Approval", { exact: true });
  await page.route(/\/scripts\/shared-feed[^/]*\.js(?:\?|$)/, (route) => {
    const body = fs.readFileSync(
      path.join(artifacts, "release", variant + ".js"),
    );
    assert.equal(
      crypto.createHash("sha256").update(body).digest("hex"),
      hashes[variant].after,
    );
    assetSeen = true;
    return route.fulfill({ contentType: "application/javascript", body });
  });
  await page.route("**/social/connections**", async (route) => {
    const req = route.request(),
      pathname = new URL(req.url()).pathname;
    if (req.method() === "POST") {
      assert(pathname.startsWith(expectedBase + "/"));
      posts.push({ path: pathname, body: req.postDataJSON() });
      const message =
        state === "newCollision"
          ? recoveryMessage.legacyEnabled
          : recoveryMessage[state];
      if (message)
        return route.fulfill({
          status: 409,
          json: { ok: false, error: "connection_identity_unverified", message },
        });
      return route.fulfill({
        status: 403,
        json: { error: "provider_pending_approval" },
      });
    }
    assert.equal(req.method(), "GET");
    assert.equal(pathname, expectedBase);
    requestCount++;
    if (state === "error")
      return route.fulfill({
        status: 503,
        json: { message: "Temporarily unavailable" },
      });
    const payload = {
      connections:
        state === "existing" ||
        state === "legacyPending" ||
        state === "legacyEnabled"
          ? [connection("first", true), connection("second", false)]
          : [],
    };
    if (state === "mixed")
      payload.providerAvailability = {
        meta: { canStartNewConnection: true },
        instagram: { canStartNewConnection: "true" },
        threads: { canStartNewConnection: true },
      };
    if (state === "existing")
      payload.providerAvailability = { meta: { canStartNewConnection: false } };
    if (recoveryMessage[state] || state === "newCollision")
      payload.providerAvailability = {
        meta: { canStartNewConnection: state !== "legacyPending" },
      };
    return route.fulfill({ json: payload });
  });
  const reload = async (next) => {
    state = next;
    const n = requestCount;
    await page
      .getByRole("button", { name: "Refresh", exact: true })
      .first()
      .click();
    await expect.poll(() => requestCount).toBeGreaterThan(n);
  };
  try {
    await page.goto(base + routePath, { waitUntil: "domcontentloaded" });
    await expect(awaiting("meta")).toBeVisible({ timeout: 20000 });
    for (const k of visibleProviders) {
      await expect(awaiting(k)).toBeVisible();
      await expect(
        card(k).getByRole("button", { name: "Connect", exact: true }),
      ).toHaveCount(0);
    }
    if (personal) await expect(card("threads")).toHaveCount(0);
    await expect(
      card("Bluesky").getByRole("button", { name: "Connect", exact: true }),
    ).toBeEnabled();
    await reload("mixed");
    await expect(
      card("meta").getByRole("button", { name: "Connect", exact: true }),
    ).toBeEnabled();
    await expect(awaiting("instagram")).toBeVisible();
    if (!personal)
      await expect(
        card("threads").getByRole("button", { name: "Connect", exact: true }),
      ).toBeEnabled();
    await card("meta")
      .getByRole("button", { name: "Connect", exact: true })
      .click();
    await expect(awaiting("meta")).toBeVisible();
    assert.deepEqual(posts, [
      {
        path: expectedBase + "/meta/start",
        body: { allowCrosspostMentions: true },
      },
    ]);
    await reload("mixed");
    await expect(
      card("meta").getByRole("button", { name: "Connect", exact: true }),
    ).toBeEnabled();
    await reload("error");
    for (const k of visibleProviders) await expect(awaiting(k)).toBeVisible();
    await reload("existing");
    const second = card("meta").filter({ hasText: "Page second" });
    await expect(
      second.getByText("Destination second", { exact: true }),
    ).toBeVisible();
    await expect(
      second.getByRole("button", { name: "Refresh targets", exact: true }),
    ).toBeEnabled();
    await expect(
      second.getByRole("button", { name: "Disconnect", exact: true }),
    ).toBeEnabled();
    await second
      .getByRole("button", { name: "Reconnect", exact: true })
      .click();
    await expect.poll(() => posts.length).toBe(2);
    assert.deepEqual(posts[1], {
      path: expectedBase + "/meta/start",
      body: { allowCrosspostMentions: false, connectionId: "CONN#meta#second" },
    });
    const notice = page.locator(".shared-page__error");
    for (const next of ["legacyPending", "legacyEnabled"]) {
      await reload(next);
      await second
        .getByRole("button", { name: "Reconnect", exact: true })
        .click();
      await expect(
        notice.filter({ hasText: recoveryMessage[next] }).first(),
      ).toBeVisible();
      await expect(card("meta")).toHaveCount(2);
      await expect(
        second.getByRole("button", { name: "Reconnect", exact: true }),
      ).toBeEnabled();
      await expect(
        second.getByRole("button", { name: "Disconnect", exact: true }),
      ).toBeEnabled();
      await expect(
        second.getByText("Destination second", { exact: true }),
      ).toBeVisible();
      await expect(
        card("meta").getByText("Destination first", { exact: true }),
      ).toBeVisible();
      await expect(awaiting("meta")).toHaveCount(0);
    }
    await reload("newCollision");
    await card("meta")
      .getByRole("button", { name: "Connect", exact: true })
      .click();
    await expect(
      notice.filter({ hasText: recoveryMessage.legacyEnabled }).first(),
    ).toBeVisible();
    await expect(
      card("meta").getByRole("button", { name: "Connect", exact: true }),
    ).toBeEnabled();
    await expect(awaiting("meta")).toHaveCount(0);
    assert.deepEqual(
      posts.slice(2).map((item) => item.path),
      Array(3).fill(expectedBase + "/meta/start"),
    );
    assert.deepEqual(
      posts.slice(2).map((item) => item.body.connectionId),
      ["CONN#meta#second", "CONN#meta#second", undefined],
    );
    assert(assetSeen);
    assert.deepEqual(fixture.errors, []);
    records.push({
      variant,
      scope: personal ? "personal" : "organization",
      requestCount,
      checks: [
        "missing",
        "malformed",
        "mixed",
        "provider denial",
        "failed refresh after allow",
        "existing second account reconnect identity and consent",
        "409 before and after approval preserves both saved accounts and both destinations",
        "409 new-connection collision preserves approval and displays the replacement instructions",
        "unrelated provider",
      ],
      sha256: hashes[variant].after,
    });
  } finally {
    await context.close();
  }
}
(async () => {
  const server = http.createServer(serve);
  await new Promise((done) => server.listen(19475, "127.0.0.1", done));
  let browser;
  try {
    browser = await chromium.launch({
      executablePath:
        "D:/BuildCaches/ms-playwright/chromium-1228/chrome-win64/chrome.exe",
      headless: true,
    });
    for (const v of Object.keys(hashes))
      for (const personal of [true, false])
        await scenario(browser, v, personal);
    fs.writeFileSync(
      path.join(artifacts, "approval-browser.json"),
      JSON.stringify(records, null, 2),
    );
    console.log(records.length, "browser sessions passed");
  } finally {
    if (browser) await browser.close();
    await new Promise((done) => server.close(done));
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
