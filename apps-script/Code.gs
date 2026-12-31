/**
 * Wishlist backend: Google Sheet + Apps Script web app.
 * Tabs: Wishlist (id, category, title, hint, price, url, options, hidden, position)
 *       Reservations (gift_id, token_hash, name, created_at, cancelled_at)
 * The `name` column is never read or written by this script.
 */

// ---- pure helpers (no Apps Script globals; unit-tested in src/lib/code-gs.test.ts)

function isTruthy_(value) {
  return value === true || /^(true|yes|1|x)$/i.test(String(value).trim());
}

function toIso_(value) {
  if (value === "" || value === null || value === undefined) return "";
  var date = value instanceof Date ? value : new Date(value);
  return isNaN(date.getTime()) ? String(value) : date.toISOString();
}

/** "title | url" per line -> [{title, url?}] */
function parseOptions_(text) {
  var options = [];
  String(text || "").split(/\r?\n/).forEach(function (line) {
    var parts = line.split("|");
    var title = parts[0].trim();
    if (!title) return;
    var url = parts.slice(1).join("|").trim();
    options.push(url ? { title: title, url: url } : { title: title });
  });
  return options;
}

/** One Wishlist row (object keyed by header) -> public gift, or null if skipped. */
function parseGiftRow_(row) {
  var id = String(row.id === undefined ? "" : row.id).trim();
  var title = String(row.title === undefined ? "" : row.title).trim();
  if (!id || !title || isTruthy_(row.hidden)) return null;
  var gift = { id: id, category: String(row.category || "").trim() || "Other", title: title };
  var hint = String(row.hint || "").trim();
  if (hint) gift.hint = hint;
  var price = row.price === "" || row.price === undefined ? NaN : Number(row.price);
  if (isFinite(price) && price >= 0) gift.price = price;
  var url = String(row.url || "").trim();
  if (url) gift.url = url;
  var options = parseOptions_(row.options);
  if (options.length) gift.options = options;
  return gift;
}

/** Rows -> visible gifts ordered by `position` (stable). */
function parseGifts_(rows) {
  var entries = [];
  rows.forEach(function (row, index) {
    var gift = parseGiftRow_(row);
    if (!gift) return;
    var position = Number(row.position);
    entries.push({ gift: gift, position: isFinite(position) && row.position !== "" ? position : Infinity, index: index });
  });
  entries.sort(function (a, b) {
    return a.position === b.position ? a.index - b.index : a.position < b.position ? -1 : 1;
  });
  return entries.map(function (entry) { return entry.gift; });
}

function isActive_(row) {
  return !!String(row.gift_id || "").trim() && !row.cancelled_at;
}

/** Reservation rows -> {giftId: latest reserve date} for active reservations. Never a name. */
function reservedMap_(rows) {
  var reserved = {};
  rows.forEach(function (row) {
    if (!isActive_(row)) return;
    var id = String(row.gift_id).trim();
    var date = toIso_(row.created_at);
    if (!reserved[id] || date > reserved[id]) reserved[id] = date;
  });
  return reserved;
}

/** Validates a POST body. Returns {ok, action, giftId, token} or {ok:false, error}. */
function validateRequest_(body) {
  if (!body || typeof body !== "object") return { ok: false, error: "bad_request" };
  if (body.action !== "reserve" && body.action !== "cancel") return { ok: false, error: "bad_action" };
  var giftId = typeof body.giftId === "string" ? body.giftId.trim() : "";
  var token = typeof body.token === "string" ? body.token : "";
  if (!giftId) return { ok: false, error: "bad_gift" };
  if (token.length < 16) return { ok: false, error: "bad_token" };
  return { ok: true, action: body.action, giftId: giftId, token: token };
}

/**
 * Decides what a reserve/cancel does against the current reservation rows.
 * Returns {ok:true, op:"append"} | {ok:true, op:"cancel", index} | {ok:false, error}.
 */
function decide_(rows, action, giftId, tokenHash) {
  var activeIndex = -1;
  rows.forEach(function (row, index) {
    if (activeIndex < 0 && isActive_(row) && String(row.gift_id).trim() === giftId) activeIndex = index;
  });
  if (action === "reserve") {
    return activeIndex >= 0 ? { ok: false, error: "already_reserved" } : { ok: true, op: "append" };
  }
  if (activeIndex < 0) return { ok: false, error: "not_reserved" };
  if (String(rows[activeIndex].token_hash) !== tokenHash) return { ok: false, error: "wrong_token" };
  return { ok: true, op: "cancel", index: activeIndex };
}

// ---- Apps Script glue

var WISHLIST_SHEET_ = "Wishlist";
var RESERVATIONS_SHEET_ = "Reservations";

function readRows_(name) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  var values = sheet.getDataRange().getValues();
  var headers = values.shift().map(function (h) { return String(h).trim(); });
  return values.map(function (cells) {
    var row = {};
    headers.forEach(function (h, i) { row[h] = cells[i]; });
    return row;
  });
}

function sha256Hex_(text) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ("0" + (b & 0xff).toString(16)).slice(-2); }).join("");
}

function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return json_({
    gifts: parseGifts_(readRows_(WISHLIST_SHEET_)),
    reserved: reservedMap_(readRows_(RESERVATIONS_SHEET_)),
  });
}

function doPost(e) {
  var body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: "bad_request" });
  }
  var request = validateRequest_(body);
  if (!request.ok) return json_(request);

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(RESERVATIONS_SHEET_);
    var rows = readRows_(RESERVATIONS_SHEET_);
    var gifts = parseGifts_(readRows_(WISHLIST_SHEET_));
    if (!gifts.some(function (g) { return g.id === request.giftId; })) {
      return json_({ ok: false, error: "unknown_gift" });
    }
    var tokenHash = sha256Hex_(request.token);
    var decision = decide_(rows, request.action, request.giftId, tokenHash);
    if (!decision.ok) return json_(decision);
    var now = new Date();
    if (decision.op === "append") {
      sheet.appendRow([request.giftId, tokenHash, "", now, ""]);
    } else {
      var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
      // +2: header row, then 1-based rows
      sheet.getRange(decision.index + 2, headers.indexOf("cancelled_at") + 1).setValue(now);
    }
    SpreadsheetApp.flush();
    return json_({ ok: true });
  } finally {
    lock.releaseLock();
  }
}
