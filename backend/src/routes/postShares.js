const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { Resvg } = require("@resvg/resvg-js");

const router = express.Router();

const DEFAULT_ANDROID_PACKAGE = "com.luxcorp.polis";
const DEFAULT_BRAND_NAME = "Polis";
const SHARED_APP_ASSET_VERSION = encodeURIComponent(
  process.env.POLIS_WEB_ASSET_VERSION || "contact-book-ui-20260930",
);
const SOCIAL_CARD_WIDTH = 1200;
const SOCIAL_CARD_HEIGHT = 630;
const SOCIAL_CARD_FETCH_TIMEOUT_MS = 5000;
const SOCIAL_CARD_MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const candidateApplicationJsonParser = express.json({
  limit: "32kb",
  type: ["application/json", "application/*+json"],
});
const candidateApplicationStore = new Map();
const APP_SHELL_ROUTE_DEFINITIONS = [
  { routeKey: "auth", pattern: /^\/auth$/u, params: [], requiresAuth: false },
  {
    routeKey: "auth",
    pattern: /^\/auth\/signup\/email$/u,
    params: [],
    requiresAuth: false,
  },
  {
    routeKey: "auth",
    pattern: /^\/auth\/signup\/password$/u,
    params: [],
    requiresAuth: false,
  },
  {
    routeKey: "auth",
    pattern: /^\/auth\/confirm-code$/u,
    params: [],
    requiresAuth: false,
  },
  {
    routeKey: "auth",
    pattern: /^\/auth\/forgot-password$/u,
    params: [],
    requiresAuth: false,
  },
  {
    routeKey: "auth",
    pattern: /^\/auth\/forgot-password\/confirm$/u,
    params: [],
    requiresAuth: false,
  },
  {
    routeKey: "account-deletion-requested",
    pattern: /^\/account-deletion-requested$/u,
    params: [],
    requiresAuth: false,
  },
  {
    routeKey: "settings-section",
    pattern: /^\/social-return$/u,
    params: [],
    routeParams: { settingsPath: "connected-accounts" },
  },
  {
    routeKey: "settings-section",
    pattern: /^\/calendar-return$/u,
    params: [],
    routeParams: { settingsPath: "connected-accounts" },
  },
  {
    routeKey: "cta-invite",
    pattern: /^\/cta-invite$/u,
    params: [],
    requiresAuth: false,
  },
  {
    routeKey: "cta-invite",
    pattern: /^\/cta-invite\/([^/]+)$/u,
    params: ["token"],
    requiresAuth: false,
  },
  {
    routeKey: "public-petition-results",
    pattern: /^\/petitions\/results\/([^/]+)$/u,
    params: ["shareToken"],
    requiresAuth: false,
  },
  {
    routeKey: "public-petition",
    pattern: /^\/petitions\/([^/]+)$/u,
    params: ["publicSlug"],
    requiresAuth: false,
  },
  {
    routeKey: "post-analytics",
    pattern: /^\/posts\/([^/]+)\/analytics$/u,
    params: ["postId"],
  },
  {
    routeKey: "organization-workspace",
    pattern: /^\/workspace\/(coalition|candidate)\/([^/]+)(?:\/(.*))?$/u,
    params: [
      "organizationScopeType",
      "organizationScopeId",
      "organizationSection",
    ],
  },
  { routeKey: "feed", pattern: /^\/feed$/u, params: [] },
  { routeKey: "create", pattern: /^\/create$/u, params: [] },
  { routeKey: "discover", pattern: /^\/discover$/u, params: [] },
  { routeKey: "achievements", pattern: /^\/achievements$/u, params: [] },
  { routeKey: "search", pattern: /^\/search$/u, params: [] },
  { routeKey: "search-results", pattern: /^\/search\/results$/u, params: [] },
  { routeKey: "candidates", pattern: /^\/candidates$/u, params: [] },
  {
    routeKey: "election-day",
    pattern: /^\/election-day$/u,
    params: [],
    requiresAuth: false,
  },
  {
    routeKey: "congressional-report-card",
    pattern: /^\/officials\/congressional-report-card$/u,
    params: [],
  },
  {
    routeKey: "official-report-card",
    pattern: /^\/officials\/([^/]+)\/report-card$/u,
    params: ["officialId"],
  },
  {
    routeKey: "official-detail",
    pattern: /^\/officials\/([^/]+)$/u,
    params: ["officialId"],
  },
  {
    routeKey: "auto-candidate-detail",
    pattern: /^\/auto-candidates\/([^/]+)$/u,
    params: ["entityId"],
  },
  {
    routeKey: "candidate-edit",
    pattern: /^\/candidates\/([^/]+)\/edit$/u,
    params: ["candidateId"],
  },
  {
    routeKey: "candidate-edit",
    pattern: /^\/settings\/candidate-edit$/u,
    params: [],
  },
  {
    routeKey: "candidate-detail",
    pattern: /^\/candidates\/([^/]+)$/u,
    params: ["candidateId"],
  },
  {
    routeKey: "candidate-dashboard-section",
    pattern: /^\/candidate-dashboard\/([^/]+)\/([^/]+)$/u,
    params: ["candidateId", "section"],
  },
  {
    routeKey: "candidate-dashboard-detail",
    pattern: /^\/candidate-dashboard\/([^/]+)$/u,
    params: ["candidateId"],
  },
  {
    routeKey: "candidate-dashboard",
    pattern: /^\/candidate-dashboard$/u,
    params: [],
  },
  {
    routeKey: "candidate-voter-map-section",
    pattern: /^\/candidate\/voter-map\/(.+)$/u,
    params: ["voterMapSection"],
  },
  {
    routeKey: "candidate-voter-map",
    pattern: /^\/candidate\/voter-map$/u,
    params: [],
  },
  {
    routeKey: "coalition-start",
    pattern: /^\/coalitions\/start$/u,
    params: [],
  },
  {
    routeKey: "coalition-join",
    pattern: /^\/coalitions\/join$/u,
    params: [],
  },
  {
    routeKey: "public-coalition-profile",
    pattern: /^\/coalitions\/([^/]+)\/profile$/u,
    params: ["coalitionId"],
    requiresAuth: false,
  },
  {
    routeKey: "coalition-section",
    pattern: /^\/coalitions\/([^/]+)\/(.+)$/u,
    params: ["coalitionId", "section"],
  },
  {
    routeKey: "coalition-detail",
    pattern: /^\/coalitions\/([^/]+)$/u,
    params: ["coalitionId"],
  },
  { routeKey: "coalitions", pattern: /^\/coalitions$/u, params: [] },
  {
    routeKey: "mission-detail",
    pattern: /^\/missions\/([^/]+)$/u,
    params: ["missionId"],
  },
  { routeKey: "missions", pattern: /^\/missions$/u, params: [] },
  { routeKey: "topics", pattern: /^\/topics$/u, params: [] },
  {
    routeKey: "onboarding-topics",
    pattern: /^\/onboarding\/topics$/u,
    params: [],
  },
  {
    routeKey: "policy-question-detail",
    pattern: /^\/questions\/([^/]+)$/u,
    params: ["questionId"],
  },
  { routeKey: "policy-questions", pattern: /^\/questions$/u, params: [] },
  { routeKey: "events", pattern: /^\/events$/u, params: [] },
  {
    routeKey: "event-detail",
    pattern: /^\/events\/([^/]+)$/u,
    params: ["eventId"],
  },
  {
    routeKey: "event-signup",
    pattern: /^\/events\/([^/]+)\/signup$/u,
    params: ["eventId"],
  },
  {
    routeKey: "event-payment",
    pattern: /^\/events\/([^/]+)\/payment$/u,
    params: ["eventId"],
  },
  { routeKey: "manage-events", pattern: /^\/manage-events$/u, params: [] },
  {
    routeKey: "manage-events-new",
    pattern: /^\/manage-events\/new$/u,
    params: [],
  },
  {
    routeKey: "manage-events-edit",
    pattern: /^\/manage-events\/([^/]+)\/edit$/u,
    params: ["eventId"],
  },
  { routeKey: "profile-self", pattern: /^\/profile$/u, params: [] },
  {
    routeKey: "profile-edit",
    pattern: /^\/profile\/edit$/u,
    params: [],
  },
  {
    routeKey: "profile-connections",
    pattern: /^\/profile\/connections$/u,
    params: [],
  },
  {
    routeKey: "profile-notifications",
    pattern: /^\/profile\/notifications$/u,
    params: [],
  },
  {
    routeKey: "profile-user",
    pattern: /^\/profile\/([^/]+)$/u,
    params: ["userId"],
  },
  { routeKey: "settings", pattern: /^\/settings$/u, params: [] },
  {
    routeKey: "settings-section",
    pattern: /^\/settings\/connected-accounts\/social-return$/u,
    params: [],
    routeParams: { settingsPath: "connected-accounts" },
  },
  {
    routeKey: "settings-section",
    pattern: /^\/settings\/(.+)$/u,
    params: ["settingsPath"],
  },
  {
    routeKey: "onboarding-profile",
    pattern: /^\/onboarding\/profile$/u,
    params: [],
  },
  {
    routeKey: "onboarding-photo",
    pattern: /^\/onboarding\/photo$/u,
    params: [],
  },
  {
    routeKey: "onboarding-location",
    pattern: /^\/onboarding\/location$/u,
    params: [],
  },
  {
    routeKey: "onboarding-address",
    pattern: /^\/onboarding\/address$/u,
    params: [],
  },
  { routeKey: "messages-root", pattern: /^\/messages$/u, params: [] },
  {
    routeKey: "messages-wildcard",
    pattern: /^\/messages\/(.+)$/u,
    params: ["messagePath"],
  },
  { routeKey: "admin", pattern: /^\/admin$/u, params: [] },
  {
    routeKey: "admin-section",
    pattern: /^\/admin\/(.+)$/u,
    params: ["adminPath"],
  },
];

