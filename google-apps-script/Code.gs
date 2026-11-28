/**
 * ScreenCo-Pilot — Google Workspace Action Layer (Apps Script Web App)
 * Deploy directly from your Google Sheet: Extensions -> Apps Script -> Deploy -> Web App
 * Execute as: Me | Who has access: Anyone
 */

// Health check endpoint to verify deployment in browser
function doGet() {
  return jsonResponse({
    status: "online",
    service: "ScreenCo-Pilot Google Workspace Action Layer",
    timestamp: new Date().toISOString()
  });
}

// Main webhook called by our Firebase Cloud Function when Gemini triggers tools
function doPost(e) {
  try {
    var payload = JSON.parse(e.postData.contents);
    var action = payload.action;
    var args = payload.args || {};

    if (action === "draft_gmail") {
      return jsonResponse(handleDraftGmail(args));
    }
    if (action === "append_sheet_row") {
      return jsonResponse(handleAppendSheetRow(args));
    }
    if (action === "create_calendar_event") {
      return jsonResponse(handleCreateCalendarEvent(args));
    }

    return jsonResponse({ success: false, error: "Unknown action: " + action });
  } catch (err) {
    return jsonResponse({ success: false, error: err.toString() });
  }
}

// Tool 1: Creates a real draft email in Gmail
function handleDraftGmail(args) {
  var to = args.to || "";
  var subject = args.subject || "Payment Follow-Up Reminder";
  var body = args.body || "";

  if (!to) {
    return { success: false, error: "Missing recipient email address." };
  }

  var draft = GmailApp.createDraft(to, subject, body);
  return {
    success: true,
    action: "draft_gmail",
    draftId: draft.getId(),
    to: to,
    subject: subject,
    message: "Gmail draft created for " + to
  };
}

// Tool 2: Appends a structured log row to "ScreenCoPilot_Logs" sheet tab
function handleAppendSheetRow(args) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetName = "ScreenCoPilot_Logs";
  var sheet = ss.getSheetByName(sheetName);

  // Auto-create dedicated log sheet so we never overwrite the demo source table
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    sheet.appendRow(["Timestamp", "Name", "Email", "Amount", "Status", "Notes"]);
    sheet.getRange(1, 1, 1, 6).setFontWeight("bold");
  }

  var row = [
    new Date().toLocaleString("en-PK", { timeZone: "Asia/Karachi" }),
    args.name || "N/A",
    args.email || "N/A",
    args.amount || "N/A",
    args.status || "Pending",
    args.notes || "Logged autonomously by ScreenCo-Pilot"
  ];

  sheet.appendRow(row);
  return {
    success: true,
    action: "append_sheet_row",
    sheetName: sheetName,
    rowNumber: sheet.getLastRow(),
    row: row,
    message: "Logged " + row[1] + " in Google Sheet (" + sheetName + ")"
  };
}

// Tool 3: Schedules a real event on the user's primary Google Calendar
function handleCreateCalendarEvent(args) {
  var title = args.title || "ScreenCo-Pilot Follow-Up";
  var description = args.description || "Scheduled autonomously by ScreenCo-Pilot.";
  var durationMinutes = Number(args.durationMinutes) || 30;

  var startDate = args.startTimeISO ? new Date(args.startTimeISO) : new Date(Date.now() + 86400000);
  if (isNaN(startDate.getTime())) {
    startDate = new Date(Date.now() + 86400000);
  }
  var endDate = new Date(startDate.getTime() + durationMinutes * 60000);

  var event = CalendarApp.getDefaultCalendar().createEvent(title, startDate, endDate, {
    description: description
  });

  return {
    success: true,
    action: "create_calendar_event",
    eventId: event.getId(),
    title: title,
    startTime: startDate.toISOString(),
    endTime: endDate.toISOString(),
    message: "Scheduled calendar event: " + title
  };
}

// Helper: returns standard JSON ContentService response
function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
