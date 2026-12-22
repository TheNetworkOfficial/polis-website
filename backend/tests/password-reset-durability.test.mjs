import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);

test("one durable reset updates the password exactly once and a failed update leaves it usable", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "polis-reset-test-"));
  process.env.DB_SQLITE_PATH = join(dir, "test.sqlite");
  delete process.env.POLIS_RECOVERY_LEGACY_PORT;
  const db = require("../src/config/database");
  const User = require("../src/models/user");
  const router = require("../src/routes/accountRecovery");
  const express = require("express");
  const bcrypt = require("bcrypt");
  const app = express();
  app.use(express.json());
  app.use(router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });
  await User.sync();
  await router.preparePasswordResetStore();
  const user = await User.create({ email: "qa@example.invalid", username: "qa", password_hash: "before" });
  const makeToken = async (expiresAt) => {
    const token = randomBytes(32).toString("hex");
    const digest = createHash("sha256").update(token).digest("hex");
    await db.models.PasswordReset.create({ digest, userId: user.id, expiresAt });
    return token;
  };
  const confirm = async (token, password) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/password-reset/confirm`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, password }),
    });
    await response.arrayBuffer();
    return response.status;
  };
  const token = await makeToken(Date.now() + 60000);
  const password = randomBytes(18).toString("hex");
  User.addHook("beforeBulkUpdate", "failResetOnce", () => { throw new Error("fixture"); });
  assert.equal(await confirm(token, password), 503);
  User.removeHook("beforeBulkUpdate", "failResetOnce");
  assert.equal((await user.reload()).password_hash, "before");
  const outcomes = await Promise.all([confirm(token, password), confirm(token, password)]);
  assert.deepEqual(outcomes.sort(), [200, 400]);
  assert.ok(await bcrypt.compare(password, (await user.reload()).password_hash));
  const expired = await makeToken(Date.now() - 1000);
  assert.equal(await confirm(expired, password), 400);
  assert.equal(await confirm(randomBytes(32).toString("hex"), password), 400);
});