function normalizeString(value) {
  if (value === undefined || value === null) {
    return "";
  }
  return String(value).trim();
}

function normalizeBaseUrl(value) {
  const normalized = normalizeString(value);
  if (!normalized) {
    return "";
  }
  return normalized.endsWith("/") ? normalized.slice(0, -1) : normalized;
}

function splitEnvList(value) {
  return normalizeString(value)
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function requestOrigin(req) {
  const configured = normalizeBaseUrl(process.env.PUBLIC_WEB_BASE_URL);
  if (configured) {
    return configured;
  }
  const forwardedProto = normalizeString(req.headers["x-forwarded-proto"]);
  const protocol = forwardedProto || req.protocol || "https";
  return `${protocol}://${req.get("host")}`;
}

function resolveStoreUrls() {
  const iosStoreUrl = normalizeString(process.env.IOS_APP_STORE_URL);
  const iosStoreId = normalizeString(process.env.IOS_APP_STORE_ID);
  const androidPackage =
    normalizeString(process.env.ANDROID_APP_PACKAGE) || DEFAULT_ANDROID_PACKAGE;
  const androidStoreUrl = normalizeString(process.env.ANDROID_APP_STORE_URL);
  return {
    ios:
      iosStoreUrl ||
      (iosStoreId
        ? `https://apps.apple.com/us/app/id${encodeURIComponent(iosStoreId)}`
        : ""),
    android:
      androidStoreUrl ||
      `https://play.google.com/store/apps/details?id=${encodeURIComponent(androidPackage)}`,
  };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function escapeAttribute(value) {
  return escapeHtml(value);
}

function escapeXml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function trimToLength(value, maxLength) {
  const normalized = normalizeString(value);
  if (!normalized) {
    return "";
  }
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

function initialsFromName(value) {
  const normalized = normalizeString(value);
  if (!normalized) {
    return "P";
  }
  const initials = normalized
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.slice(0, 1).toUpperCase())
    .join("");
  return initials || normalized.slice(0, 1).toUpperCase();
}

function wrapSvgText(value, { maxCharsPerLine = 32, maxLines = 3 } = {}) {
  const normalized = trimToLength(value, maxCharsPerLine * maxLines + 24);
  if (!normalized) {
    return [];
  }
  const words = normalized.split(/\s+/).filter(Boolean);
  const lines = [];
  let current = "";
  while (words.length > 0 && lines.length < maxLines) {
    const word = words.shift();
    if (!word) {
      continue;
    }
    if (lines.length === maxLines - 1) {
      const remainder = [current, word, ...words].filter(Boolean).join(" ");
      if (remainder) {
        lines.push(trimToLength(remainder, maxCharsPerLine));
      }
      return lines;
    }
    const proposal = current ? `${current} ${word}` : word;
    if (proposal.length <= maxCharsPerLine || !current) {
      current = proposal;
      continue;
    }
    lines.push(current);
    current = word;
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

function buildSocialCardImageUrl(req, postId) {
  const origin = requestOrigin(req);
  if (!origin || !postId) {
    return "";
  }
  return `${origin}/posts/${encodeURIComponent(postId)}/social-card.png`;
}

async function fetchImageDataUri(url) {
  const normalized = normalizeString(url);
  if (!normalized) {
    return "";
  }
  try {
    const response = await fetch(normalized, {
      signal: AbortSignal.timeout(SOCIAL_CARD_FETCH_TIMEOUT_MS),
      headers: {
        Accept: "image/png,image/jpeg,image/webp,image/*;q=0.8",
      },
    });
    if (!response.ok) {
      return "";
    }
    const contentType =
      normalizeString(response.headers.get("content-type")) || "image/png";
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > SOCIAL_CARD_MAX_IMAGE_BYTES) {
      return "";
    }
    return `data:${contentType};base64,${bytes.toString("base64")}`;
  } catch {
    return "";
  }
}

async function buildSocialCardAssets(shareCard) {
  const [mediaImage, authorAvatar] = await Promise.all([
    fetchImageDataUri(shareCard?.previewMediaThumbnail),
    fetchImageDataUri(shareCard?.authorAvatarUrl),
  ]);
  return { mediaImage, authorAvatar };
}

function renderSocialCardSvg({
  shareCard,
  mediaImage = "",
  authorAvatar = "",
}) {
  const brandName =
    trimToLength(shareCard?.brandName, 30) || DEFAULT_BRAND_NAME;
  const title =
    trimToLength(shareCard?.previewTitle, 120) || `${brandName} post`;
  const description =
    trimToLength(shareCard?.previewText, 220) ||
    `Open this post in ${brandName}.`;
  const authorDisplayName =
    trimToLength(shareCard?.authorDisplayName, 48) || "Post author";
  const authorUsername = trimToLength(shareCard?.authorUsername, 32);
  const mediaType = trimToLength(shareCard?.mediaType, 16) || "post";
  const titleLines = wrapSvgText(title, { maxCharsPerLine: 42, maxLines: 2 });
  const descriptionLines = wrapSvgText(description, {
    maxCharsPerLine: 48,
    maxLines: 2,
  });
  const initials = initialsFromName(authorDisplayName);
  const avatarMarkup = authorAvatar
    ? `<image href="${authorAvatar}" x="64" y="526" width="56" height="56" preserveAspectRatio="xMidYMid slice" clip-path="url(#avatarClip)" />`
    : `<rect x="64" y="526" width="56" height="56" rx="16" fill="#EAF2FC" />
       <text x="92" y="563" text-anchor="middle" font-family="Roboto, Arial, Helvetica, sans-serif" font-size="24" font-weight="800" fill="#123B74">${escapeXml(initials)}</text>`;
  const mediaMarkup = mediaImage
    ? `<image href="${mediaImage}" x="0" y="0" width="${SOCIAL_CARD_WIDTH}" height="${SOCIAL_CARD_HEIGHT}" preserveAspectRatio="xMidYMid slice" />`
    : `<rect width="${SOCIAL_CARD_WIDTH}" height="${SOCIAL_CARD_HEIGHT}" fill="url(#fallbackBg)" />`;
  const titleMarkup = titleLines
    .map(
      (line, index) =>
        `<tspan x="64" dy="${index === 0 ? 0 : 52}">${escapeXml(line)}</tspan>`,
    )
    .join("");
  const descriptionMarkup = descriptionLines
    .map(
      (line, index) =>
        `<tspan x="64" dy="${index === 0 ? 0 : 30}">${escapeXml(line)}</tspan>`,
    )
    .join("");
  const usernameMarkup = authorUsername
    ? `<text x="130" y="560" font-family="Roboto, Arial, Helvetica, sans-serif" font-size="24" font-weight="500" fill="#A7B5C8">@${escapeXml(authorUsername)}</text>`
    : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SOCIAL_CARD_WIDTH}" height="${SOCIAL_CARD_HEIGHT}" viewBox="0 0 ${SOCIAL_CARD_WIDTH} ${SOCIAL_CARD_HEIGHT}">
    <defs>
      <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="rgba(10,19,31,0.08)" />
        <stop offset="48%" stop-color="rgba(10,19,31,0.18)" />
        <stop offset="100%" stop-color="rgba(10,19,31,0.92)" />
      </linearGradient>
      <linearGradient id="fallbackBg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#081020" />
        <stop offset="55%" stop-color="#172746" />
        <stop offset="100%" stop-color="#123B74" />
      </linearGradient>
      <clipPath id="avatarClip">
        <rect x="64" y="526" width="56" height="56" rx="18" />
      </clipPath>
    </defs>
    ${mediaMarkup}
    <rect width="${SOCIAL_CARD_WIDTH}" height="${SOCIAL_CARD_HEIGHT}" fill="url(#fade)" />
    <rect x="48" y="48" width="130" height="38" rx="19" fill="#DCEBFF" />
    <text x="113" y="73" text-anchor="middle" font-family="Roboto, Arial, Helvetica, sans-serif" font-size="18" font-weight="800" fill="#123B74">${escapeXml(brandName.toUpperCase())}</text>
    <rect x="1022" y="48" width="130" height="38" rx="19" fill="rgba(9,20,32,0.62)" />
    <text x="1087" y="73" text-anchor="middle" font-family="Roboto, Arial, Helvetica, sans-serif" font-size="18" font-weight="800" fill="#FFFFFF">${escapeXml(mediaType.toUpperCase())}</text>
    <text x="64" y="336" font-family="Roboto, Arial, Helvetica, sans-serif" font-size="42" font-weight="800" fill="#FFFFFF">${titleMarkup}</text>
    <text x="64" y="468" font-family="Roboto, Arial, Helvetica, sans-serif" font-size="24" font-weight="500" fill="#A7B5C8">${descriptionMarkup}</text>
    ${avatarMarkup}
    <text x="130" y="540" font-family="Roboto, Arial, Helvetica, sans-serif" font-size="28" font-weight="800" fill="#FFFFFF">${escapeXml(authorDisplayName)}</text>
    ${usernameMarkup}
  </svg>`;
}

async function renderSocialCardPng(shareCard) {
  const assets = await buildSocialCardAssets(shareCard);
  const svg = renderSocialCardSvg({
    shareCard,
    mediaImage: assets.mediaImage,
    authorAvatar: assets.authorAvatar,
  });
  const resvg = new Resvg(svg, {
    fitTo: {
      mode: "width",
      value: SOCIAL_CARD_WIDTH,
    },
  });
  return resvg.render().asPng();
}

function buildShareCardEndpoint(postId) {
  const baseUrl = normalizeBaseUrl(process.env.VIDEO_BACKEND_BASE_URL);
  if (!baseUrl) {
    return "";
  }
  return `${baseUrl}/api/posts/${encodeURIComponent(postId)}/share-card`;
}

async function fetchShareCard(postId) {
  const endpoint = buildShareCardEndpoint(postId);
  if (!endpoint) {
    return {
      ok: false,
      statusCode: 500,
      error: "VIDEO_BACKEND_BASE_URL missing",
    };
  }

  try {
    const response = await fetch(endpoint, {
      headers: { Accept: "application/json" },
    });
    const payload = await response.json().catch(() => ({}));
    return {
      ok: response.ok,
      statusCode: response.status,
      payload,
    };
  } catch (error) {
    return {
      ok: false,
      statusCode: 502,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function buildPublicPetitionEndpoint(publicSlug) {
  const baseUrl = normalizeBaseUrl(process.env.VIDEO_BACKEND_BASE_URL);
  const slug = normalizeString(publicSlug);
  if (!baseUrl || !slug) {
    return "";
  }
  return `${baseUrl}/api/petitions/${encodeURIComponent(slug)}`;
}

function buildPublicPetitionResultsEndpoint(shareToken) {
  const baseUrl = normalizeBaseUrl(process.env.VIDEO_BACKEND_BASE_URL);
  const token = normalizeString(shareToken);
  if (!baseUrl || !token) {
    return "";
  }
  return `${baseUrl}/api/petitions/results/${encodeURIComponent(token)}`;
}

async function fetchPublicJson(endpoint) {
  const normalizedEndpoint = normalizeString(endpoint);
  if (!normalizedEndpoint) {
    return {
      ok: false,
      statusCode: 500,
      error: "VIDEO_BACKEND_BASE_URL missing",
    };
  }
  try {
    const response = await fetch(normalizedEndpoint, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(SOCIAL_CARD_FETCH_TIMEOUT_MS),
    });
    const payload = await response.json().catch(() => ({}));
    return {
      ok: response.ok,
      statusCode: response.status,
      payload,
    };
  } catch (error) {
    return {
      ok: false,
      statusCode: 502,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function normalizePublicPetitionPayload(payload = {}) {
  const source =
    payload.petition && typeof payload.petition === "object"
      ? payload.petition
      : payload.item && typeof payload.item === "object"
        ? payload.item
        : payload;
  return {
    petitionId: normalizeString(source.petitionId || source.id),
    title: normalizeString(source.title) || "Petition",
    bodyText: normalizeString(source.bodyText || source.description),
    publicSlug: normalizeString(source.publicSlug),
    coverImageUrl: normalizeString(source.coverImageUrl),
  };
}

async function fetchPublicPetition(publicSlug) {
  const result = await fetchPublicJson(buildPublicPetitionEndpoint(publicSlug));
  return result.ok ? normalizePublicPetitionPayload(result.payload) : null;
}

async function fetchPublicPetitionResults(shareToken) {
  const result = await fetchPublicJson(
    buildPublicPetitionResultsEndpoint(shareToken),
  );
  return result.ok ? normalizePublicPetitionPayload(result.payload) : null;
}

let cachedPolisLogoDataUri = "";

function readPolisLogoDataUri() {
  if (cachedPolisLogoDataUri) {
    return cachedPolisLogoDataUri;
  }
  const candidates = [
    path.resolve(__dirname, "../../../frontend/dist/assets/Polis.png"),
    path.resolve(__dirname, "../../../frontend/dist/Polis.png"),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        cachedPolisLogoDataUri = `data:image/png;base64,${fs
          .readFileSync(candidate)
          .toString("base64")}`;
        return cachedPolisLogoDataUri;
      }
    } catch {
      // Continue to the text fallback if the logo cannot be read.
    }
  }
  return "";
}

function renderPetitionSocialCardSvg({ petition, coverImage = "" }) {
  const title = trimToLength(petition?.title, 110) || "Petition";
  const brandName = DEFAULT_BRAND_NAME;
  const titleLines = wrapSvgText(title, { maxCharsPerLine: 42, maxLines: 2 });
  const titleMarkup = titleLines
    .map(
      (line, index) =>
        `<tspan x="64" dy="${index === 0 ? 0 : 52}">${escapeXml(line)}</tspan>`,
    )
    .join("");
  const coverMarkup = coverImage
    ? `<image href="${coverImage}" x="0" y="0" width="${SOCIAL_CARD_WIDTH}" height="${SOCIAL_CARD_HEIGHT}" preserveAspectRatio="xMidYMid slice" />`
    : `<rect width="${SOCIAL_CARD_WIDTH}" height="${SOCIAL_CARD_HEIGHT}" fill="url(#fallbackBg)" />`;
  const logoDataUri = readPolisLogoDataUri();
  const logoMarkup = logoDataUri
    ? `<image href="${logoDataUri}" x="1052" y="486" width="84" height="84" preserveAspectRatio="xMidYMid meet" />`
    : `<text x="1094" y="537" text-anchor="middle" font-family="Roboto, Arial, Helvetica, sans-serif" font-size="22" font-weight="900" fill="#123B74">${escapeXml(brandName.toUpperCase())}</text>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SOCIAL_CARD_WIDTH}" height="${SOCIAL_CARD_HEIGHT}" viewBox="0 0 ${SOCIAL_CARD_WIDTH} ${SOCIAL_CARD_HEIGHT}">
    <defs>
      <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="rgba(10,19,31,0.04)" />
        <stop offset="48%" stop-color="rgba(10,19,31,0.08)" />
        <stop offset="100%" stop-color="rgba(10,19,31,0.76)" />
      </linearGradient>
      <linearGradient id="fallbackBg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#081020" />
        <stop offset="55%" stop-color="#172746" />
        <stop offset="100%" stop-color="#123B74" />
      </linearGradient>
    </defs>
    ${coverMarkup}
    <rect width="${SOCIAL_CARD_WIDTH}" height="${SOCIAL_CARD_HEIGHT}" fill="url(#fade)" />
    <text x="64" y="444" font-family="Roboto, Arial, Helvetica, sans-serif" font-size="46" font-weight="850" fill="#FFFFFF">${titleMarkup}</text>
    <rect x="1028" y="462" width="132" height="132" rx="30" fill="rgba(255,255,255,0.9)" />
    ${logoMarkup}
  </svg>`;
}

async function renderPetitionSocialCardPng(petition) {
  const coverImage = await fetchImageDataUri(petition?.coverImageUrl);
  const svg = renderPetitionSocialCardSvg({ petition, coverImage });
  const resvg = new Resvg(svg, {
    fitTo: {
      mode: "width",
      value: SOCIAL_CARD_WIDTH,
    },
  });
  return resvg.render().asPng();
}

function buildPetitionSocialCardImageUrl(req, routeMatch, petition) {
  const origin = requestOrigin(req);
  if (!origin) {
    return "";
  }
  const slug =
    normalizeString(petition?.publicSlug) ||
    normalizeString(routeMatch?.routeParams?.publicSlug);
  if (slug) {
    return `${origin}/petitions/${encodeURIComponent(slug)}/social-card.png`;
  }
  const shareToken = normalizeString(routeMatch?.routeParams?.shareToken);
  if (shareToken) {
    return `${origin}/petitions/results/${encodeURIComponent(
      shareToken,
    )}/social-card.png`;
  }
  return "";
}

function serializeForInlineScript(value) {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026");
}

function resolveAppUrlScheme() {
  return (
    normalizeString(
      process.env.MOBILE_APP_URL_SCHEME ||
        process.env.APP_URL_SCHEME ||
        process.env.STRIPE_RETURN_URL_SCHEME,
    ) || "myapp"
  );
}

function buildAppOpenUrl(postId, commentId = "") {
  const normalizedPostId = normalizeString(postId);
  const scheme = resolveAppUrlScheme();
  if (!normalizedPostId || !scheme) {
    return "";
  }
  const path = `/posts/${encodeURIComponent(normalizedPostId)}`;
  const commentQuery = normalizeString(commentId)
    ? `?commentId=${encodeURIComponent(normalizeString(commentId))}`
    : "";
  return `${scheme}://auth/?path=${encodeURIComponent(`${path}${commentQuery}`)}`;
}

/**
 * Match a request pathname against the authenticated web app route set so the
 * backend can serve one shell for deep links and hard refreshes.
 */
function matchAppShellRoute(pathname) {
  const normalizedPath = normalizeString(pathname) || "/";
  for (const definition of APP_SHELL_ROUTE_DEFINITIONS) {
    const match = definition.pattern.exec(normalizedPath);
    if (!match) {
      continue;
    }
    const routeParams =
      definition.routeParams && typeof definition.routeParams === "object"
        ? { ...definition.routeParams }
        : {};
    definition.params.forEach((paramName, index) => {
      routeParams[paramName] = normalizeString(match[index + 1]);
    });
    return {
      routeKey: definition.routeKey,
      routePath: normalizedPath,
      routeParams,
      requiresAuth: definition.requiresAuth !== false,
    };
  }
  return null;
}

function getSharedRuntimeBase(req, { requestUrl, canonicalUrl } = {}) {
  const resolvedRequestUrl =
    normalizeString(requestUrl) || `${requestOrigin(req)}${req.originalUrl}`;
  const resolvedCanonicalUrl =
    normalizeString(canonicalUrl) || resolvedRequestUrl;
  const publicWebBaseUrl =
    normalizeBaseUrl(process.env.PUBLIC_WEB_BASE_URL) || requestOrigin(req);
  const storeUrls = resolveStoreUrls();

  return {
    brandName: DEFAULT_BRAND_NAME,
    requestUrl: resolvedRequestUrl,
    canonicalUrl: resolvedCanonicalUrl,
    publicWebBaseUrl,
    apiBaseUrl: normalizeBaseUrl(process.env.VIDEO_BACKEND_BASE_URL),
    appUrlScheme: resolveAppUrlScheme(),
    iosStoreUrl: storeUrls.ios,
    androidStoreUrl: storeUrls.android,
    auth: {
      region: normalizeString(process.env.COGNITO_REGION),
      clientId: normalizeString(process.env.COGNITO_APP_CLIENT_ID),
      domain: normalizeString(process.env.COGNITO_DOMAIN),
      scopes: normalizeString(process.env.COGNITO_SCOPES),
      enablePasswordFlow: normalizeString(
        process.env.COGNITO_ENABLE_PASSWORD_FLOW,
      ),
      supportedIdentityProviders:
        normalizeString(process.env.COGNITO_SUPPORTED_IDENTITY_PROVIDERS) ||
        "COGNITO",
      redirectUri:
        normalizeString(process.env.COGNITO_REDIRECT_URI) || resolvedRequestUrl,
    },
    map: {
      styleUrl: normalizeString(process.env.VOTER_MAP_STYLE_URL),
      maptilerApiKey: normalizeString(process.env.MAPTILER_API_KEY),
    },
    messaging: {
      wsUrl:
        normalizeString(process.env.MESSAGING_WS_URL) ||
        normalizeString(process.env.MESSAGING_GATEWAY_URL),
    },
  };
}

function buildWebRuntimeConfig(req, options = {}) {
  const routePath =
    normalizeString(options.routePath) || normalizeString(req.path) || "/";
  const routeMatch = matchAppShellRoute(routePath);
  const routeParams =
    options.routeParams && typeof options.routeParams === "object"
      ? options.routeParams
      : routeMatch?.routeParams || {};
  const shareContext =
    options.shareContext && typeof options.shareContext === "object"
      ? options.shareContext
      : null;

  return {
    ...getSharedRuntimeBase(req, {
      requestUrl: options.requestUrl,
      canonicalUrl: options.canonicalUrl,
    }),
    route: routePath,
    routeKey:
      normalizeString(options.routeKey) ||
      normalizeString(routeMatch?.routeKey),
    routeParams,
    requiresAuth: options.requiresAuth === true,
    shareContext,
  };
}

function renderUnavailablePage({ title, subtitle, statusCode }) {
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)}</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;600;700;800&display=swap" />
    <style>
      :root {
        color-scheme: dark light;
        --bg: #081020;
        --surface: #111d34;
        --line: #30537f;
        --primary: #5ea1ff;
        --accent: #e7b94f;
        --ink: #f5f8ff;
        --muted: #a7b5c8;
        --shadow: 0 20px 56px rgba(0, 0, 0, 0.32);
      }
      @media (prefers-color-scheme: light) {
        :root {
          --bg: #f5f8fd;
          --surface: #ffffff;
          --line: #c6d7ea;
          --primary: #1d67b8;
          --accent: #b07808;
          --ink: #101828;
          --muted: #475467;
          --shadow: 0 20px 56px rgba(16, 24, 40, 0.16);
        }
      }
      *,
      *::before,
      *::after {
        box-sizing: border-box;
      }
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        background:
          radial-gradient(circle at top left, color-mix(in srgb, var(--primary) 14%, transparent), transparent 30rem),
          radial-gradient(circle at top right, color-mix(in srgb, var(--accent) 7%, transparent), transparent 24rem),
          var(--bg);
        color: var(--ink);
        font-family: Roboto, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      main {
        width: min(92vw, 540px);
        padding: 30px;
        border-radius: 24px;
        border: 1px solid var(--line);
        background: var(--surface);
        box-shadow: var(--shadow);
      }
      p {
        margin: 0;
        color: var(--muted);
        line-height: 1.65;
      }
      h1 {
        margin: 12px 0 10px;
        font-size: clamp(2rem, 5vw, 2.8rem);
        line-height: 1.02;
      }
      .eyebrow {
        color: var(--primary);
        font-size: 0.78rem;
        font-weight: 700;
        letter-spacing: 0.12em;
        text-transform: uppercase;
      }
      .status {
        margin-top: 18px;
        font-size: 0.9rem;
      }
    </style>
  </head>
  <body>
    <main>
      <div class="eyebrow">Polis post</div>
      <h1>${escapeHtml(title)}</h1>
      <p>${escapeHtml(subtitle)}</p>
      <p class="status">Status: ${escapeHtml(String(statusCode))}</p>
    </main>
  </body>
