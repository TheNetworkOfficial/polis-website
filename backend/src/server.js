// server.js

// 1) Load .env as early as possible
require("dotenv").config();
if (!process.env.SESSION_SECRET) {
  console.error("🔥 SESSION_SECRET missing");
  process.exit(1);
}

const path = require("path");
const fs = require("fs");
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const session = require("express-session");
const cors = require("cors");
const { createClient } = require("redis");
const { RedisStore } = require("connect-redis");
const { sendFrontendFile } = require("./frontendAuthRuntime");

function resolveFrontendDistPath() {
  const configured = process.env.FRONTEND_DIST_PATH;
  if (configured) {
    return path.resolve(configured);
  }
  return path.resolve(__dirname, "../../frontend/dist");
}

function fileIfExists(baseDir, relativePath) {
  const filePath = path.join(baseDir, relativePath);
  return fs.existsSync(filePath) ? filePath : "";
}

const frontendRouteRewrites = [
  [/^\/auth\/signup\/email(?:\/.*)?$/u, "auth/signup/email/index.html"],
  [/^\/auth\/signup\/password(?:\/.*)?$/u, "auth/signup/password/index.html"],
  [/^\/auth\/confirm-code(?:\/.*)?$/u, "auth/confirm-code/index.html"],
  [
    /^\/auth\/forgot-password\/confirm(?:\/.*)?$/u,
    "auth/forgot-password/confirm/index.html",
  ],
  [/^\/auth\/forgot-password(?:\/.*)?$/u, "auth/forgot-password/index.html"],
  [/^\/auth(?:\/.*)?$/u, "auth/index.html"],
  [/^\/social-return(?:\/.*)?$/u, "social-return/index.html"],
  [/^\/oauth\/complete(?:\/.*)?$/u, "oauth/complete/index.html"],
  [/^\/calendar-return(?:\/.*)?$/u, "calendar-return/index.html"],
  [/^\/event-ticket-return\/?$/u, "event-ticket-return/index.html"],
  [/^\/plans-and-billing\/?$/u, "plans-and-billing/index.html"],
  [
    /^\/text-banking\/(?:billing(?:\/success)?|registration-payment(?:\/success)?)\/?$/u,
    "text-banking/index.html",
  ],
  [
    /^\/settings\/voter-intelligence(?:\/.*)?$/u,
    "settings/voter-intelligence/index.html",
  ],
  [/^\/messages(?:\/.*)?$/u, "messages/index.html"],
  [/^\/candidate-dashboard(?:\/.*)?$/u, "candidate-dashboard/index.html"],
  [/^\/organizations(?:\/.*)?$/u, "organizations/index.html"],
  [
    /^\/workspace\/(?:coalition|candidate)\/[^/]+(?:\/.*)?$/u,
    "workspace/index.html",
  ],
  [/^\/coalitions(?:\/.*)?$/u, "coalitions/index.html"],
  [/^\/files(?:\/.*)?$/u, "files/index.html"],
  [/^\/cta-invite(?:\/.*)?$/u, "cta-invite/index.html"],
  [/^\/petitions(?:\/.*)?$/u, "petitions/index.html"],
  [/^\/election-day(?:\/.*)?$/u, "election-day/index.html"],
  [/^\/voter-guide\/?$/u, "voter-guide/index.html"],
  [/^\/feed(?:\/.*)?$/u, "feed/index.html"],
  [/^\/posts(?:\/.*)?$/u, "posts/index.html"],
  [/^\/create(?:\/.*)?$/u, "create/index.html"],
  [/^\/create-tab$/u, "create/index.html"],
  [/^\/discover(?:\/.*)?$/u, "discover/index.html"],
  [/^\/achievements(?:\/.*)?$/u, "achievements/index.html"],
  [/^\/search(?:\/.*)?$/u, "search/index.html"],
  [/^\/candidates(?:\/.*)?$/u, "candidates/index.html"],
  [/^\/officials(?:\/.*)?$/u, "officials/index.html"],
  [/^\/auto-candidates(?:\/.*)?$/u, "auto-candidates/index.html"],
  [/^\/candidate\/voter-map(?:\/.*)?$/u, "candidate/voter-map/index.html"],
  [/^\/missions(?:\/.*)?$/u, "missions/index.html"],
  [/^\/events(?:\/.*)?$/u, "events/index.html"],
  [/^\/manage-events(?:\/.*)?$/u, "manage-events/index.html"],
  [/^\/profile(?:\/.*)?$/u, "profile/index.html"],
  [/^\/profile-tab$/u, "profile/index.html"],
  [/^\/settings(?:\/.*)?$/u, "settings/index.html"],
  [/^\/onboarding(?:\/.*)?$/u, "onboarding/index.html"],
  [/^\/topics(?:\/.*)?$/u, "topics/index.html"],
  [/^\/questions(?:\/.*)?$/u, "questions/index.html"],
  [
    /^\/account-deletion-requested(?:\/.*)?$/u,
    "account-deletion-requested/index.html",
  ],
  [/^\/admin(?:\/.*)?$/u, "admin/index.html"],
];

