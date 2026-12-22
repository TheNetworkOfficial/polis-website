/* global __POLIS_CIVIC_API_BASE_URL__, __COGNITO_REGION__, __COGNITO_APP_CLIENT_ID__, __COGNITO_DOMAIN__, __COGNITO_REDIRECT_URI__, __COGNITO_SCOPES__ */
import "../../css/polis-design-system.css";
import "./css/voter-guide.css";
import coverUrl from "../../assets/images/polis/civic_guide_cover.webp";
import {
  buildAuthorizedHeaders,
  getAuthenticatedUser,
  getStoredSharedFeedSession,
  hasHostedSignInConfig,
  restoreSharedFeedSession,
  startHostedSignIn,
} from "../shared-feed/scripts/sharedFeedAuth.js";

const root = document.getElementById("public-guide");
const search = new URLSearchParams(window.location.search);
const id = search.get("id");
const revisionParam = search.get("revision");
const pinnedRevision = /^\d{1,15}$/u.test(revisionParam || "") ? Number(revisionParam) : null;
const api = __POLIS_CIVIC_API_BASE_URL__.replace(/\/$/u, "");
const authConfig = {
  region: __COGNITO_REGION__,
  clientId: __COGNITO_APP_CLIENT_ID__,
  domain: __COGNITO_DOMAIN__,
  redirectUri: __COGNITO_REDIRECT_URI__ || new URL("/feed", window.location.origin).href,
  scopes: __COGNITO_SCOPES__,
};
const authIntentKey = "polisCivicGuideAuthIntent";
let currentGuide;
let filter;
let firstLoad = true;

const theme = window.matchMedia("(prefers-color-scheme: light)");
const applyTheme = () => {
  document.documentElement.dataset.polisThemeResolved = theme.matches ? "light" : "dark";
};
theme.addEventListener("change", applyTheme);
applyTheme();

function element(tag, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function action(label, listener) {
  const node = element("button", label, "voter-guide__action");
  node.type = "button";
  node.addEventListener("click", listener);
  return node;
}

function dialog(title, subtitle, content) {
  const modal = element("dialog", "", "voter-guide__dialog");
  const heading = element("h2", title);
  heading.id = "voter-guide-dialog-title";
  modal.setAttribute("aria-labelledby", heading.id);
  const back = action("Back", () => modal.close());
  modal.append(heading, element("p", subtitle, "voter-guide__muted"), ...content, back);
  modal.addEventListener("close", () => modal.remove(), { once: true });
  document.body.append(modal);
  modal.showModal();
  return modal;
}

function externalSource(source) {
  try {
    const url = new URL(source.url);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const link = element("a", source.title || "Source");
    link.href = url.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
  } catch {
    return null;
  }
}

function appLink(label, guide, choice) {
  const link = element("a", label, "voter-guide__action");
  const params = new URLSearchParams({ id });
  if (choice) {
    params.set("action", "import");
    params.set("contestId", choice.contestId);
    params.set("choiceId", choice.choiceId);
    params.set("revision", String(guide.revision));
  }
  link.href = "polis://voter-guide?" + params;
  return link;
}

function currentActor() {
  return getAuthenticatedUser(getStoredSharedFeedSession())?.userId;
}

function dateLabel(day) {
  if (typeof day !== "string") return "";
  const date = new Date(day + "T12:00:00Z");
  if (Number.isNaN(date.valueOf())) return "";
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  }).format(date);
}

function status(message, retry = false) {
  const panel = element("section", "", "voter-guide__panel");
  panel.append(element("h2", message));
  if (retry) panel.append(action("Retry", () => void load()));
  root.replaceChildren(panel);
}

function readerUrl(options = {}) {
  return "/voter-guide?" + new URLSearchParams({
    id, ...(pinnedRevision ? { revision: String(pinnedRevision) } : {}), ...options,
  });
}

