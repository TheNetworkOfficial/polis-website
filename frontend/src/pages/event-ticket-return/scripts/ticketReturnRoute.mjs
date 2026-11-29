const opaqueId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u;
const workspaceKey =
  /^(?:(?:candidate|coalition):)?[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u;

export function readTicketReturn(search, saved) {
  if (search) {
    const params = new URLSearchParams(search);
    return validate({
      result: params.get("result"),
      eventId: params.get("eventId"),
      workspaceId: params.get("workspaceId"),
    });
  }
  return validate(saved);
}

function validate(value) {
  const { result, eventId, workspaceId } = value || {};
  if (
    ["success", "cancel", "wallet-saved", "wallet-cancel"].includes(result) &&
    typeof eventId === "string" &&
    opaqueId.test(eventId)
  ) {
    return { result, eventId };
  }
  if (
    (result === "onboarding" || result === "onboarding-refresh") &&
    typeof workspaceId === "string" &&
    workspaceKey.test(workspaceId)
  ) {
    return { result, workspaceId };
  }
  return null;
}

export function ticketReturnLinks(returnRoute, appScheme) {
  const route = validate(returnRoute || {});
  if (!route) return null;
  const walletSaved = route.result === "wallet-saved";
  const payment =
    route.result === "success" || route.result.startsWith("wallet-");
  const browserPath = route.workspaceId
    ? "/manage-events"
    : "/events/" +
      encodeURIComponent(route.eventId) +
      (payment ? "/payment" : "") +
      (walletSaved ? "?walletReturn=1" : "");
  const scheme = typeof appScheme === "string" ? appScheme.trim() : "";
  const appPath =
    browserPath + (route.result === "success" ? "?returning=1" : "");
  const appUrl =
    /^[a-z][a-z0-9+.-]{1,63}$/iu.test(scheme) &&
    !/^(?:https?|file|javascript|data|blob|ftp|mailto|tel)$/iu.test(scheme)
      ? scheme + "://auth/?path=" + encodeURIComponent(appPath)
      : null;
  return { browserPath, appUrl };
}
