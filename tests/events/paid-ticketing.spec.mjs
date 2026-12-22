import assert from "node:assert/strict";
import test from "node:test";
import {
  readTicketReturn,
  ticketReturnLinks,
} from "../../frontend/src/pages/event-ticket-return/scripts/ticketReturnRoute.mjs";
import {
  refundAllowed,
  renderTicketCheckout,
  ticketAction,
  ticketFeeQuote,
  trustedTicketCheckoutUrl,
  trustedTicketPayoutUrl,
} from "../../frontend/src/pages/shared-feed/scripts/eventTicketCheckout.mjs";

const event = { eventId: "event-1", title: "Riverbend trail workshop" };
const payload = {
  enabled: true,
  remaining: 6,
  currency: "usd",
  amountCents: 2400,
  refundCutoffAt: new Date(Date.now() + 3600000).toISOString(),
};
const render = (state) =>
  renderTicketCheckout({
    state: { loaded: true, ...state },
    event,
    escape: (value) => String(value),
    icon: () => "",
    disabled: (value) => (value ? " disabled" : ""),
    eventPath: "/events/event-1",
  });

test("browser return keeps an opaque event route and ignores payment credentials and supplied redirects", () => {
  const route = readTicketReturn(
    "?result=success&eventId=event-1&orderId=order-2&session_id=cs_test_123&redirect=https://example.invalid/",
  );
  assert.deepEqual(route, { result: "success", eventId: "event-1" });
  assert.deepEqual(ticketReturnLinks(route, "myapp"), {
    appUrl: "myapp://auth/?path=%2Fevents%2Fevent-1%2Fpayment%3Freturning%3D1",
    browserPath: "/events/event-1/payment",
  });
  assert.equal(readTicketReturn("?result=success&eventId=..%2Foutside"), null);
  assert.equal(readTicketReturn("?result=paid&eventId=event-1"), null);
  assert.equal(ticketReturnLinks(route, "javascript").appUrl, null);
});

test("cancel and onboarding refresh routes take users back to their own event or event manager", () => {
  const cancel = readTicketReturn("?result=cancel&eventId=event-1");
  assert.equal(
    ticketReturnLinks(cancel, "myapp").browserPath,
    "/events/event-1",
  );
  const onboarding = readTicketReturn(
    "?result=onboarding-refresh&workspaceId=coalition%3Aworkspace-41",
  );
  assert.equal(readTicketReturn("", onboarding).result, "onboarding-refresh");
  assert.equal(
    ticketReturnLinks(onboarding, "myapp").browserPath,
    "/manage-events",
  );
});

test("a platform card return opens ticket review with only the opaque event reference", () => {
  const route = readTicketReturn(
    "?result=wallet-saved&eventId=event-41&setup_intent=seti_test_fixture&redirect=https://other.test",
  );
  assert.deepEqual(route, { result: "wallet-saved", eventId: "event-41" });
  assert.deepEqual(ticketReturnLinks(route, "myapp"), {
    appUrl:
      "myapp://auth/?path=%2Fevents%2Fevent-41%2Fpayment%3FwalletReturn%3D1",
    browserPath: "/events/event-41/payment?walletReturn=1",
  });
  assert.equal(
    ticketReturnLinks(
      readTicketReturn("?result=wallet-cancel&eventId=event-41"),
      "myapp",
    ).browserPath,
    "/events/event-41/payment",
  );
  assert.equal(
    readTicketReturn("?result=wallet-saved&eventId=%2Fsettings"),
    null,
  );
});