function signIn(task, caption) {
  const problem = element("p", "", "voter-guide__error");
  problem.setAttribute("role", "status");
  const signInButton = action("Sign in", async () => {
    const returnPath = readerUrl({ task });
    try {
      sessionStorage.setItem(authIntentKey, JSON.stringify([id, pinnedRevision, task]));
      await startHostedSignIn(authConfig, { postAuthPath: returnPath });
    } catch {
      try {
        sessionStorage.removeItem(authIntentKey);
      } catch {
        // Unavailable storage also prevents a verified OAuth return.
      }
      problem.textContent = "Couldn’t start sign-in. Try again.";
    }
  });
  dialog("Sign in", caption, [
    element("p", task === "filter"
      ? "Sign in to choose your districts."
      : "Sign in to keep this choice in your private guide."),
    problem,
    hasHostedSignInConfig(authConfig) ? signInButton : appLink("Open in Polis"),
  ]);
}

function matchesFilter(contestId, districtId) {
  return !filter || (filter.districts.has(contestId) &&
    filter.districts.get(contestId) === districtId);
}

function visibleRecommendations(guide) {
  return (Array.isArray(guide.recommendations) ? guide.recommendations : [])
    .filter(rec => matchesFilter(rec.contestId, rec.districtId));
}

async function personalize(task) {
  const snapshot = currentGuide;
  const label = task === "filter" ? "Filter for my ballot" : "Import into My guide";
  const session = await restoreSharedFeedSession(authConfig).catch(() => null);
  const actor = getAuthenticatedUser(session)?.userId;
  if (currentGuide !== snapshot) return;
  if (!actor || actor !== currentActor()) {
    signIn(task, label);
    return;
  }
  if (task === "import") {
    if (filter?.actor !== actor) filter = null;
    const links = visibleRecommendations(snapshot).map(rec =>
      appLink("Open in Polis · " + rec.choiceName, snapshot, rec));
    dialog("Import to My guide", "Only you can see your guide", [
      element("p", "Confirm the choice in Polis. Your existing choices and private notes stay in place."),
      ...links,
    ]);
    return;
  }
  const problem = element("p", "Loading your districts…", "voter-guide__muted");
  problem.setAttribute("role", "status");
  const modal = dialog(label, "Public guide", [problem]);
  try {
    const response = await fetch(api + "/api/civic-journeys/ballot", {
      headers: buildAuthorizedHeaders(session), credentials: "omit",
      cache: "no-store", redirect: "error",
    });
    if (!response.ok) throw new Error("districts_unavailable");
    const { elections } = await response.json();
    if (!modal.open || currentGuide !== snapshot || currentActor() !== actor) {
      if (modal.open) modal.close();
      return;
    }
    const contests = elections?.find(election => election.id === snapshot.electionId)?.contests;
    if (!contests?.length) {
      problem.textContent = "No verified districts match this guide.";
      return;
    }
    const districts = new Map(contests.map(contest => [contest.id, contest.districtId]));
    problem.textContent = "From My Districts";
    modal.insertBefore(element("p", "You can return to the whole guide at any time."), modal.lastChild);
    modal.insertBefore(action("Use my districts", () => {
      modal.close();
      if (currentActor() !== actor) {
        signIn(task, label);
        return;
      }
      filter = { actor, districts };
      showGuide(snapshot);
    }), modal.lastChild);
  } catch {
    if (modal.open) problem.textContent = "Couldn’t load your districts. Try again.";
  }
}

