// Guardiano dei riassunti di Pilù (Google Apps Script, app web).
// Parla con Gemini e risponde solo a chi è entrato in Pilù con Gmail o Outlook.
// Senza chiave: usa l'accesso Google di chi ha creato lo script, con il progetto gratuito di AI Studio.
// Se un giorno serve una chiave, va nelle Proprietà dello script (GEMINI_KEY), mai nel codice.
var GOOGLE_CLIENT_ID = '437706403943-dhap195ml1rq2krors1jaamg89fcumsc.apps.googleusercontent.com';
var GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
var PROGETTO = 'gen-lang-client-0513941976'; // progetto "Default Gemini Project" di AI Studio, senza fatturazione: solo il gratis
var AL_GIORNO = 300;   // richieste al giorno per persona
var DEMO_AL_GIORNO = 60; // richieste al giorno in tutto per la prova senza account

function doPost(e) {
  try {
    var d = JSON.parse(e.postData.contents);
    var percorso = String(d.percorso || '');
    // solo l'elenco dei modelli e i riassunti: nient'altro passa
    if (percorso !== '/models?pageSize=200' && !/^\/models\/gemini-[\w.-]+:generateContent$/.test(percorso)) return risposta(400, 'percorso');
    if (String(d.corpo || '').length > 40000) return risposta(413, 'troppo lungo'); // una mail riassunta sta sotto i 15.000 caratteri
    var chi = verifica(d.tipo, String(d.token || ''));
    if (!chi) return risposta(401, 'accesso');
    if (!conta(chi, d.tipo === 'demo' ? DEMO_AL_GIORNO : AL_GIORNO)) return risposta(429, 'limite di oggi');
    var r = UrlFetchApp.fetch(GEMINI + percorso, {
      method: d.corpo ? 'post' : 'get',
      contentType: 'application/json',
      headers: accesso(),
      payload: d.corpo || undefined,
      muteHttpExceptions: true,
    });
    return risposta(r.getResponseCode(), r.getContentText());
  } catch (err) {
    return risposta(500, String(err));
  }
}

// Chi chiede: l'indirizzo di chi è entrato in Pilù (il controllo resta valido 10 minuti), 'demo' per la prova.
function verifica(tipo, token) {
  if (tipo === 'demo') return 'demo';
  if (!token || token.length > 4000) return null;
  var cache = CacheService.getScriptCache();
  var chiave = 'v' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token));
  var noto = cache.get(chiave);
  if (noto) return noto;
  var chi = null;
  if (tipo === 'google') {
    var g = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
    if (g.getResponseCode() === 200) {
      var info = JSON.parse(g.getContentText());
      if (info.aud === GOOGLE_CLIENT_ID || info.azp === GOOGLE_CLIENT_ID) chi = info.email || info.sub;
    }
  } else if (tipo === 'ms') {
    var m = UrlFetchApp.fetch('https://graph.microsoft.com/v1.0/me?$select=id', { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
    if (m.getResponseCode() === 200) chi = 'ms:' + JSON.parse(m.getContentText()).id;
  }
  if (chi) cache.put(chiave, chi, 600);
  return chi;
}

function conta(chi, massimo) {
  var cache = CacheService.getScriptCache();
  var k = 'n' + Utilities.base64EncodeWebSafe(chi).slice(0, 200) + new Date().toISOString().slice(0, 10);
  var n = Number(cache.get(k) || 0) + 1;
  if (n > massimo) return false;
  cache.put(k, String(n), 21600);
  return true;
}

function risposta(stato, testo) {
  return ContentService.createTextOutput(JSON.stringify({ stato: stato, testo: testo })).setMimeType(ContentService.MimeType.JSON);
}

// La chiave se c'è, altrimenti l'accesso Google dello script (nessun segreto da custodire).
function accesso() {
  var k = PropertiesService.getScriptProperties().getProperty('GEMINI_KEY');
  return k ? { 'x-goog-api-key': k } : { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': PROGETTO };
}

// Da lanciare una volta dall'editor: chiede i permessi e controlla che Gemini risponda.
function prova() {
  var r = UrlFetchApp.fetch(GEMINI + '/models?pageSize=1', { headers: accesso(), muteHttpExceptions: true });
  Logger.log('Gemini risponde: ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 300));
}
