/* global __POLIS_CIVIC_API_BASE_URL__, __POLIS_COMMERCE_REVIEW__, __POLIS_RETAIL_DIGITAL_WEB__, __POLIS_RETAIL_DIGITAL_API_BASE_URL__, __COGNITO_REGION__, __COGNITO_APP_CLIENT_ID__, __COGNITO_DOMAIN__, __COGNITO_REDIRECT_URI__, __COGNITO_SCOPES__, __TICKET_APP_URL_SCHEME__ */
import "../../css/polis-design-system.css";
import "./css/plans-and-billing.css";
import {
  buildAuthorizedHeaders,
  getAuthenticatedUser,
  getStoredSharedFeedSession,
  hasHostedSignInConfig,
  restoreSharedFeedSession,
  setSharedFeedPostAuthPath,
  startHostedSignIn,
} from "../shared-feed/scripts/sharedFeedAuth.js";
import { billingChannel, acceptsPublishableKey } from "./scripts/billingChannel.mjs";
import { formatBoostCreditQuote } from "./scripts/boostCreditQuote.mjs";

const elements = Object.fromEntries(
  [
    "title",
    "back",
    "summary",
    "icon",
    "name",
    "account",
    "provider",
    "price",
    "period",
    "terms",
    "credits",
    "charge-terms",
    "rate",
    "payer",
    "authorization",
    "authorized",
    "consent",
    "compatibility",
    "compatible",
    "status",
    "payment",
    "payment-title",
    "checkout",
    "sign-in",
    "actions",
    "primary",
    "primary-lock",
    "primary-label",
    "cancel",
    "app",
  ].map((id) => [id, document.getElementById(`plan-${id}`)]),
);
const query = new URLSearchParams(window.location.search);
const rawCampaign = query.get("campaign");
const campaign = /^[\w-]{1,160}$/u.test(rawCampaign || "") ? rawCampaign : null;
const returned = query.get("checkout") === "return";
const route = new URL("/plans-and-billing", window.location.origin);
if (campaign) route.searchParams.set("campaign", campaign);
if (returned) route.searchParams.set("checkout", "return");
window.history.replaceState(null, "", route);
const checkoutPath = campaign
  ? `/boost/campaigns/${encodeURIComponent(campaign)}`
  : "/premium";
const intentKey = `polisCommerceIntent.v1:${checkoutPath}`;
const auth = {
  region: __COGNITO_REGION__,
  clientId: __COGNITO_APP_CLIENT_ID__,
  domain: __COGNITO_DOMAIN__,
  redirectUri:
    __COGNITO_REDIRECT_URI__ || new URL("/feed", window.location.origin).href,
  scopes: __COGNITO_SCOPES__,
};
let actor;
let actorName;
let checkout;
let busy = false;
let stripePromise;
let primaryAction;
let requiredBuild = null;

const theme = window.matchMedia("(prefers-color-scheme: light)");
function applyTheme() {
  document.documentElement.dataset.polisThemeResolved = theme.matches
    ? "light"
    : "dark";
}
theme.addEventListener("change", applyTheme);
applyTheme();

const apiBase = (__POLIS_RETAIL_DIGITAL_WEB__ ? __POLIS_RETAIL_DIGITAL_API_BASE_URL__ : __POLIS_CIVIC_API_BASE_URL__).replace(/\/$/u, "");
const channel = billingChannel({
  apiBase, origin: window.location.origin, review: __POLIS_COMMERCE_REVIEW__, retail: __POLIS_RETAIL_DIGITAL_WEB__,
});
const authUser = (session) => getAuthenticatedUser(session)?.userId;
const currentActor = () => authUser(getStoredSharedFeedSession());
const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

function checkoutIntent() {
  try {
    return JSON.parse(window.sessionStorage.getItem(intentKey));
  } catch {
    return null;
  }
}

function checkoutRequestId() {
  const previous = checkoutIntent();
  if (previous?.actor === actor && previous.requestId)
    return previous.requestId;
  const requestId = crypto.randomUUID();
  window.sessionStorage.setItem(
    intentKey,
    JSON.stringify({ actor, requestId }),
  );
  return requestId;
}

