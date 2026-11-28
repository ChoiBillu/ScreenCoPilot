require("dotenv").config();
const express = require("express");
const cors = require("cors");
const { initializeApp, getApps } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { onRequest } = require("firebase-functions/v2/https");
const { GoogleGenAI, Type } = require("@google/genai");

if (!getApps().length) {
  initializeApp();
}

const app = express();
app.use(cors({ origin: true }));
app.use(express.json({ limit: "20mb" }));

const MODEL_NAME = process.env.GEMINI_MODEL || "gemini-3.5-flash";

const WORKSPACE_TOOLS = [
  {
    functionDeclarations: [
      {
        name: "draft_gmail",
        description: "Creates a draft email in Gmail. Call once per recipient.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            to: { type: Type.STRING, description: "Recipient email address extracted from screen or prompt." },
            subject: { type: Type.STRING, description: "Clear, polite email subject line." },
            body: { type: Type.STRING, description: "Polite, professional email body including name and pending amount." }
          },
          required: ["to", "subject", "body"]
        }
      },
      {
        name: "append_sheet_row",
        description: "Logs a student/client record into the Google Sheet ScreenCoPilot_Logs tab. Call once per person.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING, description: "Full name of the person." },
            email: { type: Type.STRING, description: "Email address of the person." },
            amount: { type: Type.STRING, description: "Payment amount with currency if shown." },
            status: { type: Type.STRING, description: "Payment status, e.g., Pending." },
            notes: { type: Type.STRING, description: "Short action note, e.g., Reminder email drafted." }
          },
          required: ["name", "email", "amount", "status"]
        }
      },
      {
        name: "create_calendar_event",
        description: "Schedules a reminder or follow-up event on Google Calendar.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING, description: "Event title." },
            startTimeISO: {
              type: Type.STRING,
              description: "ISO 8601 start date-time with Pakistan timezone offset (+05:00), e.g. 2026-04-12T10:00:00+05:00"
            },
            durationMinutes: { type: Type.NUMBER, description: "Duration in minutes (default 30)." },
            description: { type: Type.STRING, description: "Event details listing who needs follow-up." }
          },
          required: ["title", "startTimeISO"]
        }
      }
    ]
  }
];

async function callAppsScript(action, args) {
  const url = process.env.APPS_SCRIPT_URL;
  if (!url || url.includes("PASTE_YOUR")) {
    throw new Error("APPS_SCRIPT_URL is not configured in functions/.env");
  }
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, args }),
    redirect: "follow"
  });
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error("Apps Script returned non-JSON. Ensure Web App access is 'Anyone'. Raw: " + text.slice(0, 200));
  }
}

async function saveExecutionLog(logData) {
  try {
    const db = getFirestore();
    await db.collection("agent_logs").add({
      ...logData,
      createdAt: FieldValue.serverTimestamp()
    });
  } catch (err) {
    console.warn("Firestore log skipped:", err.message);
  }
}

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    service: "ScreenCo-Pilot Firebase Backend",
    model: MODEL_NAME,
    hasGeminiKey: Boolean(process.env.GEMINI_API_KEY && !process.env.GEMINI_API_KEY.includes("PASTE_YOUR")),
    hasAppsScriptUrl: Boolean(process.env.APPS_SCRIPT_URL && !process.env.APPS_SCRIPT_URL.includes("PASTE_YOUR"))
  });
});

async function handleAgentExecute(req, res) {
  const startedAt = Date.now();
  try {
    const { command, imageBase64, audioBase64, audioMimeType } = req.body || {};

    if ((!command || !command.trim()) && !audioBase64) {
      return res.status(400).json({ success: false, error: "Please provide a voice recording or text command." });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey.includes("PASTE_YOUR")) {
      return res.status(500).json({ success: false, error: "GEMINI_API_KEY is missing in functions/.env" });
    }

    const ai = new GoogleGenAI({ apiKey });

    const nowPK = new Date().toLocaleString("en-CA", {
      timeZone: "Asia/Karachi",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    });

    const systemInstruction = [
      "You are ScreenCo-Pilot, an autonomous Google Workspace AI Agent built for FAST CFD.",
      "Current local date & time in Pakistan (UTC+05:00): " + nowPK + ".",
      "If an audio recording is attached, listen carefully to the spoken voice command first.",
      "Carefully read every visible row, name, email, amount, and status from the attached screenshot.",
      "Execute ALL requested Google Workspace actions immediately using your native tools:",
      "- Call draft_gmail once per matching person.",
      "- Call append_sheet_row once per matching person.",
      "- Call create_calendar_event when a reminder/follow-up is requested, using +05:00 timezone offset.",
      "Do NOT ask for confirmation. Execute the tools now, then provide a concise bullet-point summary (including what you heard if voice was used)."
    ].join("\n");

    const userParts = [];
    if (command && command.trim()) {
      userParts.push({ text: "User Command: " + command.trim() });
    } else {
      userParts.push({ text: "Listen to the attached voice command audio and execute every requested Workspace action using the attached screenshot." });
    }

    if (audioBase64) {
      const cleanAudio = audioBase64.replace(/^data:audio\/[^;]+;base64,/, "");
      const cleanMime = (audioMimeType || "audio/webm").split(";")[0];
      userParts.push({ inlineData: { mimeType: cleanMime, data: cleanAudio } });
    }

    if (imageBase64) {
      const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, "");
      userParts.push({ inlineData: { mimeType: "image/jpeg", data: cleanBase64 } });
    }

    const contents = [{ role: "user", parts: userParts }];
    const executedActions = [];
    let finalSummary = "";

    for (let step = 0; step < 3; step++) {
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents,
        config: {
          systemInstruction,
          tools: WORKSPACE_TOOLS,
          temperature: 0.2
        }
      });

      const functionCalls = response.functionCalls;
      if (!functionCalls || functionCalls.length === 0) {
        finalSummary = response.text || "Completed requested actions.";
        break;
      }

      if (response.candidates && response.candidates[0] && response.candidates[0].content) {
        contents.push(response.candidates[0].content);
      }

      const toolResponseParts = [];
      for (const call of functionCalls) {
        let toolResult;
        try {
          toolResult = await callAppsScript(call.name, call.args || {});
        } catch (toolErr) {
          toolResult = { success: false, error: toolErr.message };
        }
        executedActions.push({ tool: call.name, args: call.args || {}, result: toolResult });
        toolResponseParts.push({ functionResponse: { name: call.name, response: toolResult } });
      }
      contents.push({ role: "user", parts: toolResponseParts });
    }

    const durationMs = Date.now() - startedAt;
    await saveExecutionLog({
      command: (command && command.trim()) || "[Multimodal Voice Command]",
      model: MODEL_NAME,
      hadScreenshot: Boolean(imageBase64),
      hadAudio: Boolean(audioBase64),
      actionsCount: executedActions.length,
      executedActions,
      summary: finalSummary,
      durationMs
    });

    return res.json({ success: true, model: MODEL_NAME, summary: finalSummary, actions: executedActions, durationMs });
  } catch (err) {
    console.error("Agent Execution Error:", err);
    return res.status(500).json({ success: false, error: err.message || "Internal agent error" });
  }
}

app.post("/api/agent/execute", handleAgentExecute);
app.post("/agent/execute", handleAgentExecute);

exports.api = onRequest({ cors: true, timeoutSeconds: 120, memory: "512MiB" }, app);
exports.app = app;