</html>`;
}

function renderWebShellPage({
  pageTitle,
  description,
  canonicalUrl,
  metaImage = "",
  brandName = DEFAULT_BRAND_NAME,
  runtimeConfig,
  eyebrow = DEFAULT_BRAND_NAME,
  headline,
  supportingCopy,
  primaryAction = "",
  secondaryActions = "",
  extraMeta = "",
}) {
  const safeTitle = normalizeString(pageTitle) || brandName;
  const safeDescription =
    normalizeString(description) || `Open ${brandName} on the web.`;
  const safeHeadline = normalizeString(headline) || safeTitle;
  const safeSupportingCopy = normalizeString(supportingCopy) || safeDescription;
  const inlineConfig = serializeForInlineScript(runtimeConfig || {});

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(safeTitle)}</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;600;700;800&display=swap" />
    <meta name="description" content="${escapeAttribute(safeDescription)}" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="${escapeAttribute(canonicalUrl)}" />
    <meta property="og:title" content="${escapeAttribute(safeTitle)}" />
    <meta property="og:description" content="${escapeAttribute(safeDescription)}" />
    ${
      metaImage
        ? `<meta property="og:image" content="${escapeAttribute(metaImage)}" />
    <meta property="og:image:secure_url" content="${escapeAttribute(metaImage)}" />
    <meta property="og:image:width" content="${String(SOCIAL_CARD_WIDTH)}" />
    <meta property="og:image:height" content="${String(SOCIAL_CARD_HEIGHT)}" />
    <meta name="twitter:image" content="${escapeAttribute(metaImage)}" />`
        : ""
    }
    <meta property="og:site_name" content="${escapeAttribute(brandName)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeAttribute(safeTitle)}" />
    <meta name="twitter:description" content="${escapeAttribute(safeDescription)}" />
    <link rel="canonical" href="${escapeAttribute(canonicalUrl)}" />
    <link rel="icon" type="image/png" href="/Polis.png" />
    <link rel="stylesheet" href="/css/shared-feed.css?v=${SHARED_APP_ASSET_VERSION}" />
    ${extraMeta}
    <style>
      :root {
        color-scheme: dark light;
        --bg: #081020;
        --surface: #111d34;
        --raised: #172746;
        --line: #30537f;
        --primary: #5ea1ff;
        --primary-strong: #2d78d8;
        --on-primary: #101828;
        --accent: #e7b94f;
        --ink: #f5f8ff;
        --muted: #a7b5c8;
        --shadow: 0 20px 56px rgba(0, 0, 0, 0.32);
      }
      @media (prefers-color-scheme: light) {
        :root {
          --bg: #f5f8fd;
          --surface: #ffffff;
          --raised: #eaf2fc;
          --line: #c6d7ea;
          --primary: #1d67b8;
          --primary-strong: #123b74;
          --on-primary: #ffffff;
          --accent: #b07808;
          --ink: #101828;
          --muted: #475467;
          --shadow: 0 20px 56px rgba(16, 24, 40, 0.16);
        }
      }
      body {
        margin: 0;
        min-height: 100vh;
        background:
          radial-gradient(circle at 14% 12%, color-mix(in srgb, var(--primary) 14%, transparent), transparent 30rem),
          radial-gradient(circle at 84% 20%, color-mix(in srgb, var(--accent) 7%, transparent), transparent 24rem),
          var(--bg);
        color: var(--ink);
        font-family: Roboto, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      #shared-feed-app {
        min-height: 100vh;
      }
      .shared-feed-shell-fallback {
        min-height: 100vh;
        display: grid;
        place-items: center;
        padding: 28px;
      }
      .shared-feed-shell-fallback__card {
        width: min(92vw, 560px);
        padding: 30px;
        border-radius: 24px;
        background: var(--surface);
        border: 1px solid var(--line);
        box-shadow: var(--shadow);
      }
      .shared-feed-shell-fallback__eyebrow {
        margin: 0 0 10px;
        color: var(--primary);
        font-size: 0.8rem;
        font-weight: 700;
        letter-spacing: 0.12em;
        text-transform: uppercase;
      }
      .shared-feed-shell-fallback__card h1 {
        margin: 0;
        font-size: clamp(2rem, 5vw, 3rem);
        line-height: 0.96;
      }
      .shared-feed-shell-fallback__card p {
        margin: 14px 0 0;
        color: var(--muted);
        line-height: 1.65;
      }
      .shared-feed-shell-fallback__actions {
        margin-top: 20px;
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
      }
      .shared-feed-shell-fallback__button {
        min-height: 44px;
        padding: 12px 16px;
        border-radius: 12px;
        border: 1px solid var(--line);
        background: var(--raised);
        color: var(--ink);
        text-decoration: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-weight: 800;
      }
      .shared-feed-shell-fallback__button--primary {
        border-color: transparent;
        background: var(--primary);
        color: var(--on-primary);
      }
      .shared-feed-shell-fallback__button--primary:hover {
        background: var(--primary-strong);
      }
      .shared-feed-shell-fallback__button:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 3px;
      }
    </style>
  </head>
  <body>
    <div id="shared-feed-app">
      <div class="shared-feed-shell-fallback">
        <div class="shared-feed-shell-fallback__card">
          <p class="shared-feed-shell-fallback__eyebrow">${escapeHtml(eyebrow)}</p>
          <h1>${escapeHtml(safeHeadline)}</h1>
          <p>${escapeHtml(safeSupportingCopy)}</p>
          <div class="shared-feed-shell-fallback__actions">
            ${primaryAction}
            ${secondaryActions}
          </div>
        </div>
      </div>
    </div>
    <script>
      window.__POLIS_WEB_APP__ = ${inlineConfig};
      window.__POLIS_SHARED_FEED__ = window.__POLIS_WEB_APP__;
    </script>
    <script defer src="/scripts/shared-feed.js?v=${SHARED_APP_ASSET_VERSION}"></script>
    <noscript>
      <div class="shared-feed-shell-fallback">
        <div class="shared-feed-shell-fallback__card">
          <p class="shared-feed-shell-fallback__eyebrow">${escapeHtml(eyebrow)}</p>
          <h1>${escapeHtml(safeHeadline)}</h1>
          <p>${escapeHtml(safeSupportingCopy)}</p>
        </div>
      </div>
    </noscript>
  </body>
</html>`;
}