async function callApi(path, body) {
  const session = await restoreSharedFeedSession(auth, {
    clearOnFailure: false,
  });
  if (!actor || authUser(session) !== actor || currentActor() !== actor) {
    throw new Error("sign_in_required");
  }
  const response = await fetch(`${apiBase}${channel.prefix}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: buildAuthorizedHeaders(session, {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      "X-Polis-Expected-Actor": actor,
    }),
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
  });
  if (currentActor() !== actor || response.status === 401)
    throw new Error("sign_in_required");
  const data = await response.json();
  if (currentActor() !== actor) throw new Error("sign_in_required");
  if (!response.ok) {
    if (channel?.mode === "retail" && body === undefined && !returned &&
        path === "/premium" && response.status === 404 && data.error === "not_found") {
      throw new Error("premium_sales_closed");
    }
    if (campaign && path === `${checkoutPath}/start` && response.status === 409) {
      throw new Error("credit_quote_changed");
    }
    throw new Error(
      data.error === "checkout_expired"
        ? "checkout_expired"
        : "billing_unavailable",
    );
  }
  return data;
}

function showStatus(message) {
  elements.status.textContent = message;
  elements.status.hidden = !message;
}

function showAction(label, action, { lock = false } = {}) {
  elements.actions.hidden = !label;
  elements.primary.hidden = !label;
  elements["primary-lock"].toggleAttribute("hidden", !lock);
  elements["primary-label"].textContent = label || "";
  primaryAction = action;
  updateAction();
}

function updateAction() {
  elements.primary.disabled =
    busy ||
    (campaign && primaryAction === openCheckout && !elements.consent.checked) ||
    (requiredBuild && primaryAction === openCheckout && !elements.compatible.checked);
}

function showSignIn(wrongAccount = false) {
  checkout?.destroy();
  checkout = null;
  showStatus(
    wrongAccount
      ? "Sign in with the Polis account used to open checkout."
      : "Sign in to view your plans and billing.",
  );
  elements.summary.hidden = true;
  elements.payment.hidden = true;
  elements.back.setAttribute("aria-label", "Back to Polis");
  elements.authorization.hidden = true;
  elements.compatibility.hidden = true;
  elements.compatible.checked = false;
  requiredBuild = null;
  elements.authorized.hidden = true;
  elements.credits.hidden = true;
  elements.cancel.hidden = true;
  elements.app.hidden = true;
  elements["sign-in"].hidden = false;
  showAction(null);
}

elements["sign-in"].addEventListener("click", async (event) => {
  const postAuthPath = route.pathname + route.search;
  if (!hasHostedSignInConfig(auth)) {
    setSharedFeedPostAuthPath(postAuthPath);
    return;
  }
  event.preventDefault();
  try {
    await startHostedSignIn(auth, { postAuthPath });
  } catch {
    showStatus("Could not start Polis sign-in. Try again.");
  }
});

function loadStripe() {
  if (!stripePromise) {
    stripePromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://js.stripe.com/v3/";
      script.onload = () =>
        window.Stripe
          ? resolve(window.Stripe)
          : reject(new Error("billing_unavailable"));
      script.onerror = () => reject(new Error("billing_unavailable"));
      document.head.append(script);
    }).catch((error) => {
      stripePromise = null;
      throw error;
    });
  }
  return stripePromise;
}

async function openCheckout() {
  if (campaign && !elements.consent.checked) return;
  if (requiredBuild && !elements.compatible.checked) return;
  const setup = await callApi(`${checkoutPath}/checkout`, {
    requestId: checkoutRequestId(),
    ...(campaign ? { dailyConsent: true, paymentUi: "elements" } : {}),
    ...(requiredBuild ? { confirmedCompatibleBuild: requiredBuild } : {}),
  });
  if (
    !acceptsPublishableKey(channel, setup.publishableKey) ||
    typeof setup.clientSecret !== "string" ||
    !setup.clientSecret
  ) {
    throw new Error("billing_unavailable");
  }
  const Stripe = await loadStripe();
  if (currentActor() !== actor) throw new Error("sign_in_required");
  const stripe = Stripe(setup.publishableKey);
  const usesPaymentElement = campaign && setup.mode === "setup_intent";
  const component = usesPaymentElement
    ? boostPaymentElement(stripe, setup)
    : await stripe.initEmbeddedCheckout({ clientSecret: setup.clientSecret });
  if (currentActor() !== actor) {
    component.destroy();
    throw new Error("sign_in_required");
  }
  elements.authorization.before(elements.payment);
  elements.payment.classList.toggle(
    "plans__payment--method",
    usesPaymentElement,
  );
  elements.payment.classList.toggle(
    "plans__payment--compact",
    usesPaymentElement && component.compact,
  );
  elements["payment-title"].hidden = !usesPaymentElement;
  elements.payment.hidden = false;
  try {
    component.mount(elements.checkout);
  } catch (error) {
    component.destroy();
    elements.payment.hidden = true;
    throw error;
  }
  checkout = component;
  elements.icon.hidden = true;
  elements.summary.classList.add("plans__summary--checkout");
  elements.provider.hidden = false;
  elements.title.textContent = "Checkout";
  elements.consent.disabled = true;
  elements.compatible.disabled = true;
  showStatus("");
  showAction(
    usesPaymentElement ? "Authorize daily charges" : null,
    component.authorize,
    { lock: usesPaymentElement },
  );
  elements.actions.hidden = false;
  elements.cancel.hidden = usesPaymentElement;
  if (usesPaymentElement) {
    elements.back.setAttribute("aria-label", "Back to billing review");
  }
  elements.checkout.focus({ preventScroll: !usesPaymentElement });
}

function boostPaymentElement(stripe, setup) {
  if (
    typeof setup.customerSessionClientSecret !== "string" ||
    !setup.customerSessionClientSecret
  ) {
    throw new Error("billing_unavailable");
  }
  const colors = getComputedStyle(document.documentElement);
  const compact =
    document.documentElement.clientWidth < parseFloat(colors.fontSize) * 17;
  const token = (name) => colors.getPropertyValue(`--polis-${name}`).trim();
  const secureElements = stripe.elements({
    clientSecret: setup.clientSecret,
    customerSessionClientSecret: setup.customerSessionClientSecret,
    appearance: {
      theme: theme.matches ? "stripe" : "night",
      variables: {
        colorPrimary: token("primary"),
        colorBackground: token("surface"),
        colorText: token("text"),
        colorDanger: token("danger"),
        fontSizeBase: colors.fontSize,
        borderRadius: token("radius-md"),
      },
      ...(compact && {
        rules: {
          ".AccordionItem": { paddingLeft: "8px", paddingRight: "8px" },
          ".PickerItem": { paddingLeft: "8px", paddingRight: "8px" },
        },
      }),
    },
  });
  const element = secureElements.create("payment", {
    wallets: { link: "never" },
    layout: {
      type: "accordion",
      defaultCollapsed: false,
      radios: true,
      spacedAccordionItems: false,
    },
  });
  const returnTo = new URL(route);
  returnTo.searchParams.set("checkout", "return");
  const serverReturn = new URL(setup.returnUrl);
  if (
    serverReturn.origin !== returnTo.origin ||
    serverReturn.pathname !== returnTo.pathname ||
    serverReturn.username ||
    serverReturn.password ||
    serverReturn.hash ||
    serverReturn.searchParams.get("checkout") !== "return" ||
    serverReturn.searchParams.get("campaign") !== campaign
  ) {
    throw new Error("billing_unavailable");
  }
  return {
    compact,
    mount: (target) => element.mount(target),
    destroy: () => element.destroy(),
    async authorize() {
      if (currentActor() !== actor) throw new Error("sign_in_required");
      const checked = await secureElements.submit();
      if (checked.error) throw new Error("card_details_required");
      if (currentActor() !== actor) throw new Error("sign_in_required");
      const confirmed = await stripe.confirmSetup({
        elements: secureElements,
        confirmParams: { return_url: returnTo.href },
        redirect: "if_required",
      });
      if (confirmed.error) throw new Error("card_details_required");
      if (currentActor() !== actor) throw new Error("sign_in_required");
      window.location.assign(returnTo.href);
    },
  };
}

async function openPortal() {
  const { url: raw } = await callApi("/premium/portal", {});
  const url = new URL(raw);
  if (
    url.origin !== "https://billing.stripe.com" ||
    url.username ||
    url.password
  )
    throw new Error("billing_unavailable");
  window.location.assign(url.href);
}

async function startCreditBoost() {
  const { campaign: started } = await callApi(`${checkoutPath}/start`, { creditOnly: true });
  if (started?.id !== campaign || started.status !== "running" || started.funding !== "credits") {
    throw new Error("billing_unavailable");
  }
  await refresh();
}

async function refresh({ reconcile = false } = {}) {
  const data = await callApi(
    checkoutPath + (reconcile ? "/reconcile" : ""),
    reconcile ? {} : undefined,
  );
  elements.summary.hidden = false;
  elements["sign-in"].hidden = true;
  elements.provider.hidden = true;
  elements.icon.hidden = Boolean(campaign);
  elements.summary.classList.toggle(
    "plans__summary--checkout",
    Boolean(campaign),
  );
  elements.consent.disabled = false;
  elements.compatible.disabled = false;
  elements.compatibility.hidden = true;
  elements.compatible.checked = false;
  requiredBuild = null;
  elements.authorization.hidden = true;
  elements.authorized.hidden = true;
  elements.credits.hidden = true;
  if (campaign) {
    const record = data.campaign || data;
    const cents = record.dailyBudgetCents ?? record.dailyCents;
    const minimum = record.creditStartSupported === true && record.creditsCoverTotal === true &&
      Number.isSafeInteger(record.impressionPriceCents) && record.impressionPriceCents > 0
      ? record.impressionPriceCents : 100;
    const quoteAvailable =
      Number.isSafeInteger(cents) &&
      cents >= minimum &&
      cents <= 100000 &&
      Number.isSafeInteger(record.days) &&
      record.days > 0 &&
      Number.isSafeInteger(record.maxTotalCents) &&
      record.maxTotalCents === cents * record.days &&
      typeof record.entityName === "string" &&
      record.entityName.trim().length > 0;
    elements.title.textContent = returned
      ? "Payment authorization"
      : "Checkout";
    elements.icon.textContent = "↗";
    elements.name.textContent = "Boost a Post";
    elements.account.textContent = quoteAvailable ? record.entityName : "";
    elements.account.hidden = !quoteAvailable;
    elements.payer.textContent = elements.account.textContent;
    elements.price.textContent = quoteAvailable
      ? money.format(cents / 100)
      : "";
    elements.period.textContent = quoteAvailable ? " / day max" : "";
    elements.terms.textContent = quoteAvailable
      ? `${record.days} ${record.days === 1 ? "day" : "days"} · Up to ${money.format(record.maxTotalCents / 100)}`
      : "";
    elements.terms.hidden = !quoteAvailable;
    const creditQuote = quoteAvailable
      ? formatBoostCreditQuote(record, money)
      : "";
    const hasCredits = Boolean(creditQuote);
    elements.credits.textContent = creditQuote;
    elements.credits.hidden = !hasCredits;
    const unitPrice = record.impressionPriceCents;
    const hasPrice = Number.isSafeInteger(unitPrice) && unitPrice > 0;
    elements.rate.textContent = hasPrice
      ? `${money.format(unitPrice / 100)} per verified view`
      : "";
    elements.rate.hidden = !hasPrice;
    elements["charge-terms"].textContent = hasCredits
      ? "No charge today. Credits apply to delivered spend first. Any remaining daily charge stays within your cap."
      : "No charge today. We charge daily for delivered spend, up to your cap.";
    if (record.status === "running" && record.funding === "credits") {
      elements.title.textContent = "Boost a Post";
      elements.credits.hidden = true;
      showStatus("Your Boost is running using your Premium credit.");
      showAction(null);
    } else if (
      quoteAvailable && record.id === campaign && record.status === "approved" &&
      record.creditStartSupported === true && record.startAvailable === true &&
      record.creditsCoverTotal === true
    ) {
      elements.title.textContent = "Review your Boost";
      elements.credits.textContent = `Your Premium credit covers the full ${money.format(record.maxTotalCents / 100)} budget.`;
      elements.credits.hidden = false;
      showStatus(hasPrice ? `${money.format(unitPrice / 100)} per verified view. Unused credit returns to your balance for this billing period.` : "");
      showAction("Use Boost credit and start", startCreditBoost);
    } else if (returned) {
      if (record.paymentAuthorized) {
        elements.title.textContent = "Boost a Post";
        elements.summary.hidden = true;
        elements.authorized.hidden = false;
        showStatus("");
        showAction(null);
      } else {
        showStatus("Waiting for Stripe to confirm authorization.");
        showAction("Check authorization", () => refresh({ reconcile: true }));
      }
    } else if (data.checkoutAvailable === true && quoteAvailable) {
      elements.authorization.hidden = false;
      showStatus("");
      showAction("Continue to Stripe", openCheckout);
    } else {
      showStatus("Checkout is unavailable for this boost.");
      showAction(null);
    }
  } else {
    const plan = data.entitlement || data;
    const quoteAvailable =
      Number.isSafeInteger(plan.planPriceCents) && plan.planPriceCents > 0;
    const displayPrice = quoteAvailable
      ? plan.planPriceCents
      : channel.mode === "review" && plan.available === false
        ? 999
        : null;
    elements.account.textContent = actorName;
    elements.account.hidden = !actorName;
    elements.price.textContent =
      displayPrice != null ? money.format(displayPrice / 100) : "";
    elements.period.textContent = displayPrice != null ? " / month" : "";
    if (Number.isSafeInteger(plan.planAllowanceCents) && plan.planAllowanceCents > 0 && (plan.available || plan.active)) {
      elements.credits.textContent = `Includes ${money.format(plan.planAllowanceCents / 100)} in Boost credit each paid month. Unused credit expires at the end of the billing period.`;
      elements.credits.hidden = false;
    } else if (plan.futureMonthlyBoostCreditCents === 300) {
      elements.credits.textContent = "Schedule posts, manage audience groups, customize branding, and publish to supported, connected destinations. Your $3 monthly Boost credit starts when Boost launches. No credit accrues before launch.";
      elements.credits.hidden = false;
    }
    if (plan.active) {
      elements.title.textContent = "Manage subscription";
      showStatus(
        plan.cancelAtPeriodEnd
          ? "Active through the current billing period."
          : "Personal Premium is active.",
      );
      showAction("Manage billing", openPortal);
    } else if (reconcile && plan.available) {
      elements.title.textContent = "Confirming payment";
      showStatus("Checking your subscription with Stripe.");
      showAction("Check payment", () => refresh({ reconcile: true }));
    } else {
      elements.title.textContent = "Plans and billing";
      if (plan.available && quoteAvailable && plan.purchaseBuildRequirement === "1.0.6+2204") {
        requiredBuild = plan.purchaseBuildRequirement;
        elements.compatibility.hidden = false;
      }
      showStatus(
        plan.available && quoteAvailable
          ? "Renews monthly. Cancel anytime."
          : "Purchases unavailable here.",
      );
      showAction(
        plan.available && quoteAvailable ? "Continue to Stripe" : null,
        openCheckout,
      );
    }
  }
  const scheme = __TICKET_APP_URL_SCHEME__;
  if (
    returned &&
    /^[a-z][a-z0-9+.-]*$/u.test(scheme) &&
    !["http", "https", "javascript", "data"].includes(scheme)
  ) {
    const deepLink = new URL(`${scheme}://commerce-return`);
    if (campaign) deepLink.searchParams.set("campaign", campaign);
    elements.app.href = deepLink.href;
    elements.app.textContent = elements.authorized.hidden
      ? "Open Polis"
      : "Back to boost";
    elements.app.hidden = false;
    elements.actions.hidden = false;
  }
}