function cleanPathFromLegacyHtmlPath(pathname) {
  if (pathname === "/index.html") {
    return "/";
  }
  if (pathname.endsWith("/index.html")) {
    return pathname.slice(0, -"/index.html".length) || "/";
  }
  if (/^\/[^/]+\.html$/u.test(pathname)) {
    return pathname.slice(0, -".html".length);
  }
  return "";
}

function redirectLegacyHtml(req, res, next) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    next();
    return;
  }
  const targetPath = cleanPathFromLegacyHtmlPath(req.path || "");
  if (!targetPath) {
    next();
    return;
  }
  const queryIndex = req.originalUrl.indexOf("?");
  const query = queryIndex >= 0 ? req.originalUrl.slice(queryIndex) : "";
  const host = req.get("host");
  const origin = host ? `${req.protocol}://${host}` : "";
  res.redirect(301, `${origin}${targetPath}${query}`);
}

function mountFrontendRoutes(app) {
  const frontendDistPath = resolveFrontendDistPath();
  app.use(redirectLegacyHtml);

  app.get(
    frontendRouteRewrites.map(([pattern]) => pattern),
    (req, res, next) => {
      const rewrite = frontendRouteRewrites.find(([pattern]) =>
        pattern.test(req.path || ""),
      );
      if (!rewrite) {
        next();
        return;
      }
      const filePath = fileIfExists(frontendDistPath, rewrite[1]);
      if (filePath) {
        sendFrontendFile(req, res, next, filePath);
        return;
      }
      next();
    },
  );

  if (fs.existsSync(frontendDistPath)) {
    app.use(
      express.static(frontendDistPath, {
        extensions: ["html"],
        index: "index.html",
        maxAge: "1h",
      }),
    );
  }
}