function renderSharePage({
  req,
  shareCard,
  canonicalUrl,
  requestUrl,
  socialCardImageUrl,
  iosStoreUrl,
  androidStoreUrl,
}) {
  const brandName = normalizeString(shareCard.brandName) || DEFAULT_BRAND_NAME;
  const title =
    normalizeString(shareCard.previewTitle) ||
    normalizeString(shareCard.authorDisplayName) ||
    `${brandName} post`;
  const description =
    normalizeString(shareCard.previewText) || `Open this post in ${brandName}.`;
  const authorDisplayName =
    normalizeString(shareCard.authorDisplayName) || "Post author";
  const imageUrl = normalizeString(shareCard.previewMediaThumbnail);
  const metaImage = normalizeString(socialCardImageUrl) || imageUrl || "";
  const postId = normalizeString(shareCard.postId);
  const openAppUrl = buildAppOpenUrl(postId);
  const runtimeConfig = buildWebRuntimeConfig(req, {
    routePath: `/posts/${postId}`,
    routeKey: "share-post",
    canonicalUrl,
    requestUrl,
    requiresAuth: false,
    shareContext: {
      postId,
      title,
      description,
      brandName,
      canonicalUrl,
      requestUrl,
      openAppUrl,
      authorDisplayName,
    },
  });
  runtimeConfig.iosStoreUrl = iosStoreUrl;
  runtimeConfig.androidStoreUrl = androidStoreUrl;

  return renderWebShellPage({
    pageTitle: `${title} | ${brandName}`,
    description,
    canonicalUrl,
    metaImage,
    brandName,
    runtimeConfig,
    eyebrow: brandName,
    headline: title,
    supportingCopy: description,
    primaryAction: openAppUrl
      ? `<a class="shared-feed-shell-fallback__button shared-feed-shell-fallback__button--primary" href="${escapeAttribute(openAppUrl)}">Open in app</a>`
      : "",
    secondaryActions: `
      ${
        androidStoreUrl
          ? `<a class="shared-feed-shell-fallback__button" href="${escapeAttribute(androidStoreUrl)}" target="_blank" rel="noopener noreferrer">Android</a>`
          : ""
      }
      ${
        iosStoreUrl
          ? `<a class="shared-feed-shell-fallback__button" href="${escapeAttribute(iosStoreUrl)}" target="_blank" rel="noopener noreferrer">iPhone</a>`
          : ""
      }
    `,
    extraMeta: `
      <meta property="og:image:alt" content="${escapeAttribute(`${brandName} post preview for ${authorDisplayName}`)}" />
      <meta name="twitter:image:alt" content="${escapeAttribute(`${brandName} post preview for ${authorDisplayName}`)}" />
    `,
  });
}