async function attempt(action) {
  if (!action || busy) return;
  busy = true;
  elements.primary.disabled = true;
  try {
    await action();
  } catch (error) {
    if (error.message === "sign_in_required") {
      showSignIn(Boolean(returned && checkoutIntent()?.actor));
    } else if (error.message === "premium_sales_closed") {
      elements.payment.hidden = true;
      elements.summary.hidden = true;
      showAction(null);
      showStatus("Personal Premium subscriptions are currently unavailable.");
    } else if (error.message === "checkout_expired") {
      window.sessionStorage.removeItem(intentKey);
      showStatus("Checkout expired. Continue to open a new checkout.");
    } else if (error.message === "card_details_required") {
      showStatus("Check the card details and try again.");
    } else if (error.message === "credit_quote_changed") {
      showStatus("Your Boost or available credit has changed. Refresh the quote before starting.");
      showAction("Refresh quote", () => refresh());
    } else showStatus("Could not load billing. Try again.");
  } finally {
    busy = false;
    updateAction();
  }
}

elements.primary.addEventListener("click", () => attempt(primaryAction));
elements.consent.addEventListener("change", updateAction);
elements.compatible.addEventListener("change", updateAction);
function closeCheckout() {
  if (busy) return;
  checkout?.destroy();
  checkout = null;
  elements.payment.hidden = true;
  elements.cancel.hidden = true;
  elements.provider.hidden = true;
  elements.back.setAttribute("aria-label", "Back to Polis");
  attempt(() => refresh());
}

elements.cancel.addEventListener("click", closeCheckout);
elements.back.addEventListener("click", (event) => {
  if (!checkout?.authorize) return;
  event.preventDefault();
  closeCheckout();
});
window.addEventListener("storage", () => {
  if (actor && currentActor() !== actor)
    showSignIn(Boolean(returned && checkoutIntent()?.actor));
});

attempt(async () => {
  if (
    !channel ||
    (query.has("campaign") && !campaign)
  ) {
    showStatus("Purchases unavailable here.");
    return;
  }
  const viewer = getAuthenticatedUser(
    await restoreSharedFeedSession(auth, { clearOnFailure: false }),
  );
  actor = viewer?.userId;
  actorName =
    viewer?.displayName === actor
      ? viewer?.username || ""
      : viewer?.displayName || viewer?.username || "";
  if (!actor) return showSignIn();
  const owner = returned && checkoutIntent()?.actor;
  if (owner && owner !== actor) return showSignIn(true);
  await refresh({ reconcile: returned });
});
