import assert from "node:assert/strict";
import test from "node:test";
import { formatBoostCreditQuote } from "../../frontend/src/pages/plans-and-billing/scripts/boostCreditQuote.mjs";

const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

test("only opted-in available credits lower the estimated card amount", () => {
  const record = {
    maxTotalCents: 200,
    allowanceAvailableCents: 100,
    allowanceReservedCents: 0,
  };
  assert.equal(formatBoostCreditQuote(record, money), "");
  assert.equal(
    formatBoostCreditQuote({ ...record, useAllowance: true }, money),
    "$1.00 Boost credits available · Est. $1.00 on card",
  );
  assert.equal(
    formatBoostCreditQuote(
      { ...record, useAllowance: true, allowanceAvailableCents: 300 },
      money,
    ),
    "$2.00 Boost credits available · Est. $0.00 on card",
  );
});

test("a reservation takes precedence over the available balance", () => {
  const record = {
    maxTotalCents: 200,
    useAllowance: true,
    allowanceAvailableCents: 300,
    allowanceReservedCents: 100,
  };
  assert.equal(
    formatBoostCreditQuote(record, money),
    "$1.00 Boost credits reserved · Up to $1.00 on this card",
  );
  assert.equal(
    formatBoostCreditQuote({ ...record, allowanceReservedCents: 201 }, money),
    "",
  );
});
