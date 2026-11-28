require("dotenv").config();
const fs = require("fs");
const path = require("path");

async function main() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.includes("PASTE_YOUR")) {
    console.error("❌ GEMINI_API_KEY missing in functions/.env");
    process.exit(1);
  }

  console.log("🔍 Checking exact Gemini Flash models available for your API key...");
  const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models?key=" + apiKey);
  const data = await res.json();
  const models = (data.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""));

  const flashModels = models.filter(
    (m) => m.includes("flash") && !m.includes("tts") && !m.includes("image") && !m.includes("embedding") && !m.includes("2.5-flash")
  );
  console.log("   Available Flash models:", flashModels.length ? flashModels.join(", ") : models.slice(0, 8).join(", "));

  // Pick the newest supported Flash model automatically
  const chosenModel =
    flashModels.find((m) => /^gemini-3(\.\d+)?-flash$/.test(m)) ||
    flashModels.find((m) => m.startsWith("gemini-3") && m.includes("flash") && !m.includes("lite")) ||
    flashModels.find((m) => m === "gemini-flash-latest") ||
    flashModels[0] ||
    "gemini-3.0-flash";

  console.log("✅ Selected Active Model:", chosenModel);

  // Save GEMINI_MODEL into functions/.env
  let envContent = fs.existsSync(".env") ? fs.readFileSync(".env", "utf8") : "";
  if (envContent.includes("GEMINI_MODEL=")) {
    envContent = envContent.replace(/GEMINI_MODEL=.*/g, "GEMINI_MODEL=" + chosenModel);
  } else {
    envContent = envContent.trimEnd() + "\nGEMINI_MODEL=" + chosenModel + "\n";
  }
  fs.writeFileSync(".env", envContent, "utf8");

  // 1. Upgrade functions/index.js (Gemini 3 Flash + Multimodal Vision + Audio + Firebase Admin v14)
  const newIndexJs = `require("dotenv").config();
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

const MODEL_NAME = process.env.GEMINI_MODEL || "${chosenModel}";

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
    ].join("\\n");

    const userParts = [];
    if (command && command.trim()) {
      userParts.push({ text: "User Command: " + command.trim() });
    } else {
      userParts.push({ text: "Listen to the attached voice command audio and execute every requested Workspace action using the attached screenshot." });
    }

    if (audioBase64) {
      const cleanAudio = audioBase64.replace(/^data:audio\\/[^;]+;base64,/, "");
      const cleanMime = (audioMimeType || "audio/webm").split(";")[0];
      userParts.push({ inlineData: { mimeType: cleanMime, data: cleanAudio } });
    }

    if (imageBase64) {
      const cleanBase64 = imageBase64.replace(/^data:image\\/[a-zA-Z+]+;base64,/, "");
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
`;
  fs.writeFileSync("index.js", newIndexJs, "utf8");
  console.log("✅ Updated functions/index.js (Multimodal Audio + Vision + " + chosenModel + ")");

  // 2. Upgrade public/index.html Voice Recording (Native MediaRecorder -> Works in Opera, Chrome, Edge!)
  const htmlPath = path.join("..", "public", "index.html");
  let html = fs.readFileSync(htmlPath, "utf8");
  html = html.replace(/Gemini 2\.5 Flash/g, "Gemini Flash Multimodal");

  // Replace old SpeechRecognition block + executeAgent with MediaRecorder Audio + Vision
  const oldVoiceRegex = /let recognition = null;[\s\S]*?micBtn\.addEventListener\("click", toggleVoiceInput\);/;
  const newVoiceBlock = `let mediaRecorder = null;
    let audioChunks = [];
    let micStream = null;
    let isListening = false;
    let deferredInstallPrompt = null;

    const DEMO_COMMAND =
      "Scan this screen, find everyone whose payment is pending, draft polite warning emails in Gmail, log them in our Google Sheet, and schedule a follow-up reminder on Google Calendar for tomorrow at 10 AM.";

    function addLog(tag, htmlMessage, level) {
      const item = document.createElement("div");
      item.className = "log-item " + (level || "");
      const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      item.innerHTML =
        '<div class="log-meta"><span>' + tag + "</span><span>" + time + "</span></div>" +
        "<div>" + htmlMessage + "</div>";
      logFeed.prepend(item);
    }

    async function startScreenShare() {
      try {
        mediaStream = await navigator.mediaDevices.getDisplayMedia({ video: { cursor: "always" }, audio: false });
        screenVideo.srcObject = mediaStream;
        screenVideo.style.display = "block";
        videoPlaceholder.style.display = "none";
        screenDot.classList.add("live");
        screenStatus.textContent = "Screen Live";
        stopShareBtn.disabled = false;
        mediaStream.getVideoTracks()[0].addEventListener("ended", stopScreenShare);
        screenVideo.onloadedmetadata = () => {
          resLabel.textContent = screenVideo.videoWidth + "x" + screenVideo.videoHeight;
        };
        addLog("VISION", "Live screen stream connected.", "success");
      } catch (err) {
        addLog("VISION", "Screen share cancelled or blocked: " + err.message, "warn");
      }
    }

    function stopScreenShare() {
      if (mediaStream) {
        mediaStream.getTracks().forEach((t) => t.stop());
        mediaStream = null;
      }
      screenVideo.srcObject = null;
      screenVideo.style.display = "none";
      videoPlaceholder.style.display = "block";
      screenDot.classList.remove("live");
      screenStatus.textContent = "Screen Off";
      resLabel.textContent = "No feed";
      stopShareBtn.disabled = true;
    }

    function captureFrameBase64() {
      if (!mediaStream || !screenVideo.videoWidth) return null;
      const maxWidth = 1280;
      const scale = Math.min(1, maxWidth / screenVideo.videoWidth);
      captureCanvas.width = Math.round(screenVideo.videoWidth * scale);
      captureCanvas.height = Math.round(screenVideo.videoHeight * scale);
      const ctx = captureCanvas.getContext("2d");
      ctx.drawImage(screenVideo, 0, 0, captureCanvas.width, captureCanvas.height);
      return captureCanvas.toDataURL("image/jpeg", 0.78);
    }

    // Native Browser Audio Recording -> Sent directly to Gemini Multimodal Audio (works in Opera, Chrome & Edge!)
    async function toggleVoiceInput() {
      if (isListening && mediaRecorder) {
        mediaRecorder.stop();
        return;
      }

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        addLog("VOICE", "Microphone API unavailable. Ensure you are on localhost or HTTPS.", "error");
        return;
      }

      try {
        micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        audioChunks = [];
        const preferredType = MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : (MediaRecorder.isTypeSupported("audio/mp4") ? "audio/mp4" : "");
        mediaRecorder = preferredType ? new MediaRecorder(micStream, { mimeType: preferredType }) : new MediaRecorder(micStream);

        mediaRecorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) audioChunks.push(e.data);
        };

        mediaRecorder.onstop = () => {
          isListening = false;
          micBtn.classList.remove("listening");
          micBtn.textContent = "Speak Command";
          micStatus.textContent = "Processing voice...";
          if (micStream) {
            micStream.getTracks().forEach((t) => t.stop());
            micStream = null;
          }
          const mimeType = mediaRecorder.mimeType || "audio/webm";
          const blob = new Blob(audioChunks, { type: mimeType });
          const reader = new FileReader();
          reader.onloadend = () => {
            micStatus.textContent = "Ready";
            addLog("VOICE", "Captured voice audio (" + Math.round(blob.size / 1024) + " KB). Sending directly to Gemini Multimodal...", "success");
            executeAgent({ audioBase64: reader.result, audioMimeType: mimeType });
          };
          reader.readAsDataURL(blob);
        };

        mediaRecorder.start();
        isListening = true;
        micBtn.classList.add("listening");
        micBtn.textContent = "Stop & Send Voice";
        micStatus.textContent = "Recording...";
        addLog("VOICE", "Microphone live! Speak your command clearly, then click <strong>Stop & Send Voice</strong>.", "");
      } catch (err) {
        addLog("VOICE", "Microphone access denied or unavailable: " + err.message, "error");
      }
    }

    async function executeAgent(voicePayload) {
      const hasVoice = Boolean(voicePayload && voicePayload.audioBase64);
      const command = hasVoice ? "" : commandInput.value.trim();

      if (!command && !hasVoice) {
        addLog("INPUT", "Please speak a voice command or type text first.", "warn");
        return;
      }

      runBtn.disabled = true;
      runBtn.textContent = "Agent Running...";
      summaryBox.style.display = "none";

      const imageBase64 = captureFrameBase64();
      if (imageBase64) {
        addLog("SNAPSHOT", "Captured live screen (" + Math.round(imageBase64.length / 1024) + " KB JPEG). Sending to Gemini Multimodal...", "");
      } else {
        addLog("SNAPSHOT", "No active screen share. Sending command without screenshot...", "warn");
      }

      try {
        const res = await fetch("/api/agent/execute", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            command,
            imageBase64,
            audioBase64: hasVoice ? voicePayload.audioBase64 : null,
            audioMimeType: hasVoice ? voicePayload.audioMimeType : null
          })
        });

        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || "Request failed with status " + res.status);
        }

        if (Array.isArray(data.actions) && data.actions.length > 0) {
          data.actions.forEach((act) => {
            const ok = act.result && act.result.success;
            const icon =
              act.tool === "draft_gmail" ? "GMAIL DRAFT" :
              act.tool === "append_sheet_row" ? "GOOGLE SHEETS" :
              act.tool === "create_calendar_event" ? "GOOGLE CALENDAR" : act.tool;
            const detail = ok
              ? (act.result.message || JSON.stringify(act.args))
              : ("Failed: " + (act.result && act.result.error ? act.result.error : "Unknown error"));
            addLog(icon, detail, ok ? "success" : "error");
          });
        } else {
          addLog("AGENT", "Gemini responded without triggering Workspace tools.", "warn");
        }

        summaryBox.textContent = "Gemini (" + (data.model || "Flash") + " • " + (data.durationMs / 1000).toFixed(1) + "s):\\n" + data.summary;
        summaryBox.style.display = "block";
      } catch (err) {
        addLog("ERROR", err.message, "error");
      } finally {
        runBtn.disabled = false;
        runBtn.textContent = "Execute Agent";
      }
    }

    shareBtn.addEventListener("click", startScreenShare);
    stopShareBtn.addEventListener("click", stopScreenShare);
    demoPromptBtn.addEventListener("click", () => {
      commandInput.value = DEMO_COMMAND;
      addLog("DEMO", "Loaded primary hackathon demo prompt.", "");
    });
    micBtn.addEventListener("click", toggleVoiceInput);`;

  if (!oldVoiceRegex.test(html)) {
    throw new Error("Could not patch public/index.html automatically.");
  }
  html = html.replace(oldVoiceRegex, newVoiceBlock);
  fs.writeFileSync(htmlPath, html, "utf8");
  console.log("✅ Updated public/index.html (Multimodal Voice Recording works in Opera, Chrome & Edge!)");
}

main().catch((e) => {
  console.error("❌ Fix failed:", e);
  process.exit(1);
});
