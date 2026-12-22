const express = require("express");
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const { isIP } = require("node:net");
const nodemailer = require("nodemailer");
const { DataTypes, Op } = require("sequelize");
const User = require("../models/user");

const router = express.Router();
const database = User.sequelize;
const tokenLifetime = 30 * 60 * 1000;
const PasswordReset = database.define(
  "PasswordReset",
  {
    digest: { type: DataTypes.STRING(64), primaryKey: true },
    userId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: User, key: "id" },
      onDelete: "CASCADE",
    },
    expiresAt: { type: DataTypes.BIGINT, allowNull: false },
    used: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  {
    tableName: "password_reset_tokens",
    timestamps: false,
    indexes: [{ fields: ["expiresAt"] }],
  },
);

// Create only this additive table on deployments that disable general schema synchronization.
let prepared;
function preparePasswordResetStore() {
  prepared ??= PasswordReset.sync().catch((error) => {
    prepared = undefined;
    throw error;
  });
  return prepared;
}

function tokenDigest(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function mailAvailable() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM);
}

async function sendEmail(to, subject, text) {
  const port = Number(process.env.SMTP_PORT || 587);
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    requireTLS: process.env.SMTP_REQUIRE_TLS === "true" ||
      !["localhost", "127.0.0.1", "::1"].includes(process.env.SMTP_HOST),
    ...(process.env.SMTP_USER
      ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } }
      : {}),
  });
  await transporter.sendMail({ from: process.env.SMTP_FROM, to, subject, text });
}

const invalidToken = (res) => res.status(400).json({ error: "Invalid or expired token" });
const mailUnavailable = (res) => res.status(503).json({ error: "Account recovery email is temporarily unavailable" });

// During a rolling upgrade the previous process exclusively owns its old in-memory codes.
// A miss in the new database is the only case sent there. Network failures are never replayed.
async function confirmOnPreviousProcess(req, res, token, password) {
  const port = Number(process.env.POLIS_RECOVERY_LEGACY_PORT);
  const until = Date.parse(process.env.POLIS_RECOVERY_LEGACY_UNTIL);
  if (!Number.isInteger(port) || port < 1 || port > 65535 ||
      port === Number(process.env.PORT || 3000) || !(Date.now() < until)) {
    return invalidToken(res);
  }
  const response = await fetch(
    `http://127.0.0.1:${port}/api/account-recovery/password-reset/confirm`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(isIP(req.ip) ? { "x-forwarded-for": req.ip } : {}),
      },
      body: JSON.stringify({ token, password }),
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    },
  );
  if (response.status === 400) return invalidToken(res);
  if (response.status === 429) {
    const retry = response.headers.get("retry-after");
    if (retry && /^\d+$/.test(retry)) res.set("Retry-After", retry);
    return res.status(429).json({ error: "Too many requests" });
  }
  if (response.status === 200 && (await response.json()).message === "Password updated") {
    return res.json({ message: "Password updated" });
  }
  return res.status(503).json({ error: "Password reset confirmation is temporarily unavailable" });
}

router.post("/password-reset/request", async (req, res) => {
  try {
    const { email } = req.body;
    if (typeof email !== "string" || !email) return res.status(400).json({ error: "Email required" });
    if (!mailAvailable()) return mailUnavailable(res);
    const user = await User.findOne({ where: { email } });
    if (user) {
      await preparePasswordResetStore();
      const now = Date.now();
      const token = crypto.randomBytes(32).toString("hex");
      const digest = tokenDigest(token);
      await database.transaction(async (transaction) => {
        await PasswordReset.destroy({ where: { expiresAt: { [Op.lte]: now } }, transaction });
        await PasswordReset.create({ digest, userId: user.id, expiresAt: now + tokenLifetime }, { transaction });
      });
      // Delivery may have succeeded even if SMTP's final acknowledgment is lost.
      await sendEmail(user.email, "Password Reset", `Use this token to reset your password: ${token}`);
    }
    return res.json({ message: "If the account exists, a reset token was sent" });
  } catch {
    console.error("Password reset request failed");
    return res.status(500).json({ error: "Server error" });
  }
});

router.post("/password-reset/confirm", async (req, res) => {
  try {
    const { token, password } = req.body;
    if (typeof token !== "string" || typeof password !== "string" || !token || !password) {
      return res.status(400).json({ error: "Token and password required" });
    }
    if (!/^[a-f0-9]{64}$/.test(token)) return invalidToken(res);
    await preparePasswordResetStore();
    const digest = tokenDigest(token);
    const row = await PasswordReset.findByPk(digest);
    if (!row) return await confirmOnPreviousProcess(req, res, token, password);
    if (row.used || Number(row.expiresAt) <= Date.now()) return invalidToken(res);
    const password_hash = await bcrypt.hash(password, 12);
    const updated = await database.transaction(async (transaction) => {
      const [claimed] = await PasswordReset.update(
        { used: true },
        { where: { digest, used: false, expiresAt: { [Op.gt]: Date.now() } }, transaction },
      );
      if (!claimed) return false;
      const [changed] = await User.update({ password_hash }, { where: { id: row.userId }, transaction });
      return changed === 1;
    });
    return updated ? res.json({ message: "Password updated" }) : invalidToken(res);
  } catch {
    console.error("Password reset confirmation failed");
    return res.status(503).json({ error: "Password reset confirmation is temporarily unavailable" });
  }
});

router.post("/forgot-username", async (req, res) => {
  try {
    const { email } = req.body;
    if (typeof email !== "string" || !email) return res.status(400).json({ error: "Email required" });
    if (!mailAvailable()) return mailUnavailable(res);
    const user = await User.findOne({ where: { email } });
    if (user) await sendEmail(user.email, "Your username", `Your username is ${user.username}`);
    return res.json({ message: "If the account exists, the username was sent" });
  } catch {
    console.error("Forgot username request failed");
    return res.status(500).json({ error: "Server error" });
  }
});

router.preparePasswordResetStore = preparePasswordResetStore;
module.exports = router;