(async () => {
  // 2) Determine whether to use Redis (only in production with REDIS_URL)
  let sessionStore;
  if (process.env.REDIS_URL && process.env.NODE_ENV === "production") {
    const redisClient = createClient({ url: process.env.REDIS_URL });
    try {
      await redisClient.connect();
      console.log("✅ Redis connected");
      sessionStore = new RedisStore({ client: redisClient });
    } catch (err) {
      console.warn(
        "⚠️ Redis connection failed; falling back to in-memory session store",
        err,
      );
    }
  } else {
    if (process.env.NODE_ENV === "production") {
      console.warn(
        "⚠️ REDIS_URL not set; falling back to in-memory session store",
      );
    } else {
      console.log("🔧 Development mode; using in-memory session store");
    }
  }

  // 3) Create Express app
  const app = express();
  app.set("trust proxy", 1);

  // 4) Security & parsing middleware
  // Match the public website server so share pages can render remote media
  // previews and frontend pages can call external services when configured.
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // 5) Static file serving
  app.use("/uploads", express.static(path.join(__dirname, "uploads")));
  app.use("/assets", express.static(path.join(__dirname, "../client/assets")));

  // 6) CORS (allow credentials + your origin)
  app.use(
    cors({
      origin: "https://example-candidate.com",
      credentials: true,
    }),
  );

  // 7) Session middleware
  app.use(
    session({
      store: sessionStore,
      secret: process.env.SESSION_SECRET,
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        secure: "auto", // ← only add Secure flag when req.secure===true
        sameSite: "lax",
        maxAge: 1000 * 60 * 60 * 24, // 1 day
      },
    }),
  );

  // 8) (Optional) A quick debug endpoint
  app.get("/api/test-session", (req, res) => {
    if (!req.session.count) req.session.count = 0;
    req.session.count++;
    res.json({ visits: req.session.count });
  });

  // 9) Rate-limiters & route mounting
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,

    message: { error: "Too many attempts, please try again later" },
  });
  const recoveryLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: { error: "Too many recovery attempts, please try again later" },
  });

  const authRoutes = require("./routes/auth");
  const volunteerRoutes = require("./routes/volunteers");
  const contactRoutes = require("./routes/contactMessages");
  const eventRoutes = require("./routes/events");
  const coalitionRoutes = require("./routes/coalitionCandidates");
  const coalitionSignupRoutes = require("./routes/coalitionSignups");
  const signupRoutes = require("./routes/eventSignups");
  const mailingListRoutes = require("./routes/mailingList");
  const adminRoutes = require("./routes/admin");
  const newsRoutes = require("./routes/news");
  const postShareRoutes = require("./routes/postShares");
  const socialOAuthRoutes = require("./routes/socialOAuth");
  const recoveryRoutes = require("./routes/accountRecovery");

  app.use(redirectLegacyHtml);
  app.use(postShareRoutes);
  app.use(socialOAuthRoutes);
  app.use("/api/auth", authLimiter, authRoutes);
  app.use("/api/volunteers", volunteerRoutes);
  app.use("/api/contact", contactRoutes);
  app.use("/api/events", eventRoutes);
  app.use("/api/coalition", coalitionRoutes);
  app.use("/api/coalition-signups", coalitionSignupRoutes);
  app.use("/api/event-signups", signupRoutes);
  app.use("/api/mailing-list", mailingListRoutes);
  app.use("/api/admin", adminRoutes);
  app.use("/api/news", newsRoutes);
  app.use("/api/account-recovery", recoveryLimiter, recoveryRoutes);
  mountFrontendRoutes(app);

  // 10) Database sync & start
  let sequelize = require("./config/database");
  const { Sequelize } = require("sequelize");
  try {
    await sequelize.authenticate();
    console.log(`${sequelize.getDialect()} connected`);
  } catch (err) {
    console.error("Postgres connection error", err);
    if (process.env.DB_DIALECT && process.env.DB_DIALECT !== "sqlite") {
      console.warn("Falling back to in-memory SQLite");
      sequelize = new Sequelize("sqlite::memory:", { logging: false });
    }
  }

  require("./models/user");
  require("./models/volunteer");
  require("./models/contactMessage");
  require("./models/event");
  require("./models/eventSignup");
  require("./models/mailingListSignup");
  require("./models/newsArticle");
  require("./models/coalitionCandidate");
  require("./models/coalitionSignup");

  if (process.env.POLIS_SKIP_SCHEMA_SYNC === "true") {
    console.log("Schema synchronization disabled for this release");
  } else {
    sequelize
      .sync({ alter: true })
      .then(() => console.log("All tables synced"))
      .catch((err) => console.error("Sync error", err));
  }

  const PORT = process.env.PORT || 3000;
  const listener = process.env.POLIS_LISTEN_HOST ? { port: Number(PORT), host: process.env.POLIS_LISTEN_HOST } : PORT;
  app.listen(listener, () => console.log(`Server listening on port ${PORT}`));
})();
