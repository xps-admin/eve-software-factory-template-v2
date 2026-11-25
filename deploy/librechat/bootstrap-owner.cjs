"use strict";
const path = require("node:path");
const mongoose = require("mongoose");
const { User } = require("@librechat/data-schemas").createModels(mongoose);
require("module-alias")({ base: path.resolve("/app/api") });
const { registerUser } = require("/app/api/server/services/AuthService");
const connect = require("/app/config/connect");
const SAFE_ERROR = /^[A-Z0-9_]+$/;

(async () => {
  await connect();
  const email = process.env.EVE_OWNER_EMAIL;
  if (!email || email !== "jeremy@strategicmindsai.com") {
    throw new Error("OWNER_EMAIL_NOT_CONFIGURED");
  }
  const existing = await User.findOne({ email });
  if (existing) {
    if (existing.role !== "ADMIN") {
      throw new Error("OWNER_ROLE_MISMATCH");
    }
    console.log("EVE owner already exists. Password preserved.");
    return;
  }
  if (await User.countDocuments({})) {
    throw new Error("NONEMPTY_DATABASE_REQUIRES_OWNER_REVIEW");
  }
  const password = process.env.EVE_OWNER_PASSWORD;
  if (!password || password.length < 24) {
    throw new Error("OWNER_BOOTSTRAP_PASSWORD_MISSING");
  }
  const result = await registerUser(
    {
      confirm_password: password,
      email,
      name: "Jeremy",
      password,
      username: "jeremy",
    },
    { emailVerified: true }
  );
  if (result.status !== 200 || result.userCreated !== true) {
    throw new Error("OWNER_CREATION_FAILED");
  }
  const created = await User.findOne({ email });
  if (created?.role !== "ADMIN") {
    throw new Error("OWNER_ROLE_MISMATCH");
  }
  console.log("EVE owner created using LibreChat registration service.");
})()
  .then(async () => {
    // The registration service initializes model indexes in the background.
    // Finish those writes before closing MongoDB; its imported timers outlive it.
    await Promise.all(
      Object.values(mongoose.models).map((model) => model.init())
    );
    await mongoose.disconnect();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error(
      "EVE owner bootstrap failed:",
      SAFE_ERROR.test(error.message) ? error.message : "BOOTSTRAP_ERROR"
    );
    try {
      await mongoose.disconnect();
    } finally {
      process.exit(1);
    }
  });
