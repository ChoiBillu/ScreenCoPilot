/**
 * Quick End-to-End Smoke Test for ScreenCo-Pilot
 * Run: node test_agent.js [BASE_URL]
 * Example: node test_agent.js http://localhost:8080
 * Example: node test_agent.js https://your-project-id.web.app
 */

const baseUrl = (process.argv[2] || "http://localhost:8080").replace(/\/$/, "");

async function runTest() {
  console.log("\n1) Checking backend health at " + baseUrl + "/api/health ...");
  const healthRes = await fetch(baseUrl + "/api/health");
  const health = await healthRes.json();
  console.log("   Health:", health);

  if (!health.hasGeminiKey || !health.hasAppsScriptUrl) {
    console.error("\n❌ Missing GEMINI_API_KEY or APPS_SCRIPT_URL in functions/.env!");
    process.exit(1);
  }

  console.log("\n2) Sending simulated pending-payment agent command...");
  const testCommand =
    "Here is a table on my screen: " +
    "1) Ali Raza | ali.raza.demo@example.com | PKR 5,000 | Pending. " +
    "2) Sara Khan | sara.khan.demo@example.com | PKR 3,500 | Paid. " +
    "Find everyone whose payment is pending, draft a polite warning email in Gmail, log them in our Google Sheet, and schedule a follow-up reminder on Google Calendar for tomorrow at 10 AM.";

  const res = await fetch(baseUrl + "/api/agent/execute", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ command: testCommand })
  });

  const data = await res.json();
  console.log("\n3) Response:");
  console.log(JSON.stringify(data, null, 2));

  if (data.success && data.actions && data.actions.length >= 3) {
    console.log("\n✅ END-TO-END SUCCESS! Open Gmail Drafts, Google Sheets (ScreenCoPilot_Logs), and Google Calendar to verify.");
  } else {
    console.log("\n⚠️ Test finished with warnings—check logs above.");
  }
}

runTest().catch((err) => {
  console.error("❌ Test failed:", err);
  process.exit(1);
});
