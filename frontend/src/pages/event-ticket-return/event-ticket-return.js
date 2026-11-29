/* global __TICKET_APP_URL_SCHEME__ */
import "../../css/polis-design-system.css";
import "./css/event-ticket-return.css";
import {
  readTicketReturn,
  ticketReturnLinks,
} from "./scripts/ticketReturnRoute.mjs";

const content = {
  success: ["Find my ticket", "Open Polis to check your payment."],
  cancel: ["Back to event", "Open Polis to continue."],
  "wallet-saved": [
    "Check saved card",
    "Go back to your ticket to confirm the card.",
  ],
  "wallet-cancel": [
    "Review ticket",
    "Return to your ticket to choose a payment method.",
  ],
  onboarding: ["Payouts", "Open Polis to check your payout status."],
  "onboarding-refresh": [
    "Payouts",
    "The setup link expired. Open Polis to get a new one.",
  ],
};
const route = readTicketReturn(
  window.location.search,
  history.state?.ticketReturn,
);
const links = ticketReturnLinks(route, __TICKET_APP_URL_SCHEME__);

if (window.location.search || window.location.hash) {
  history.replaceState({ ticketReturn: route }, "", window.location.pathname);
}

if (links) {
  const [title, message] = content[route.result];
  document.title = title + " | Polis";
  document.getElementById("ticket-return-title").textContent = title;
  document.getElementById("ticket-return-message").textContent = message;
  const openApp = document.getElementById("ticket-return-app");
  const openBrowser = document.getElementById("ticket-return-browser");
  openBrowser.href = links.browserPath;
  openBrowser.textContent = "Continue in browser";
  if (links.appUrl) {
    openApp.href = links.appUrl;
    openApp.hidden = false;
  }
}