function getAppShellPageMeta(routeMatch) {
  const routeKey = normalizeString(routeMatch?.routeKey);
  const routePath = normalizeString(routeMatch?.routePath);
  const routeParams = routeMatch?.routeParams || {};

  if (
    routePath === "/social-return" ||
    routePath === "/settings/connected-accounts/social-return"
  ) {
    return {
      title: "Connected Accounts | Polis",
      description:
        "Return to Polis connected-account settings after a social account connection.",
      eyebrow: "Connected Accounts",
      headline: "Returning to connected accounts",
      supportingCopy:
        "Review the social account connection result and continue managing publishing targets from the browser.",
    };
  }
  if (routePath === "/calendar-return") {
    return {
      title: "Calendar Connected | Polis",
      description: "Return to Polis after connecting a calendar account.",
      eyebrow: "Calendar",
      headline: "Returning from calendar setup",
      supportingCopy:
        "Review the calendar connection result and continue managing account or campaign calendar tools from the browser.",
    };
  }

  switch (routeKey) {
    case "organization-workspace":
      return {
        title: "Organization Workspace | Polis",
        description:
          "Manage organization publishing, people, audiences, roles, and social connections.",
        eyebrow: "Organization Workspace",
        headline: "Opening your workspace",
        supportingCopy: "Sign in to continue your organization work.",
      };
    case "auth":
      if (
        routePath === "/auth/signup/email" ||
        routePath === "/auth/signup/password"
      ) {
        return {
          title: "Create Account | Polis",
          description: "Create a Polis account from the browser.",
          eyebrow: "Account",
          headline: "Create your Polis account",
          supportingCopy:
            "Start sign-up, verify your account, and continue into the Polis web app.",
        };
      }
      if (routePath === "/auth/confirm-code") {
        return {
          title: "Confirm Account | Polis",
          description:
            "Confirm a Polis account verification code from the browser.",
          eyebrow: "Account",
          headline: "Confirm your Polis account",
          supportingCopy:
            "Enter your verification code and continue into the Polis web app.",
        };
      }
      if (
        routePath === "/auth/forgot-password" ||
        routePath === "/auth/forgot-password/confirm"
      ) {
        return {
          title: "Reset Password | Polis",
          description: "Reset a Polis account password from the browser.",
          eyebrow: "Account",
          headline: "Reset your password",
          supportingCopy:
            "Request a reset code, set a new password, and return to your Polis account.",
        };
      }
      return {
        title: "Account | Polis",
        description:
          "Open Polis account sign-in, sign-up, password reset, and account recovery flows.",
        eyebrow: "Account",
        headline: "Opening your account",
        supportingCopy:
          "Use sign-in, sign-up, verification, password reset, and account recovery tools from the browser.",
      };
    case "account-deletion-requested":
      return {
        title: "Account Deletion Requested | Polis",
        description: "Review Polis account deletion request status.",
        eyebrow: "Account",
        headline: "Account deletion requested",
        supportingCopy:
          "Review the account deletion request status and next steps from the browser.",
      };
    case "cta-invite":
      return {
        title: "CTA Invitation | Polis",
        description:
          "Preview and accept a coalition call-to-action invitation in Polis.",
        eyebrow: "CTA Invitation",
        headline: "Opening your invitation",
        supportingCopy:
          "Review event details, sign in, and accept your coalition invitation from the browser.",
      };
    case "public-petition":
      return {
        title: "Petition | Polis",
        description: "Review and sign a Polis petition from a shared link.",
        eyebrow: "Petition",
        headline: "Opening petition",
        supportingCopy:
          "Review the petition, complete required fields, and submit your response from the browser.",
      };
    case "public-petition-results":
      return {
        title: "Petition Results | Polis",
        description: "Review shared Polis petition results from the browser.",
        eyebrow: "Petition Results",
        headline: "Opening petition results",
        supportingCopy:
          "Review shared petition responses and download the CSV from the browser.",
      };
    case "post-analytics":
      return {
        title: "Post analytics | Polis",
        description:
          "Review post reach, engagement, shares, and watch time in Polis.",
        eyebrow: "Post analytics",
        headline: "Post performance",
        supportingCopy:
          "Sign in to review reach, response mix, sharing, and watch quality for your Polis post.",
      };
    case "feed":
      return {
        title: "Feed | Polis",
        description: "Your Polis feed on the web.",
        eyebrow: "Polis web",
        headline: "Your Polis feed",
        supportingCopy:
          "Sign in to continue into the full Polis experience from the browser.",
      };
    case "create":
      return {
        title: "Create | Polis",
        description: "Publish image posts to the Polis feed from the browser.",
        eyebrow: "Create",
        headline: "Publish an image post",
        supportingCopy:
          "Sign in to upload a photo, add context, choose visibility, and publish it to the Polis feed.",
      };
    case "discover":
      return {
        title: "Discover | Polis",
        description:
          "Discover Polis feed trends, candidates, events, conversations, ballot tools, and civic work from the browser.",
        eyebrow: "Discover",
        headline: "Discover Polis",
        supportingCopy:
          "Sign in to browse civic feed trends, people, events, rooms, ballot guidance, missions, coalitions, and campaign work.",
      };
    case "achievements":
      return {
        title: "Achievements | Polis",
        description:
          "Track first policy answers, ballot progress, and civic streaks in Polis.",
        eyebrow: "Achievements",
        headline: "Civic milestones",
        supportingCopy:
          "Sign in to review the achievements that turn questions, ballot work, and daily activity into a stronger Polis profile.",
      };
    case "search":
    case "search-results":
      return {
        title: "Search | Polis",
        description:
          "Search Polis posts, people, tags, and civic activity from the browser.",
        eyebrow: "Search",
        headline: "Search Polis",
        supportingCopy:
          "Sign in to search posts, people, tags, campaigns, coalitions, and civic work from the browser.",
      };
    case "candidates":
    case "official-detail":
    case "official-report-card":
    case "auto-candidate-detail":
    case "candidate-detail":
    case "candidate-edit":
      return {
        title: "Candidates | Polis",
        description: "Browse candidates and campaign activity in Polis.",
        eyebrow: "Candidates",
        headline: "Candidate pages on the web",
        supportingCopy:
          "Sign in to browse candidates, follow campaigns, and manage your candidate page.",
      };
    case "congressional-report-card":
      return {
        title: "Congressional Report Card | Polis",
        description:
          "Review cross-chamber bills, chamber votes, Polis opinions, and representative accountability in Polis.",
        eyebrow: "Report Card",
        headline: "Congressional Report Card",
        supportingCopy:
          "Sign in to review cross-chamber bills, House and Senate votes, Polis opinions, and representative accountability from the browser.",
      };
    case "candidate-dashboard":
    case "candidate-dashboard-detail":
    case "candidate-dashboard-section":
      return {
        title: "Campaigns | Polis",
        description:
          "Open the Polis candidate campaign dashboard in the browser.",
        eyebrow: "Campaigns",
        headline: "Candidate dashboard",
        supportingCopy:
          "Sign in to manage candidate reporting, events, calendar, engagement, voter prompts, registry tools, CampaignQuest, donations, staff, missions, and messaging.",
      };
    case "candidate-voter-map":
    case "candidate-voter-map-section":
      return {
        title: "Candidate voter map | Polis",
        description:
          "Open candidate voter-map territory, connected voters, and field operations in the browser.",
        eyebrow: "Campaigns",
        headline: "Candidate voter map",
        supportingCopy:
          "Sign in to review voter-map access, territories, connected voters, add-voter tools, and field operation readiness.",
      };
    case "public-coalition-profile":
      return {
        title: "Coalition profile | Polis",
        description: "Browse a coalition’s public posts on Polis.",
        eyebrow: "Coalition",
        headline: "Opening coalition profile",
        supportingCopy: "View the coalition’s public posts and links.",
      };
    case "coalitions":
    case "coalition-detail":
    case "coalition-section":
      return {
        title: "Coalitions | Polis",
        description: "Open Polis coalition workspaces in the browser.",
        eyebrow: "Coalitions",
        headline: "Coalition workspace",
        supportingCopy:
          "Sign in to open coalition members, rooms, missions, voter map tools, calendar, governance, and amplify requests.",
      };
    case "coalition-start":
      return {
        title: "Start a coalition | Polis",
        description: "Create a Polis coalition workspace in the browser.",
        eyebrow: "Coalitions",
        headline: "Start a coalition",
        supportingCopy:
          "Sign in to create a coalition profile, access model, rooms, missions, voter map tools, and governance workspace.",
      };
    case "coalition-join":
      return {
        title: "Join coalition | Polis",
        description: "Request access to a Polis coalition in the browser.",
        eyebrow: "Coalitions",
        headline: "Join coalition",
        supportingCopy:
          "Sign in to request coalition membership and return to the web workspace after approval.",
      };
    case "missions":
    case "mission-detail":
      return {
        title: "Missions | Polis",
        description: "Open campaign and coalition mission work in Polis.",
        eyebrow: "Missions",
        headline: "Mission Hub",
        supportingCopy:
          "Sign in to review active mission work, claim eligible role tasks, and track task progress from the browser.",
      };
    case "topics":
    case "onboarding-topics":
      return {
        title: "Topics | Polis",
        description:
          "Follow civic topics in Polis and tune the web feed around the issues you care about.",
        eyebrow: "Topics",
        headline: routeKey === "onboarding-topics" ? "Pick topics" : "Topics",
        supportingCopy:
          "Sign in to follow issue areas, shape recommendations, and continue onboarding from the browser.",
      };
    case "policy-questions":
    case "policy-question-detail":
      return {
        title: "Policy Questions | Polis",
        description:
          "Answer reviewed civic policy questions in Polis from the browser.",
        eyebrow: "Policy Questions",
        headline: "Answer civic questions",
        supportingCopy:
          "Sign in to browse policy questions, answer issue prompts, and improve voter-intelligence signals from the browser.",
      };
    case "election-day":
      return {
        title: "Election Day | Polis",
        description: "Track live and finalized election results in Polis.",
        eyebrow: "Election Day",
        headline: "Live election results",
        supportingCopy:
          "Follow race results, district maps, reporting status, and called winners from the browser.",
      };
    case "events":
    case "event-detail":
    case "event-signup":
    case "event-payment":
    case "manage-events":
    case "manage-events-new":
    case "manage-events-edit":
      return {
        title: "Events | Polis",
        description: "Discover and manage local Polis events from the browser.",
        eyebrow: "Events",
        headline: "Events in Polis",
        supportingCopy:
          "Sign in to browse events, RSVP, and manage your own event pages.",
      };
    case "profile-self":
    case "profile-user":
    case "profile-edit":
    case "profile-connections":
    case "profile-notifications":
      return {
        title: "Profile | Polis",
        description:
          "Open your Polis profile, posts, connections, and notifications.",
        eyebrow: "Profile",
        headline:
          routeKey === "profile-user" && routeParams.userId
            ? `Profile ${routeParams.userId}`
            : "Your Polis profile",
        supportingCopy:
          "Sign in to view your profile, connections, notifications, and edit your public page.",
      };
    case "settings":
    case "settings-section":
    case "onboarding-profile":
    case "onboarding-photo":
    case "onboarding-location":
    case "onboarding-address":
      return {
        title: "Settings | Polis",
        description:
          "Manage Polis settings, connected accounts, publishing defaults, and notifications in the browser.",
        eyebrow: "Settings",
        headline: "Polis settings",
        supportingCopy:
          "Sign in to manage connected accounts, social publishing, crosspost defaults, and notification preferences.",
      };
    case "messages-root":
    case "messages-wildcard":
      return {
        title: "Messages | Polis",
        description: "Open Polis messaging in the browser.",
        eyebrow: "Messages",
        headline: "Secure Polis messaging",
        supportingCopy:
          "Sign in to open direct messages, requests, campaign and coalition rooms, trusted devices, recovery, moderation, and room access controls.",
      };
    case "admin":
    case "admin-section":
      return {
        title: "Admin | Polis",
        description:
          "Open Polis admin applications, reports, donations, elections, tags, voter-map costs, and feed configuration in the browser.",
        eyebrow: "Admin",
        headline: "Admin workspace",
        supportingCopy:
          "Sign in with an admin account to review candidate applications, moderation reports, donations, address changes, election operations, tag catalogs, voter-map costs, and feed configuration.",
      };
    default:
      return {
        title: "Polis",
        description: "Open Polis on the web.",
        eyebrow: "Polis",
        headline: "Polis on the web",
        supportingCopy:
          "Sign in to continue into the authenticated Polis web experience.",
      };
  }
}