test("only known Stripe-hosted checkout and payout URL formats can leave Polis", () => {
  for (const path of ["/c/pay", "/c/setup", "/g/pay"]) {
    const valid = `https://checkout.stripe.com${path}/cs_test_A13#sample`;
    assert.equal(trustedTicketCheckoutUrl(valid), valid);
  }
  assert.equal(
    trustedTicketCheckoutUrl("https://checkout.stripe.com/g/setup/cs_test_A13"),
    "",
  );
  assert.equal(
    trustedTicketCheckoutUrl(
      "https://checkout.stripe.com.evil.test/g/pay/cs_test_A13",
    ),
    "",
  );
  assert.equal(
    trustedTicketCheckoutUrl("http://checkout.stripe.com/c/pay/cs_test_A13"),
    "",
  );
  assert.equal(
    trustedTicketCheckoutUrl(
      "https://checkout.stripe.com@other.test/c/pay/cs_test_A13",
    ),
    "",
  );
  assert.equal(
    trustedTicketCheckoutUrl(
      "https://checkout.stripe.com:544/c/pay/cs_test_A13",
    ),
    "",
  );
  assert.equal(
    trustedTicketCheckoutUrl("https://checkout.stripe.com/other"),
    "",
  );
  assert.equal(
    trustedTicketPayoutUrl("https://connect.stripe.com/setup/s/fixture"),
    "https://connect.stripe.com/setup/s/fixture",
  );
  assert.equal(
    trustedTicketPayoutUrl(
      "https://connect.stripe.com.evil.test/setup/s/fixture",
    ),
    "",
  );
});

test("checkout requires server eligibility and only a paid ticket displays a pass", () => {
  assert.match(render({ payload }), /Continue to Stripe/u);
  assert.doesNotMatch(
    render({ payload: { ...payload, enabled: false } }),
    /Continue to Stripe/u,
  );
  const pending = {
    ...payload,
    order: { status: "pending", ticketCode: "RB-20" },
  };
  assert.match(render({ payload: pending }), /Check payment/u);
  assert.doesNotMatch(render({ payload: pending }), /RB-20/u);
  const paid = {
    ...payload,
    order: {
      id: "o-1",
      status: "paid",
      ticketCode: "RB-20",
      brand: "visa",
      last4: "5556",
    },
  };
  assert.match(render({ payload: paid }), /RB-20/u);
  assert.match(
    render({ payload: paid, receipt: true }),
    /Paid with Visa · 5556/u,
  );
  assert.doesNotMatch(
    render({ payload: { ...paid, status: "cancelled" } }),
    /RB-20/u,
  );
});

test("ticket review shows only supported Polis cards and preserves one-time payment", () => {
  const cards = [{ id: "pm_fixture", brand: "visa", last4: "4242" }];
  const screen = render({
    payload,
    wallet: { available: true, cards },
    walletCardId: "pm_fixture",
    walletExpanded: true,
  });
  assert.match(screen, /Payment method/u);
  assert.match(screen, /Visa · 4242/u);
  assert.match(screen, /data-wallet-card-id="pm_fixture"/u);
  assert.match(screen, /Pay with another card/u);
  assert.match(screen, /Add a card to Polis/u);
  assert.match(screen, /Continue to Stripe/u);
  assert.doesNotMatch(
    render({ payload, wallet: { available: false, cards } }),
    /4242/u,
  );
  const remove = render({
    payload,
    wallet: { available: true, cards },
    walletRemoving: "pm_fixture",
  });
  assert.match(remove, /Keep card/u);
  assert.match(remove, /Past receipts keep their card details/u);
});

test("capacity, refund cutoff and check-in prevent unavailable actions", () => {
  assert.equal(ticketAction({ ...payload, remaining: 0 }), "Sold out");
  assert.equal(ticketAction({ ...payload, salesClosed: true }), "Sales closed");
  const paid = { ...payload, order: { status: "paid" } };
  assert.equal(refundAllowed(paid), true);
  assert.equal(
    refundAllowed(paid, Date.parse(payload.refundCutoffAt) + 1),
    false,
  );
  assert.equal(
    refundAllowed({
      ...paid,
      order: { ...paid.order, checkedInAt: "2027-11-06T15:30:00Z" },
    }),
    false,
  );
  assert.equal(refundAllowed({ ...paid, status: "cancelled" }), false);
});

test("organizer estimate uses cent rounding and keeps buyer price fixed across plans", () => {
  assert.deepEqual(ticketFeeQuote("24.00", 250), {
    cents: 2400,
    stripe: 100,
    polis: 60,
    proceeds: 2240,
  });
  assert.deepEqual(ticketFeeQuote("24.00", 150), {
    cents: 2400,
    stripe: 100,
    polis: 36,
    proceeds: 2264,
  });
  assert.equal(ticketFeeQuote("0.49", 250), null);
  assert.equal(ticketFeeQuote("24.003", 250), null);
});
