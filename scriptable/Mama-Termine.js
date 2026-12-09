// Mama-Termine – überträgt die Arzttermine aus dem Kalender ins Mama-Dashboard (Supabase)
// Der Kalender bleibt die Quelle: Änderungen und Löschungen werden beim nächsten Lauf übernommen.
const SB_URL = "https://reithvwizkydktydpwni.supabase.co"
const SB_KEY = "sb_publishable_BhaAQzt8wwHf2RZctuwhIA_MPz2nkvj"
const K_MAIL = "schichtplaner_email", K_PW = "schichtplaner_pw"   // gleicher Login wie Schichtkalender
const K_CAL = "mama_kalender_id"
const MONATE_ZURUECK = 12, MONATE_VOR = 12
const PREFIX = /^\s*Oma\s*[:\-–]?\s*/i   // "Oma Kardiologe" → "Kardiologe"

// ---------- Login ----------
async function login() {
  let email = Keychain.contains(K_MAIL) ? Keychain.get(K_MAIL) : null
  let pw = Keychain.contains(K_PW) ? Keychain.get(K_PW) : null
  if (!email || !pw) {
    if (!config.runsInApp) throw new Error("Bitte das Skript einmal in Scriptable starten und anmelden.")
    const a = new Alert()
    a.title = "Schichtplaner-Login"
    a.message = "Gleiche Zugangsdaten wie im Schichtplaner. Werden sicher im Schlüsselbund gespeichert."
    a.addTextField("E-Mail", email || "")
    a.addSecureTextField("Passwort", "")
    a.addAction("Anmelden"); a.addCancelAction("Abbrechen")
    if (await a.present() === -1) throw new Error("Abgebrochen")
    email = a.textFieldValue(0).trim(); pw = a.textFieldValue(1)
    Keychain.set(K_MAIL, email); Keychain.set(K_PW, pw)
  }
  const r = new Request(`${SB_URL}/auth/v1/token?grant_type=password`)
  r.method = "POST"
  r.headers = { apikey: SB_KEY, "Content-Type": "application/json" }
  r.body = JSON.stringify({ email, password: pw })
  const j = await r.loadJSON()
  if (!j.access_token) throw new Error("Anmeldung fehlgeschlagen: " + (j.error_description || j.msg || "unbekannt"))
  return j.access_token
}

async function api(token, path, method = "GET", body = null, extra = {}) {
  const r = new Request(SB_URL + path)
  r.method = method
  r.headers = { apikey: SB_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...extra }
  if (body) r.body = JSON.stringify(body)
  const txt = await r.loadString()
  if (r.response.statusCode >= 300) throw new Error(`Fehler ${r.response.statusCode}: ${txt}`)
  return txt ? JSON.parse(txt) : null
}

// ---------- Kalender wählen (einmalig) ----------
async function kalender() {
  if (Keychain.contains(K_CAL)) {
    const id = Keychain.get(K_CAL)
    const cal = (await Calendar.forEvents()).find(c => c.identifier === id)
    if (cal) return cal
  }
  if (!config.runsInApp) throw new Error("Bitte das Skript einmal in Scriptable starten und den Kalender wählen.")
  const [cal] = await Calendar.presentPicker(false)
  Keychain.set(K_CAL, cal.identifier)
  return cal
}

// ---------- Ablauf ----------
const token = await login()
const ok = await api(token, "/rest/v1/rpc/mama_claim", "POST", {})
if (!ok) throw new Error("Dieser Login hat keinen Zugriff aufs Mama-Dashboard.")

const cal = await kalender()
const von = new Date(); von.setMonth(von.getMonth() - MONATE_ZURUECK)
const bis = new Date(); bis.setMonth(bis.getMonth() + MONATE_VOR)
const events = await CalendarEvent.between(von, bis, [cal])

const rows = events.map(e => ({
  uid: e.identifier + "_" + e.startDate.toISOString(),
  titel: (e.title || "Termin").replace(PREFIX, "") || "Termin",
  start: e.startDate.toISOString(),
  ende: e.endDate ? e.endDate.toISOString() : null,
  ganztag: !!e.isAllDay,
  ort: e.location || null,
  notiz: e.notes || null,
  synced_at: new Date().toISOString(),
}))

if (rows.length) {
  await api(token, "/rest/v1/mama_termine?on_conflict=uid", "POST", rows,
    { Prefer: "resolution=merge-duplicates,return=minimal" })
}
// Termine im Zeitraum entfernen, die es im Kalender nicht mehr gibt
let del = `/rest/v1/mama_termine?start=gte.${encodeURIComponent(von.toISOString())}&start=lte.${encodeURIComponent(bis.toISOString())}`
if (rows.length) del += `&uid=not.in.(${rows.map(r => '"' + encodeURIComponent(r.uid.replace(/"/g, "")) + '"').join(",")})`
await api(token, del, "DELETE", null, { Prefer: "return=minimal" })

const msg = `${rows.length} Termine aus „${cal.title}“ übertragen.`
if (config.runsInApp) {
  const a = new Alert(); a.title = "Mama-Termine ✓"; a.message = msg; a.addAction("OK"); await a.present()
} else {
  console.log(msg)
}
Script.complete()
