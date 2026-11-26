/* global __POLIS_CIVIC_API_BASE_URL__ */
import "../../css/polis-design-system.css";
import "./css/voter-guide.css";

const root = document.getElementById("public-guide");
const id = new URLSearchParams(window.location.search).get("id");
const api = __POLIS_CIVIC_API_BASE_URL__.replace(/\/$/u, "");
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

function dateLabel(day) {
  if (typeof day !== "string") return "";
  const date = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(date.valueOf())) return "";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium", timeZone: "UTC",
  }).format(date);
}

function status(message, retry = false) {
  const panel = element("section", "", "voter-guide__panel");
  panel.append(element("h2", message));
  if (retry) {
    const action = element("button", "Retry", "voter-guide__action");
    action.type = "button";
    action.addEventListener("click", () => void load());
    panel.append(action);
  }
  root.replaceChildren(panel);
}

function showGuide(guide) {
  const hero = element("section", "", "voter-guide__hero");
  hero.append(
    element("p", "Voter guide", "voter-guide__type"),
    element("h2", guide.title || guide.electionName || "Voter guide"),
    element("p", [dateLabel(guide.electionDate), guide.ownerName].filter(Boolean).join(" · ")),
  );
  const badges = element("div", "", "voter-guide__badges");
  if (guide.partial) badges.append(element("span", "Partial guide", "voter-guide__warning"));
  if (Number.isSafeInteger(guide.revision)) badges.append(element("span", `Revision ${guide.revision}`));
  if (guide.publication?.corrected) badges.append(element("span", "Corrected guide"));

  const personalized = element("a", "Open in Polis", "voter-guide__action");
  personalized.href = `polis://voter-guide?id=${encodeURIComponent(id)}`;
  personalized.setAttribute("aria-describedby", "voter-guide-personal");
  const personalization = element("p", "Filter for your ballot or import a choice in the Polis app.", "voter-guide__muted");
  personalization.id = "voter-guide-personal";

  const recommendations = element("section", "", "voter-guide__section");
  recommendations.append(element("h2", "Recommendations"));
  const records = Array.isArray(guide.recommendations) ? guide.recommendations : [];
  for (const rec of records) {
    const card = element("article", "", "voter-guide__panel");
    card.append(
      element("h3", rec.choiceName),
      element("p", [rec.contestTitle, rec.districtName].filter(Boolean).join(" · "), "voter-guide__muted"),
      element("p", rec.reason),
    );
    recommendations.append(card);
  }
  const uncovered = Array.isArray(guide.noRecommendationContests) ? guide.noRecommendationContests : [];
  for (const contest of uncovered) {
    const card = element("article", "", "voter-guide__panel");
    card.append(
      element("h3", [contest.title, contest.districtName].filter(Boolean).join(" · ")),
      element("p", "No recommendation", "voter-guide__muted"),
    );
    recommendations.append(card);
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
  root.replaceChildren(hero, badges, personalized, personalization, recommendations, sources);
}

async function load() {
  if (!id || !/^[A-Za-z0-9_-]{1,120}$/u.test(id)) {
    status("Guide unavailable");
    return;
  }
  root.replaceChildren(element("p", "Loading guide…", "voter-guide__status"));
  try {
    const response = await fetch(`${api}/api/voter-guides/${encodeURIComponent(id)}`, {
      credentials: "omit", cache: "no-store", redirect: "error",
    });
    if (response.status === 404) {
      status("Guide unavailable");
      return;
    }
    if (!response.ok) throw new Error("guide_load_failed");
    const { guide } = await response.json();
    if (guide?.status === "withdrawn") status("Guide withdrawn");
    else if (guide?.status === "published") showGuide(guide);
    else status("Guide unavailable");
  } catch {
    status("Couldn’t load guide", true);
  }
}

void load();
