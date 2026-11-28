/**
 * Local Express Runner (Optional Fallback / Fast Local Testing)
 * Serves public/ frontend + /api/agent/execute on http://localhost:8080
 */
const path = require("path");
const express = require("express");
const { app } = require("./index");

const PORT = process.env.PORT || 8080;
app.use(express.static(path.join(__dirname, "..", "public")));

app.listen(PORT, () => {
  console.log("\n🚀 ScreenCo-Pilot running locally at: http://localhost:" + PORT);
  console.log("   Health Check: http://localhost:" + PORT + "/api/health\n");
});
