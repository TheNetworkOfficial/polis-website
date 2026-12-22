/** Format reserved credits or an estimate from the selected available credits. */
export function formatBoostCreditQuote(record, money) {
  const availableCredits =
    record.useAllowance === true &&
    Number.isSafeInteger(record.allowanceAvailableCents)
      ? Math.min(record.allowanceAvailableCents, record.maxTotalCents)
      : 0;
  const hasReservedCredits =
    Number.isSafeInteger(record.allowanceReservedCents) &&
    record.allowanceReservedCents > 0;
  const credits = hasReservedCredits
    ? record.allowanceReservedCents
    : availableCredits;
  if (
    !Number.isSafeInteger(credits) ||
    credits <= 0 ||
    credits > record.maxTotalCents
  ) {
    return "";
  }

  const credit = money.format(credits / 100);
  const onCard = money.format((record.maxTotalCents - credits) / 100);
  return hasReservedCredits
    ? `${credit} Boost credits reserved · Up to ${onCard} on this card`
    : `${credit} Boost credits available · Est. ${onCard} on card`;
}
