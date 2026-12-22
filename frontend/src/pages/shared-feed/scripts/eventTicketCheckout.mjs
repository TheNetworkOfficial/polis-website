const statusLabels = {
  paid: "Confirmed",
  refund_pending: "Refund pending",
  refunded: "Refunded",
  disputed: "Payment disputed",
};

const checkoutErrors = {
  ticketing_unavailable: "Tickets are unavailable.",
  sold_out: "Sold out",
  sale_closed: "Ticket sales are closed.",
  reservation_expired: "Reservation expired. No charge was made.",
  refund_window_closed: "The refund window has closed.",
  unauthorized: "Sign in to check your ticket.",
  not_found: "Ticket unavailable.",
  payouts_required: "The organizer is setting up payouts.",
  payment_status_unavailable: "Couldn't confirm payment. Try again.",
  wallet_card_in_use:
    "This card is in use. Choose a replacement before removing it.",
  wallet_card_unavailable:
    "That saved card is unavailable. Choose another card.",
};

export function trustedTicketCheckoutUrl(value) {
  try {
    const url = new URL(value);
    if (
      url.origin === "https://checkout.stripe.com" &&
      url.username === "" &&
      url.password === "" &&
      /^\/(?:c\/(?:pay|setup)|g\/pay)\/cs_(?:test|live)_[A-Za-z0-9]+$/u.test(
        url.pathname,
      )
    ) {
      return url.href;
    }
  } catch {
    return "";
  }
  return "";
}

export function trustedTicketPayoutUrl(value) {
  try {
    const url = new URL(value);
    if (
      url.origin === "https://connect.stripe.com" &&
      url.username === "" &&
      url.password === "" &&
      /^\/(?:setup|express)\//u.test(url.pathname)
    )
      return url.href;
  } catch {
    return "";
  }
  return "";
}

export function ticketCheckoutError(error, fallback) {
  return checkoutErrors[error?.payload?.error || error?.message] || fallback;
}

export function ticketCheckoutEndpoint(eventId, operation = "") {
  const path = "/api/events/" + encodeURIComponent(eventId) + "/tickets";
  return operation ? path + "/" + operation : path;
}

export function hasEventTicketing(data) {
  return data?.enabled === true || !!data?.order;
}

export function ticketAction(data) {
  const status = data?.order?.status;
  if (Object.hasOwn(statusLabels, status)) return "View ticket";
  if (status === "pending") return "Find my ticket";
  if (data?.status === "cancelled") return "Event cancelled";
  if (data?.salesClosed === true) return "Sales closed";
  if (data?.enabled === true && data.remaining === 0) return "Sold out";
  return "Get ticket";
}

export function refundAllowed(data, now = Date.now()) {
  const order = data?.order;
  return (
    order?.status === "paid" &&
    !order.checkedInAt &&
    data.status !== "cancelled" &&
    now <= Date.parse(data.refundCutoffAt)
  );
}

export function ticketMoney(cents) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(Number(cents ?? 0) / 100);
}

export function ticketPriceCents(amount) {
  if (!/^\d+(?:\.\d{1,2})?$/u.test(amount)) return null;
  const cents = Math.round(Number(amount) * 100);
  return Number.isSafeInteger(cents) && cents >= 50 ? cents : null;
}

export function ticketFeeQuote(amount, polisRateBps) {
  const cents = ticketPriceCents(amount);
  if (cents === null) return null;
  const stripe = Math.round((cents * 290) / 10000) + 30;
  const polis = Math.round((cents * polisRateBps) / 10000);
  return { cents, stripe, polis, proceeds: cents - stripe - polis };
}

function cardLabel(order) {
  if (!order?.last4 || !/^\d{4}$/u.test(order.last4)) return "";
  const brands = {
    visa: "Visa",
    mastercard: "Mastercard",
    amex: "American Express",
    discover: "Discover",
  };
  return (brands[order.brand] || "Card") + " · " + order.last4;
}

