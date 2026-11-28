# ScreenCo-Pilot — 10-Minute Setup & 3-Minute Stage Demo Checklist
**GDG on Campus FAST CFD — Google AI Agentathon 2026**
Team: Rana Riasat Ali Khan, Muhammad Bilal, Muhammad Hussnain

---

## PART A: 10-Minute Deployment Speedrun

### 1. Deploy Google Workspace Action Layer (2 mins)
1. Create a Google Sheet with demo payment data:
   - Columns: `Name | Email | Amount | Status`
   - Add 3–4 rows (2 `Pending`, 2 `Paid`, using real/demo emails).
2. Inside that Google Sheet, click **Extensions -> Apps Script**.
3. Delete existing code, paste `google-apps-script/Code.gs`, and click **Save**.
4. Click **Deploy -> New deployment -> Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
5. Click **Deploy**, click **Authorize access** (Advanced -> Go to project -> Allow Gmail, Sheets, Calendar).
6. Copy the **Web App URL** (ends with `/exec`).

### 2. Configure Keys & Install Backend Dependencies (2 mins)
```bash
cd screencopilot/functions
cp .env.example .env
# Edit functions/.env and paste GEMINI_API_KEY + APPS_SCRIPT_URL
npm install
```

### 3. Test Locally First (1 min)
```bash
# Inside screencopilot/functions
npm start
# Open http://localhost:8080 OR run in another terminal:
node ../test_agent.js http://localhost:8080
```

### 4. Deploy Live to Firebase Hosting + Cloud Functions (3 mins)
1. In Firebase Console, create/select a project and copy its **Project ID**.
2. Paste your Project ID into `screencopilot/.firebaserc`.
3. Enable **Firestore Database** (optional bonus for live audit logs).
4. From `screencopilot/`, run:
```bash
firebase login
firebase deploy
```
5. Open your live `https://YOUR_PROJECT_ID.web.app` URL in Chrome and click **Install App** to launch it as a floating PWA window!

> **Emergency Stage Backup:** If your Firebase project doesn't have the Blaze plan linked for Cloud Functions before 2:00 PM, run `cd functions && npm start` and demo directly on `http://localhost:8080` (still 100% Google Gemini + Google Apps Script Workspace + PWA!).

---

## PART B: 3-Minute Live Stage Demo Script
- **0:00 – 0:30 (Hook):** "Every student society and SME wastes hours reading tables and manually switching between Sheets, Gmail, and Calendar. Meet **ScreenCo-Pilot** — a 100% Pure Google & Firebase live screen-and-voice agent."
- **0:30 – 1:00 (Live Setup):** Show the Google Sheet with pending payments on the left half of the screen, and the installed **ScreenCo-Pilot PWA floating window** on the right. Click **Share Screen** -> pick the Google Sheet tab.
- **1:00 – 1:45 (Live Execution):** Click **Speak Command** (or **Load Demo Prompt** if stage mic is noisy) and run:
  > *"Scan this screen, find everyone whose payment is pending, draft polite warning emails in Gmail, log them in our Google Sheet, and schedule a follow-up reminder on Google Calendar for tomorrow at 10 AM."*
- **1:45 – 2:40 (Proof of Real Execution):** Watch the live step-by-step tool badges turn green, then click directly into:
  1. **Gmail -> Drafts** (show personalized polite warning drafts only for Pending rows).
  2. **Google Sheets -> `ScreenCoPilot_Logs` tab** (show timestamped auto-logged entries).
  3. **Google Calendar -> Tomorrow 10:00 AM** (show scheduled follow-up reminder).
- **2:40 – 3:00 (Architecture & Close):** Highlight **100% Pure Google Stack**: Firebase Hosting PWA -> Firebase Cloud Functions -> Gemini 2.5 Flash Multimodal Vision + Native Function Calling -> Google Apps Script -> Gmail/Sheets/Calendar + Firestore Logs.
