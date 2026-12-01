import { buildAuthorizedHeaders, getStoredSharedFeedSession } from "./sharedFeedAuth.js";
import { organizationPostPermissions, organizationWorkspacePath } from "./organizationPublishing.js";
import { workspaceNavigationIcon, workspaceNavigationScope } from "./workspaceNavigation.js";

// This entry can also be served alongside an independently deployed dashboard bundle.
export function installWorkspacePublishingEntry() {
  const app = document.getElementById("shared-feed-app");
  if (!app || app.dataset.publishingEntryInstalled) return;
  app.dataset.publishingEntryInstalled = "true";
  let checked = null;
  let scheduled = false;
  function context() {
    const scope = workspaceNavigationScope(location.pathname, location.search);
    const dashboard = /^\/(?:coalitions|candidate-dashboard)\/[^/]+\/?$/u.test(location.pathname);
    if (!scope || !dashboard) return null;
    const navs = [...app.querySelectorAll("nav.shared-coalition-tabs, .coalition-ui-mobile-menu nav, nav[aria-label='Campaign sections']")];
    const session = navs.length && getStoredSharedFeedSession();
    if (!session?.idToken) return null;
    return { scope, navs, session };
  }
  async function update() {
    const next = context();
    if (!next) { checked = null; return; }
    const { scope, session } = next;
    const key = scope.scopeType + ":" + scope.scopeId;
    if (!checked || checked.key !== key || checked.session !== session.idToken) {
      const info = { key, session: session.idToken, allowed: false };
      checked = info;
      const config = window.__POLIS_WEB_APP__ || window.__POLIS_SHARED_FEED__ || {};
      const base = String(config.apiBaseUrl || "").replace(/\/+$/u, "");
      if (!base) return;
      try {
        const path = "/api/me/organization-workspaces";
        const response = await fetch(base + path, { headers: buildAuthorizedHeaders(session, {}, { requestPath: path }), cache: "no-store", redirect: "error" });
        if (!response.ok) return;
        const { workspaces } = await response.json();
        const current = workspaces?.find(w => w.scopeType === scope.scopeType && w.scopeId === scope.scopeId);
        info.allowed = current?.features?.organizationPublishing === true && organizationPostPermissions(current).submit;
      } catch { return; }
      if (checked !== info) return;
    }
    if (!checked.allowed) return;
    const latest = context();
    if (!latest || latest.session.idToken !== session.idToken || latest.scope.scopeId !== scope.scopeId || latest.scope.scopeType !== scope.scopeType) return;
    const href = organizationWorkspacePath(scope) + "/work/publishing";
    for (const nav of latest.navs) {
      if ([...nav.querySelectorAll("a,button")].some(el => el.getAttribute("href") === href || el.dataset.route === href)) continue;
      const link = document.createElement("a");
      link.className = "shared-coalition-tab";
      link.href = href;
      const glyph = document.createElement("span");
      glyph.innerHTML = workspaceNavigationIcon("share");
      const label = document.createElement("strong");
      label.textContent = "Publishing";
      link.append(glyph, label);
      nav.append(link);
    }
  }
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => { scheduled = false; void update(); });
  }
  new MutationObserver(schedule).observe(app, { childList: true, subtree: true });
  window.addEventListener("pageshow", () => { checked = null; schedule(); });
  window.addEventListener("popstate", schedule);
  schedule();
}
