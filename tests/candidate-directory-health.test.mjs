import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(
  new URL("../frontend/src/pages/shared-feed/shared-feed.js", import.meta.url),
  "utf8",
);
function extract(name) {
  let start = source.indexOf(`\nfunction ${name}(`);
  if (start === -1) start = source.indexOf(`\nasync function ${name}(`);
  assert.notEqual(start, -1, name);
  return source.slice(start, source.indexOf("\n}", start) + 2);
}

test("the Congressional default is labeled accurately and keeps state and local routes", () => {
  const levels = source.match(
    /const CANDIDATE_DIRECTORY_LEVELS = \[[\s\S]*?\];/u,
  );
  assert.ok(levels);
  const api = vm.runInNewContext(
    [
      levels[0],
      ...[
        "normalizeString",
        "normalizeCandidateDirectoryFeed",
        "candidateDirectorySupportsFederal",
        "candidateDirectoryOptionsFromParams",
        "candidateDirectoryQuery",
      ].map(extract),
      "({ levels: CANDIDATE_DIRECTORY_LEVELS, candidateDirectoryOptionsFromParams, candidateDirectoryQuery })",
    ].join("\n"),
    {
      URLSearchParams,
      candidateDirectoryJurisdictionLabels: new Map([["US", "Nationwide"]]),
    },
  );
  assert.deepEqual(JSON.parse(JSON.stringify(api.levels)), [
    { value: "federal", label: "Congress" },
    { value: "state", label: "State" },
    { value: "county", label: "County" },
    { value: "city", label: "City/Township" },
  ]);
  for (const params of [new URLSearchParams(), new URLSearchParams("level=")]) {
    const options = api.candidateDirectoryOptionsFromParams(params);
    const query = api.candidateDirectoryQuery(params, options);
    assert.equal(options.level, "federal");
    assert.equal(query.get("directoryVersion"), "2");
    assert.equal(query.get("level"), "federal");
  }
  for (const level of ["state", "county", "city"]) {
    const params = new URLSearchParams({ level });
    const options = api.candidateDirectoryOptionsFromParams(params);
    const query = api.candidateDirectoryQuery(params, options);
    assert.equal(options.supportsFederal, false);
    assert.equal(query.get("level"), level);
    assert.equal(query.has("directoryVersion"), false);
    assert.equal(query.has("jurisdiction"), false);
  }
});

test("source freshness expires while preserving its last verified date", () => {
  const api = vm.runInNewContext(
    [
      extract("safeDirectorySourceUrl"),
      extract("candidateDirectoryHealthLabel"),
      "({safeDirectorySourceUrl, candidateDirectoryHealthLabel})",
    ].join("\n"),
    { URL, formatCalendarDate: (value) => value.slice(0, 10) },
  );
  const health = {
    status: "fresh",
    lastSuccessfulAt: "2026-11-13T12:00:00Z",
    staleAfterSeconds: 300,
  };
  const checked = Date.parse(health.lastSuccessfulAt);
  assert.match(
    api.candidateDirectoryHealthLabel(health, checked + 299000),
    /^Source checked/,
  );
  assert.match(
    api.candidateDirectoryHealthLabel(health, checked + 300000),
    /^Updates delayed.*2026-11-13/,
  );
  assert.equal(
    api.candidateDirectoryHealthLabel(null),
    "Verification date unavailable",
  );
  assert.match(
    api.candidateDirectoryHealthLabel({ status: "fresh" }, checked),
    /Verification unavailable/,
  );
  assert.equal(api.safeDirectorySourceUrl("javascript:alert(1)"), "");
  assert.equal(
    api.safeDirectorySourceUrl("https://user:secret@example.com/"),
    "",
  );
});

test("directory coverage labels checks separately from old roster publication", () => {
  const render = vm.runInNewContext(
    `${extract("renderCandidateDirectoryCoverage")}\nrenderCandidateDirectoryCoverage;`,
    {
      formatCalendarDate: (value) => value?.slice(0, 10) || "",
      escapeHtml: (value) => value,
    },
  );
  const html = render(
    {
      loaded: true,
      coverage: {
        status: "verified",
        asOf: "2026-11-11T12:00:00Z",
        checkedAt: "2026-11-13T12:00:00Z",
        coveredJurisdictions: 56,
        expectedJurisdictions: 56,
      },
    },
    { jurisdiction: "US" },
  );
  assert.match(html, /56 of 56 jurisdictions/);
  assert.match(html, /Oldest source check 2026-11-13/);
  assert.doesNotMatch(html, /2026-11-11/);
  assert.match(
    render({ loaded: true, coverage: { asOf: "2026-11-11T12:00:00Z" } }, {}),
    /Verification date unavailable/,
  );
});

test("new directory identities follow through their own endpoint and update list and profile together", async () => {
  const row = {
    kind: "raceCandidate",
    entityId: "officials-candidacy:fixture",
    followersCount: 0,
  };
  const state = {
    auth: { session: {} },
    pages: {
      candidates: {
        list: { items: [{ ...row }] },
        detail: { item: null },
        officialDetail: { item: null },
        autoDetail: { item: { ...row } },
      },
      discover: { candidates: { items: [] } },
    },
  };
  const paths = [];
  const toggle = vm.runInNewContext(
    [
      ...[
        "normalizeString",
        "resolveCandidateOfficialId",
        "resolveCandidateEntityId",
        "candidateFollowPendingKey",
        "candidateFollowTargetMatches",
        "applyResolvedFollowState",
        "toggleCandidateFollow",
      ].map(extract),
      "toggleCandidateFollow",
    ].join("\n"),
    {
      state,
      decodeRouteSegment: (value) => value || "",
      extractOfficialIdFromCandidateRouteId: () => "",
      extractAutoCandidateEntityId: () => "",
      candidateFollowPendingKeys: new Set(),
      scheduleRender: () => {},
      fetchJson: async (path) => {
        paths.push(path);
        return { isFollowing: true, followersCount: 1 };
      },
    },
  );
  await toggle("", "", row.entityId);
  assert.deepEqual(paths, [
    "/api/auto-candidates/officials-candidacy%3Afixture/follow",
  ]);
  assert.equal(state.pages.candidates.list.items[0].isFollowing, true);
  assert.equal(state.pages.candidates.autoDetail.item.followersCount, 1);
});

test("only the visible directory refreshes after five minutes, without clearing its rows", () => {
  const list = {
    loaded: true,
    loading: false,
    loadingMore: false,
    lastAttemptAt: 1000,
  };
  const document = { hidden: false };
  const route = { routeKey: "candidates" };
  const calls = [];
  const refresh = vm.runInNewContext(
    `${extract("refreshCandidateDirectoryIfDue")}\nrefreshCandidateDirectoryIfDue;`,
    {
      document,
      getCurrentRoute: () => route,
      ROUTE_KEY_CANDIDATES: "candidates",
      state: { pages: { candidates: { list } } },
      loadCandidateList: async (options) => calls.push(options),
    },
  );
  refresh(300999);
  assert.equal(calls.length, 0);
  // The first page load starts after the interval is registered. Its age can
  // still be a few milliseconds under five minutes at the first timer tick.
  refresh(300999, { scheduled: true });
  assert.equal(calls.length, 1);
  calls.length = 0;
  refresh(301000);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    { refresh: true, background: true },
  ]);
  document.hidden = true;
  refresh(601000, { scheduled: true });
  document.hidden = false;
  route.routeKey = "messages";
  refresh(601000);
  route.routeKey = "candidates";
  list.loading = true;
  refresh(601000);
  assert.equal(calls.length, 1);
});
