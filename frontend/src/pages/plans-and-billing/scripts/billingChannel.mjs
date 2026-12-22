function reviewOrigin(value) {
  try {
    const url = new URL(value);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    return (
      !url.username &&
      !url.password &&
      !url.hash &&
      !url.search &&
      ((local && ["https:", "http:"].includes(url.protocol)) ||
        (url.protocol === "https:" && url.hostname.endsWith(".test")))
    );
  } catch {
    return false;
  }
}

export function billingChannel({ apiBase, origin, review, retail }) {
  if (retail && !review && apiBase === "https://api.polisapp.io/prod" && origin === "https://polisapp.io") {
    return { mode: "retail", prefix: "/api/retail-digital/commerce" };
  }
  if (review && !retail && reviewOrigin(apiBase) && reviewOrigin(origin)) {
    return { mode: "review", prefix: "/api/commerce" };
  }
  return null;
}

export function acceptsPublishableKey(channel, value) {
  if (typeof value !== "string") return false;
  if (channel?.mode === "retail") return /^pk_live_[A-Za-z0-9]+$/u.test(value);
  return channel?.mode === "review" && /^pk_test_[A-Za-z0-9]+$/u.test(value);
}
