import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(
  new URL("../frontend/src/pages/shared-feed/shared-feed.js", import.meta.url),
  "utf8",
);

function extract(name) {
  const start = source.indexOf(`\nfunction ${name}(`);
  assert.notEqual(start, -1, name);
  const end = source.indexOf("\n}", start);
  assert.notEqual(end, -1, name);
  return source.slice(start, end + 2);
}

const labels = source.match(
  /const CANDIDATE_DIRECTORY_STATUS_LABELS = new Map\(\[[\s\S]*?\]\);/u,
);
assert.ok(labels);
const directory = vm.runInNewContext(
  [
    labels[0],
    ...[
      "escapeHtml",
      "formatCalendarDate",
      "normalizeString",
      "normalizeUrl",
      "normalizeTagList",
      "normalizeCandidateRaceCall",
      "safeDirectorySourceUrl",
      "normalizeCertificationTiming",
      "candidateDirectoryHealthLabel",
      "normalizeCandidate",
      "renderCertificationTiming",
      "renderCandidateDirectoryStatus",
    ].map(extract),
    "({ normalizeCandidate, renderCandidateDirectoryStatus });",
  ].join("\n"),
  {
    URL,
    candidateDirectoryJurisdictionLabels: new Map([["MT", "Montana"]]),
    normalizeCandidateKind: ({ kind }) => kind,
    extractOfficialIdFromCandidateRouteId: () => "",
    extractAutoCandidateEntityId: () => "",
    normalizeElectionPartyToken: () => "",
    normalizeActiveElection: () => null,
    state: { auth: {} },
  },
);

const raceCall = {
  sourceName: "Example & News",
  sourceUrl: "https://example.com/call?state=MT&seat=1",
  calledAt: "2026-11-05T18:30:00Z",
};
const candidate = {
  kind: "raceCandidate",
  id: "race:example",
  jurisdiction: "MT",
  directoryStatus: "race_called",
  sourceAsOf: "2026-11-07T18:30:00Z",
  raceCall,
};

test("certification timing stays separate from race calls and certified outcomes", () => {
  const timing = {
    expectedDate: "2026-12-01",
    milestone: "certification",
    sourceLabel: "Tennessee Elections Division",
    sourceUrl: null,
    overdue: false,
  };
  const render = (row) =>
    directory.renderCandidateDirectoryStatus(directory.normalizeCandidate(row));
  const called = render({ ...candidate, certificationTiming: timing });
  assert.match(called, /<strong>Race called<\/strong>/u);
  assert.match(
    called,
    /Certification expected <time datetime="2026-12-01">[^<]+<\/time> · Tennessee Elections Division/u,
  );
  assert.doesNotMatch(called, /Official-elect|href="null"/u);

  const overdue = render({
    ...candidate,
    directoryStatus: "results_pending",
    certificationTiming: {
      ...timing,
      expectedDate: "2026-12-03",
      milestone: "results_declaration",
      sourceLabel: "Mississippi Secretary of State",
      sourceUrl: "https://sos.ms.gov/calendar.pdf#page=15",
      overdue: true,
    },
  });
  assert.match(overdue, /<strong>Results pending<\/strong>/u);
  assert.match(overdue, /href="https:\/\/sos\.ms\.gov\/calendar\.pdf#page=15"/u);
  assert.match(overdue, /Results declaration still unverified · expected/u);

  for (const directoryStatus of ["official_elect", "serving", "lost"]) {
    assert.doesNotMatch(
      render({ ...candidate, directoryStatus, certificationTiming: timing }),
      /2026-12-01/u,
    );
  }
  assert.doesNotMatch(
    render({
      ...candidate,
      certificationTiming: { ...timing, expectedDate: "2026-02-30" },
    }),
    /Certification expected/u,
  );
  assert.doesNotMatch(
    render({
      ...candidate,
      certificationTiming: { ...timing, sourceUrl: "javascript:alert(1)" },
    }),
    /javascript:/u,
  );
});

test("race calls show a safe, attributed link on a candidate card", () => {
  const item = directory.normalizeCandidate(candidate);
  const markup = directory.renderCandidateDirectoryStatus(item);
  assert.match(markup, /<strong>Race called<\/strong>/u);
  assert.match(
    markup,
    /href="https:\/\/example\.com\/call\?state=MT&amp;seat=1"/u,
  );
  assert.match(markup, /rel="noopener noreferrer">Example &amp; News<\/a>/u);
  assert.doesNotMatch(markup, /Official-elect|Source as of/u);
});

test("publisher attribution remains visible when the original call time is absent", () => {
  const item = directory.normalizeCandidate({
    ...candidate,
    raceCall: {
      sourceName: raceCall.sourceName,
      sourceUrl: raceCall.sourceUrl,
    },
  });
  const markup = directory.renderCandidateDirectoryStatus(item);
  assert.match(markup, /<strong>Race called<\/strong>/u);
  assert.match(markup, /Example &amp; News<\/a>/u);
  assert.doesNotMatch(markup, /Nov(?:ember)?\.?\s+5|2026/u);
});

test("verified source health replaces the ambiguous older record-date label", () => {
  const pending = { ...candidate, directoryStatus: "results_pending" };
  const legacy = directory.renderCandidateDirectoryStatus(
    directory.normalizeCandidate(pending),
  );
  assert.match(legacy, /Source as of/u);

  const verified = directory.renderCandidateDirectoryStatus(
    directory.normalizeCandidate({
      ...pending,
      sourceHealth: {
        status: "fresh",
        lastSuccessfulAt: "2026-11-13T12:00:00Z",
        staleAfterSeconds: 3600,
      },
    }),
  );
  assert.match(verified, /Last verified/u);
  assert.doesNotMatch(verified, /Source as of/u);
});

test("the call is omitted when pending, certified, serving or malformed", () => {
  for (const [overrides, label] of [
    [{ directoryStatus: "results_pending" }, "Results pending"],
    [{ directoryStatus: "official_elect" }, "Official-elect"],
    [{ directoryStatus: "serving", kind: "official" }, "Serving"],
    [
      { raceCall: { ...raceCall, sourceUrl: "javascript:alert(1)" } },
      "Results pending",
    ],
    [
      { raceCall: { ...raceCall, calledAt: "2026-11-05T18:30:00" } },
      "Results pending",
    ],
  ]) {
    const item = directory.normalizeCandidate({ ...candidate, ...overrides });
    const markup = directory.renderCandidateDirectoryStatus(item);
    assert.equal(item.raceCall, null);
    assert.ok(markup.includes(`<strong>${label}</strong>`));
    assert.doesNotMatch(markup, /Race called|<a href|Example &amp; News/u);
  }

  const official = directory.normalizeCandidate({
    ...candidate,
    kind: "official",
  });
  assert.equal(official.raceCall, null);
  assert.equal(directory.renderCandidateDirectoryStatus(official), "");
});