function petitionMetaDescription(petition, fallback) {
  const body = trimToLength(petition?.bodyText, 180);
  if (body) {
    return body;
  }
  return fallback;
}

async function renderAppShellPage(req, routeMatch) {
  const requestUrl = `${requestOrigin(req)}${req.originalUrl}`;
  const canonicalUrl = `${requestOrigin(req)}${req.path}`;
  let meta = getAppShellPageMeta(routeMatch);
  let metaImage = "";
  let extraMeta = "";
  if (routeMatch.routeKey === "public-petition") {
    const petition = await fetchPublicPetition(
      routeMatch.routeParams.publicSlug,
    );
    if (petition) {
      meta = {
        ...meta,
        title: `${petition.title} | Polis`,
        description: petitionMetaDescription(petition, meta.description),
        headline: petition.title,
        supportingCopy: petitionMetaDescription(
          petition,
          "Review the petition and submit your response from the browser.",
        ),
      };
      metaImage = buildPetitionSocialCardImageUrl(req, routeMatch, petition);
      extraMeta = `
        <meta property="og:image:alt" content="${escapeAttribute(`${DEFAULT_BRAND_NAME} petition cover for ${petition.title}`)}" />
        <meta name="twitter:image:alt" content="${escapeAttribute(`${DEFAULT_BRAND_NAME} petition cover for ${petition.title}`)}" />
      `;
    }
  } else if (routeMatch.routeKey === "public-petition-results") {
    const petition = await fetchPublicPetitionResults(
      routeMatch.routeParams.shareToken,
    );
    if (petition) {
      meta = {
        ...meta,
        title: `${petition.title} Results | Polis`,
        description: `Shared results for ${petition.title}.`,
        headline: `${petition.title} results`,
        supportingCopy:
          "Review shared petition responses and download the CSV from the browser.",
      };
      metaImage = buildPetitionSocialCardImageUrl(req, routeMatch, petition);
      extraMeta = `
        <meta property="og:image:alt" content="${escapeAttribute(`${DEFAULT_BRAND_NAME} petition results cover for ${petition.title}`)}" />
        <meta name="twitter:image:alt" content="${escapeAttribute(`${DEFAULT_BRAND_NAME} petition results cover for ${petition.title}`)}" />
      `;
    }
  }
  const runtimeConfig = buildWebRuntimeConfig(req, {
    routePath: routeMatch.routePath,
    routeKey: routeMatch.routeKey,
    routeParams: routeMatch.routeParams,
    canonicalUrl,
    requestUrl,
    requiresAuth: routeMatch.requiresAuth !== false,
  });

  return renderWebShellPage({
    pageTitle: meta.title,
    description: meta.description,
    canonicalUrl,
    metaImage,
    brandName: runtimeConfig.brandName || DEFAULT_BRAND_NAME,
    runtimeConfig,
    eyebrow: meta.eyebrow,
    headline: meta.headline,
    supportingCopy: meta.supportingCopy,
    extraMeta,
    primaryAction:
      '<button class="shared-feed-shell-fallback__button shared-feed-shell-fallback__button--primary" type="button">Loading…</button>',
  });
}