function dateTime(value) {
  const parsed = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(parsed)
    ? new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
      }).format(parsed)
    : "";
}

export function renderTicketCheckout({
  state,
  event,
  escape,
  icon,
  disabled,
  eventPath,
}) {
  const data = state?.payload;
  const order = data?.order;
  const status = order?.status;
  const busy = state?.busy === true;
  const amount = ticketMoney(order?.amountCents ?? data?.amountCents);
  const issue = state?.error
    ? '<p class="event-ticket__notice" role="alert">' +
      escape(state.error) +
      "</p>"
    : "";
  const action = (
    kind,
    label,
    primary = true,
    isDisabled = busy,
    cardId = "",
  ) =>
    `<button type="button" class="shared-feed-chip${primary ? " shared-feed-chip--primary" : ""}" data-action="event-ticket-${kind}" data-event-id="${escape(event.eventId)}"${cardId ? ` data-wallet-card-id="${escape(cardId)}"` : ""}${disabled(isDisabled)}>${escape(label)}</button>`;
  const back = () =>
    `<button type="button" class="shared-feed-chip" data-action="navigate" data-route="${escape(eventPath)}">Back to event</button>`;
  const statusPanel = (title, caption, glyph) =>
    `<div class="event-ticket__status" role="status">${icon(glyph)}<h2>${escape(title)}</h2>${caption ? `<p>${escape(caption)}</p>` : ""}</div>`;
  const row = (label, value, total = false) =>
    `<div class="event-ticket__row${total ? " event-ticket__total" : ""}"><span>${escape(label)}</span><strong>${escape(value)}</strong></div>`;
  const brief = () =>
    `<div class="event-ticket__card"><strong>${escape(event.title)}</strong><small>${escape(dateTime(event.startAt))}</small></div>`;
  const wallet = () => {
    if (!state.wallet?.available) return "";
    const cards = state.wallet.cards || [];
    const selected = cards.find((card) => card.id === state.walletCardId);
    if (state.walletRemoving) {
      const removing = cards.find((card) => card.id === state.walletRemoving);
      if (removing)
        return `<section class="event-ticket__card"><h3>Remove card</h3><p>${escape(cardLabel(removing))}</p><small>Past receipts keep their card details.</small><div class="shared-card__actions">${action("wallet-remove-confirm", "Remove card")}${action("wallet-remove-cancel", "Keep card", false)}</div></section>`;
    }
    const choices = cards
      .map(
        (card) =>
          `<div class="event-ticket__row">${action("wallet-select", cardLabel(card), card.id === state.walletCardId, busy, card.id)}${action("wallet-remove", `Remove ${cardLabel(card)}`, false, busy, card.id)}</div>`,
      )
      .join("");
    return `<section class="event-ticket__card"><div class="event-ticket__row"><strong>Payment method</strong>${action("wallet-change", state.walletExpanded ? "Done" : "Change", false)}</div><span>${escape(selected ? cardLabel(selected) : "Pay with another card")}</span>${state.walletExpanded ? choices + `<div class="shared-card__actions">${action("wallet-select-one-time", "Pay with another card", false)}${action("wallet-setup", "Add a card to Polis", false)}</div><small>Cards you add to Polis can be used for tickets and subscriptions.</small>` : ""}</section>`;
  };

  let body;
  let actions;
  let title;
  if (!state?.loaded) {
    title = "Review ticket";
    body = statusPanel("Loading tickets…", "", "payments");
    actions = back();
  } else if (status === "paid" && state.confirmation) {
    title = "Payment confirmed";
    body = statusPanel("Ticket ready", event.title, "check") + brief();
    actions = action("view", "View ticket") + back();
  } else if (Object.hasOwn(statusLabels, status)) {
    const card = cardLabel(order);
    if (state.receipt) {
      title = "Receipt";
      body =
        `<div class="event-ticket__card"><strong>${escape(event.title)}</strong><small>${escape(event.hostDisplayName || "")} · Order ${escape(order.id)}</small>` +
        row("General admission · 1 ticket", amount) +
        row("Total paid · USD", amount, true) +
        (status === "refunded" ? row("Refund issued", amount) : "") +
        (card
          ? `<small>${status === "refunded" ? "Refunded to " : "Paid with "}${escape(card)}</small>`
          : "") +
        "</div>";
      actions = action("close-receipt", "Back to ticket") + back();
    } else {
      title = "Your ticket";
      const usable = status === "paid" && data.status !== "cancelled";
      const stateLabel =
        order.checkedInAt && usable ? "Checked in" : statusLabels[status];
      body =
        `<div class="event-ticket__card"><div class="event-ticket__row"><strong>General admission</strong><span>${escape(stateLabel)}</span></div><strong>${escape(event.title)}</strong><small>${escape(event.address || "")}</small>` +
        (usable && order.ticketCode && !order.checkedInAt
          ? `<div class="event-ticket__pass"><small>Show at check-in</small><strong>${escape(order.ticketCode)}</strong></div>`
          : !usable
            ? `<div class="event-ticket__pass"><strong>${status === "refund_pending" ? "Refund in progress" : "Ticket unavailable"}</strong></div>`
            : "") +
        "</div>";
      const cutoff = dateTime(data.refundCutoffAt);
      if (data.status === "cancelled") {
        body +=
          '<p class="event-ticket__notice">The organizer cancelled this event.</p>';
      } else if (
        cutoff &&
        status === "paid" &&
        !order.checkedInAt &&
        !refundAllowed(data)
      ) {
        body += `<p class="event-ticket__notice">Refund window closed ${escape(cutoff)}.</p>`;
      }
      if (state.refundConfirm && refundAllowed(data)) {
        body += `<div class="event-ticket__card"><strong>Refund ticket?</strong>${row(card ? "Refund to " + card : "Full refund", amount)}<small>Your ticket will be void as soon as you confirm.</small>${action("confirm-refund", "Refund " + amount)}${action("cancel-refund", "Keep ticket", false)}</div>`;
      }
      actions =
        action("receipt", "View receipt") +
        (refundAllowed(data) && !state.refundConfirm
          ? action("refund", "Refund ticket", false)
          : "") +
        (status === "refund_pending"
          ? action("check", "Check refund", false)
          : "") +
        back();
    }
  } else if (status === "pending") {
    title = "Find my ticket";
    body =
      statusPanel(
        "Confirming payment",
        "Your ticket opens once payment is confirmed.",
        "payments",
      ) + brief();
    actions =
      action("check", "Check payment") +
      (data.enabled && data.status !== "cancelled" && !data.salesClosed
        ? action("checkout", "Resume checkout", false)
        : "") +
      back();
  } else if (!data?.enabled) {
    title = "Checkout unavailable";
    body = statusPanel("Tickets are unavailable", "", "calendar");
    actions = (issue ? action("reload", "Retry") : "") + back();
  } else if (
    data.status === "cancelled" ||
    data.salesClosed ||
    data.remaining === 0
  ) {
    title = ticketAction(data);
    body = statusPanel(title, "", "calendar");
    actions = back();
  } else {
    title = "Review ticket";
    const cutoff = dateTime(data.refundCutoffAt);
    body =
      brief() +
      (status === "expired"
        ? statusPanel("Reservation expired", "No charge was made.", "calendar")
        : "") +
      '<div class="event-ticket__card">' +
      row("General admission · 1 ticket", amount) +
      row("Total · USD", amount, true) +
      "</div>" +
      wallet() +
      (cutoff
        ? `<p class="event-ticket__notice">Full refund until ${escape(cutoff)}.</p>`
        : "");
    actions = action("checkout", "Continue to Stripe") + back();
  }
  return `<article class="shared-event-panel event-ticket"><h2>${escape(title)}</h2>${issue}${body}<div class="shared-card__actions">${actions}</div></article>`;
}