function showGuide(guide) {
  currentGuide = guide;
  if (filter && filter.actor !== currentActor()) filter = null;
  const hero = element("section", "", "voter-guide__hero");
  const image = element("img", "", "voter-guide__hero-image");
  image.alt = "";
  image.src = coverUrl;
  hero.append(
    image,
    element("p", "Voter guide", "voter-guide__type"),
    element("h2", guide.title || guide.electionName || "Voter guide"),
    element("p", [dateLabel(guide.electionDate), guide.ownerName].filter(Boolean).join(" · ")),
  );
  if (guide.status === "withdrawn") {
    const notice = element("section", "", "voter-guide__panel");
    notice.append(element("h2", "Guide withdrawn"),
      element("p", [guide.ownerName, "withdrew this guide."].filter(Boolean).join(" ")));
    root.replaceChildren(hero, notice);
    return;
  }
  if (pinnedRevision && guide.revision !== pinnedRevision) {
    const notice = element("section", "", "voter-guide__panel");
    notice.append(element("h2", "Guide revision unavailable"));
    const latest = element("a", "Open current guide", "voter-guide__action");
    latest.href = "/voter-guide?" + new URLSearchParams({ id });
    notice.append(latest);
    root.replaceChildren(notice);
    return;
  }
  const badges = element("div", "", "voter-guide__badges");
  if (guide.partial) badges.append(element("span", "Partial guide", "voter-guide__warning"));
  if (Number.isSafeInteger(guide.revision)) badges.append(element("span", "Revision " + guide.revision));
  if (guide.publication?.corrected) badges.append(element("span", "Corrected guide"));

  const personalizeButton = action(filter ? "Show whole guide" : "Filter for my ballot", () => {
    if (!filter) return void personalize("filter");
    filter = null;
    showGuide(guide);
  });
  const recommendations = element("section", "", "voter-guide__section");
  recommendations.append(element("h2", "Recommendations"));
  const records = visibleRecommendations(guide);
  for (const rec of records) {
    const card = element("article", "", "voter-guide__panel");
    card.append(
      element("h3", rec.choiceName),
      element("p", [rec.contestTitle, rec.districtName].filter(Boolean).join(" · "), "voter-guide__muted"),
      element("p", rec.reason, "voter-guide__reason"),
    );
    recommendations.append(card);
  }
  const uncovered = (Array.isArray(guide.noRecommendationContests) ? guide.noRecommendationContests : [])
    .filter(contest => matchesFilter(contest.id, contest.districtId));
  for (const contest of uncovered) {
    const card = element("article", "", "voter-guide__panel");
    card.append(
      element("h3", [contest.title, contest.districtName].filter(Boolean).join(" · ")),
      element("p", "No recommendation", "voter-guide__muted"),
    );
    recommendations.append(card);
  }
  if (!records.length && !uncovered.length) {
    recommendations.append(element("p", "No recommendations for these districts", "voter-guide__muted"));
  }

  const sources = element("details", "", "voter-guide__panel");
  sources.append(element("summary", "Sources and coverage"));
  if (guide.coverageNotice) sources.append(element("p", guide.coverageNotice, "voter-guide__muted"));
  const list = element("ul");
  for (const source of Array.isArray(guide.sources) ? guide.sources : []) {
    const link = externalSource(source);
    if (!link) continue;
    const item = element("li");
    item.append(link);
    list.append(item);
  }
  sources.append(list);
  const footer = element("footer", "", "voter-guide__footer");
  if (records.length) footer.append(action(records.length === 1 ? "Import this choice" : "Import a choice",
    () => void personalize("import")));
  root.replaceChildren(hero, badges, personalizeButton, recommendations, sources, footer);
  const task = search.get("task");
  if (firstLoad && ["filter", "import"].includes(task)) {
    history.replaceState(null, "", readerUrl());
    try {
      if (sessionStorage.getItem(authIntentKey) === JSON.stringify([id, pinnedRevision, task])) {
        sessionStorage.removeItem(authIntentKey);
        void personalize(task);
      }
    } catch {
      // The public guide still works when session storage is unavailable.
    }
  }
  firstLoad = false;
}

async function load() {
  currentGuide = null;
  filter = null;
  if (!id || !/^[A-Za-z0-9_-]{1,120}$/u.test(id)) {
    status("Guide unavailable");
    return;
  }
  if (revisionParam !== null && (!Number.isSafeInteger(pinnedRevision) || pinnedRevision < 1)) {
    status("Guide revision unavailable");
    return;
  }
  root.replaceChildren(element("p", "Loading guide…", "voter-guide__status"));
  try {
    const response = await fetch(api + "/api/voter-guides/" + encodeURIComponent(id), {
      credentials: "omit", cache: "no-store", redirect: "error",
    });
    if (response.status === 404) {
      status("Guide unavailable");
      return;
    }
    if (!response.ok) throw new Error("guide_load_failed");
    const { guide } = await response.json();
    if (["published", "withdrawn"].includes(guide?.status)) showGuide(guide);
    else status("Guide unavailable");
  } catch {
    status("Couldn’t load guide", true);
  }
}

function clearStaleFilter() {
  if (filter && filter.actor !== currentActor() && currentGuide?.status === "published") {
    filter = null;
    showGuide(currentGuide);
  }
}
window.addEventListener("storage", clearStaleFilter);
window.addEventListener("pageshow", clearStaleFilter);
void load();