function bearerTokenFromRequest(req) {
  const header = normalizeString(req.headers.authorization);
  if (!header.toLowerCase().startsWith("bearer ")) {
    return "";
  }
  return header.slice(7).trim();
}

function decodeJwtPayload(token) {
  const [, payload] = normalizeString(token).split(".");
  if (!payload) {
    return {};
  }
  try {
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(
      normalized.length + ((4 - (normalized.length % 4)) % 4),
      "=",
    );
    return JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
  } catch {
    return {};
  }
}

function candidateApplicationUserKey(req) {
  const token = bearerTokenFromRequest(req);
  if (!token) {
    return "";
  }
  const payload = decodeJwtPayload(token);
  const stableUserId = normalizeString(
    payload.sub || payload.username || payload.email,
  );
  if (stableUserId) {
    return `jwt:${stableUserId}`;
  }
  return `token:${crypto.createHash("sha256").update(token).digest("hex")}`;
}

function normalizeCandidateApplicationSubmission(body = {}) {
  const source = body && typeof body === "object" ? body : {};
  const normalized = {};
  [
    "fullName",
    "firstName",
    "middleName",
    "lastName",
    "campaignAddress",
    "level",
    "office",
    "officeOther",
    "state",
    "county",
    "city",
    "district",
    "fecCandidateId",
    "fecCommitteeId",
    "electionCycle",
    "filingAuthority",
    "jurisdictionCandidateId",
    "jurisdictionCommitteeId",
    "filingId",
  ].forEach((key) => {
    const value = normalizeString(source[key]);
    if (value) {
      normalized[key] = value;
    }
  });
  return normalized;
}

function validateCandidateApplicationSubmission(application) {
  if (!normalizeString(application.fullName)) {
    return "Candidate legal name is required.";
  }
  if (!normalizeString(application.level)) {
    return "Government level is required.";
  }
  if (!normalizeString(application.office)) {
    return "Office is required.";
  }
  if (!normalizeString(application.campaignAddress)) {
    return "Registered campaign address is required.";
  }
  return "";
}

function buildCandidateApplicationResponse(application) {
  return {
    application: application || null,
  };
}

function firstQueryValue(value) {
  if (Array.isArray(value)) {
    return normalizeString(value[0]);
  }
  return normalizeString(value);
}

function buildRedirectQuery(req, omittedKeys = []) {
  const omitted = new Set(omittedKeys);
  const params = new URLSearchParams();
  Object.entries(req.query || {}).forEach(([key, value]) => {
    if (omitted.has(key)) {
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((entry) => {
        const normalized = normalizeString(entry);
        if (normalized) {
          params.append(key, normalized);
        }
      });
      return;
    }
    const normalized = normalizeString(value);
    if (normalized) {
      params.set(key, normalized);
    }
  });
  const query = params.toString();
  return query ? `?${query}` : "";
}

router.get("/api/candidateApplications/me", (req, res) => {
  const userKey = candidateApplicationUserKey(req);
  if (!userKey) {
    res.status(401).json({
      ok: false,
      error: "authentication_required",
      message: "Sign in before checking candidate access.",
    });
    return;
  }

  res
    .status(200)
    .json(
      buildCandidateApplicationResponse(candidateApplicationStore.get(userKey)),
    );
});

router.post(
  "/api/candidateApplications",
  candidateApplicationJsonParser,
  (req, res) => {
    const userKey = candidateApplicationUserKey(req);
    if (!userKey) {
      res.status(401).json({
        ok: false,
        error: "authentication_required",
        message: "Sign in before requesting candidate access.",
      });
      return;
    }

    const submitted = normalizeCandidateApplicationSubmission(req.body);
    const validationError = validateCandidateApplicationSubmission(submitted);
    if (validationError) {
      res.status(400).json({
        ok: false,
        error: "invalid_candidate_application",
        message: validationError,
      });
      return;
    }

    const previous = candidateApplicationStore.get(userKey);
    const now = new Date().toISOString();
    const application = {
      ...(previous || {}),
      ...submitted,
      applicationId:
        previous?.applicationId || `cand-app-${crypto.randomUUID()}`,
      status: "pending",
      createdAt: previous?.createdAt || now,
      updatedAt: now,
    };

    candidateApplicationStore.set(userKey, application);
    res
      .status(previous ? 200 : 201)
      .json(buildCandidateApplicationResponse(application));
  },
);

router.get("/posts/view", (req, res) => {
  const postId =
    firstQueryValue(req.query.postId) ||
    firstQueryValue(req.query.id) ||
    firstQueryValue(req.query.post);
  const query = buildRedirectQuery(req, ["postId", "id", "post"]);
  if (postId) {
    res.redirect(302, `/posts/${encodeURIComponent(postId)}${query}`);
    return;
  }
  res.redirect(302, `/feed${query}`);
});

router.get("/create-tab", (req, res) => {
  res.redirect(302, `/create${buildRedirectQuery(req)}`);
});

router.get("/profile-tab", (req, res) => {
  const query = req.url.includes("?")
    ? req.url.slice(req.url.indexOf("?"))
    : "";
  res.redirect(302, `/profile${query}`);
});

router.get("/petitions/:publicSlug/social-card.png", async (req, res) => {
  const petition = await fetchPublicPetition(req.params.publicSlug);
  if (!petition) {
    res.status(404).send(
      renderUnavailablePage({
        title: "Petition unavailable",
        subtitle: "This petition social card could not be loaded.",
        statusCode: 404,
      }),
    );
    return;
  }
  const png = await renderPetitionSocialCardPng(petition);
  res
    .status(200)
    .type("png")
    .set("Cache-Control", "public, max-age=300")
    .send(png);
});

router.get(
  "/petitions/results/:shareToken/social-card.png",
  async (req, res) => {
    const petition = await fetchPublicPetitionResults(req.params.shareToken);
    if (!petition) {
      res.status(404).send(
        renderUnavailablePage({
          title: "Petition results unavailable",
          subtitle: "This petition results social card could not be loaded.",
          statusCode: 404,
        }),
      );
      return;
    }
    const png = await renderPetitionSocialCardPng(petition);
    res
      .status(200)
      .type("png")
      .set("Cache-Control", "public, max-age=300")
      .send(png);
  },
);

router.get(
  [
    "/auth",
    "/auth/signup/email",
    "/auth/signup/password",
    "/auth/confirm-code",
    "/auth/forgot-password",
    "/auth/forgot-password/confirm",
    "/account-deletion-requested",
    "/social-return",
    "/calendar-return",
    "/cta-invite",
    "/cta-invite/:token",
    "/petitions/:publicSlug",
    "/petitions/results/:shareToken",
    "/posts/:postId/analytics",
    "/feed",
    "/create",
    "/discover",
    "/achievements",
    "/search",
    "/search/results",
    "/candidates",
    "/election-day",
    "/officials/congressional-report-card",
    "/officials/:officialId",
    "/officials/:officialId/report-card",
    "/auto-candidates/:entityId",
    "/candidates/:candidateId",
    "/candidates/:candidateId/edit",
    "/settings/candidate-edit",
    "/candidate-dashboard",
    "/candidate-dashboard/:candidateId",
    "/candidate-dashboard/:candidateId/:section",
    "/candidate/voter-map",
    "/candidate/voter-map/*",
    "/coalitions",
    "/coalitions/start",
    "/coalitions/join",
    "/coalitions/:coalitionId",
    "/coalitions/:coalitionId/*",
    "/missions",
    "/missions/:missionId",
    "/workspace/:scopeType/:scopeId",
    "/workspace/:scopeType/:scopeId/*",
    "/topics",
    "/onboarding/profile",
    "/onboarding/photo",
    "/onboarding/location",
    "/onboarding/address",
    "/onboarding/topics",
    "/questions",
    "/questions/:questionId",
    "/events",
    "/events/:eventId",
    "/events/:eventId/signup",
    "/events/:eventId/payment",
    "/manage-events",
    "/manage-events/new",
    "/manage-events/:eventId/edit",
    "/profile",
    "/profile/edit",
    "/profile/connections",
    "/profile/notifications",
    "/profile/:userId",
    "/settings",
    "/settings/connected-accounts/social-return",
    "/settings/*",
    "/messages",
    "/messages/*",
    "/admin",
    "/admin/*",
  ],
  async (req, res) => {
    const routeMatch = matchAppShellRoute(req.path);
    if (!routeMatch) {
      res.status(404).send(
        renderUnavailablePage({
          title: "Page unavailable",
          subtitle: "This app route could not be resolved.",
          statusCode: 404,
        }),
      );
      return;
    }

    res
      .status(200)
      .type("html")
      .send(await renderAppShellPage(req, routeMatch));
  },
);

router.get("/posts/:postId", async (req, res) => {
  const postId = normalizeString(req.params.postId);
  if (!postId) {
    res.status(404).send(
      renderUnavailablePage({
        title: "Post unavailable",
        subtitle: "This share link is missing its post id.",
        statusCode: 404,
      }),
    );
    return;
  }

  const result = await fetchShareCard(postId);
  if (!result.ok) {
    const statusCode =
      result.statusCode === 410 ? 410 : result.statusCode === 404 ? 404 : 502;
    if (statusCode !== 404 && statusCode !== 410) {
      const canonicalUrl = `${requestOrigin(req)}/posts/${encodeURIComponent(postId)}`;
      const requestUrl = `${requestOrigin(req)}${req.originalUrl}`;
      const storeUrls = resolveStoreUrls();
      res
        .status(200)
        .type("html")
        .send(
          renderSharePage({
            req,
            shareCard: {
              postId,
              brandName: DEFAULT_BRAND_NAME,
              previewTitle: `${DEFAULT_BRAND_NAME} post`,
              previewText: `Open this post in ${DEFAULT_BRAND_NAME}.`,
              authorDisplayName: "Post author",
              canonicalUrl,
            },
            canonicalUrl,
            requestUrl,
            socialCardImageUrl: "",
            iosStoreUrl: storeUrls.ios,
            androidStoreUrl: storeUrls.android,
          }),
        );
      return;
    }
    res.status(statusCode).send(
      renderUnavailablePage({
        title: statusCode === 410 ? "Post removed" : "Post unavailable",
        subtitle:
          statusCode === 410
            ? "This post is no longer available."
            : "This post cannot be displayed on the web.",
        statusCode,
      }),
    );
    return;
  }

  const shareCard = result.payload?.shareCard;
  const canonicalUrl =
    normalizeString(shareCard?.canonicalUrl) ||
    `${requestOrigin(req)}/posts/${encodeURIComponent(postId)}`;
  const requestUrl = `${requestOrigin(req)}${req.originalUrl}`;
  const storeUrls = resolveStoreUrls();

  res
    .status(200)
    .type("html")
    .send(
      renderSharePage({
        req,
        shareCard,
        canonicalUrl,
        requestUrl,
        socialCardImageUrl: buildSocialCardImageUrl(req, postId),
        iosStoreUrl: storeUrls.ios,
        androidStoreUrl: storeUrls.android,
      }),
    );
});

router.get("/posts/:postId/social-card.png", async (req, res) => {
  const postId = normalizeString(req.params.postId);
  if (!postId) {
    res.status(404).end();
    return;
  }

  const result = await fetchShareCard(postId);
  if (!result.ok || !result.payload?.shareCard) {
    const statusCode =
      result.statusCode === 410 ? 410 : result.statusCode === 404 ? 404 : 502;
    res.status(statusCode).end();
    return;
  }

  try {
    const png = await renderSocialCardPng(result.payload.shareCard);
    res
      .status(200)
      .type("png")
      .set("Cache-Control", "public, max-age=300, s-maxage=300")
      .send(Buffer.from(png));
  } catch {
    res.status(502).end();
  }
});

router.get("/.well-known/assetlinks.json", (_req, res) => {
  const packageName =
    normalizeString(process.env.ANDROID_APP_PACKAGE) || DEFAULT_ANDROID_PACKAGE;
  const fingerprints = splitEnvList(
    process.env.ANDROID_SHA256_CERT_FINGERPRINTS,
  );
  const payload =
    fingerprints.length > 0
      ? [
          {
            relation: [
              "delegate_permission/common.handle_all_urls",
              "delegate_permission/common.get_login_creds",
            ],
            target: {
              namespace: "android_app",
              package_name: packageName,
              sha256_cert_fingerprints: fingerprints,
            },
          },
        ]
      : [];

  res.type("application/json").send(JSON.stringify(payload));
});

router.get("/.well-known/apple-app-site-association", (_req, res) => {
  const appIds = splitEnvList(
    process.env.IOS_APP_IDS || process.env.IOS_APP_ID,
  );
  const details =
    appIds.length > 0
      ? [
          {
            appIDs: appIds,
            components: [
              { "/": "/feed" },
              { "/": "/discover" },
              { "/": "/search" },
              { "/": "/search/results" },
              { "/": "/candidates" },
              { "/": "/election-day" },
              { "/": "/candidates/*" },
              { "/": "/candidate-dashboard" },
              { "/": "/candidate-dashboard/*" },
              { "/": "/coalitions" },
              { "/": "/coalitions/*" },
              { "/": "/missions" },
              { "/": "/missions/*" },
              { "/": "/topics" },
              { "/": "/onboarding/topics" },
              { "/": "/questions" },
              { "/": "/questions/*" },
              { "/": "/officials/*" },
              { "/": "/auto-candidates/*" },
              { "/": "/cta-invite/*" },
              { "/": "/events/*" },
              { "/": "/manage-events/*" },
              { "/": "/posts/*" },
              { "/": "/profile" },
              { "/": "/profile/*" },
              { "/": "/messages/*" },
              { "/": "/settings" },
              { "/": "/settings/*" },
            ],
          },
        ]
      : [];

  res.type("application/json").send(
    JSON.stringify({
      applinks: {
        apps: [],
        details,
      },
      webcredentials: {
        apps: appIds,
      },
    }),
  );
});

module.exports = router;
