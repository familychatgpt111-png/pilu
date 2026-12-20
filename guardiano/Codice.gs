// Guardiano dei riassunti di Pilù (Google Apps Script, app web).
// Parla con Gemini e risponde solo a chi è entrato in Pilù con Gmail o Outlook.
// Senza chiave: usa l'accesso Google di chi ha creato lo script, con il progetto gratuito di AI Studio.
// Se un giorno serve una chiave, va nelle Proprietà dello script (GEMINI_KEY), mai nel codice.
var GOOGLE_CLIENT_ID = '437706403943-dhap195ml1rq2krors1jaamg89fcumsc.apps.googleusercontent.com';
var GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
var PROGETTO = 'gen-lang-client-0513941976'; // progetto "Default Gemini Project" di AI Studio, senza fatturazione: solo il gratis
var AL_GIORNO = 1500;  // richieste al giorno per persona a Gemini; oltre risponde la riserva (Groq)
var DEMO_AL_GIORNO = 60; // richieste al giorno in tutto per la prova senza account

function doPost(e) {
  try {
    var d = JSON.parse(e.postData.contents);
    if (d.azione) return accessoGmail(d);
    var percorso = String(d.percorso || '');
    diario((d.tipo || '?') + ' ' + percorso.slice(0, 60));
    // solo l'elenco dei modelli e i riassunti: nient'altro passa
    if (percorso !== '/models?pageSize=200' && !/^\/models\/gemini-[\w.-]+:generateContent$/.test(percorso)) return risposta(400, 'percorso');
    if (String(d.corpo || '').length > 40000) return risposta(413, 'troppo lungo'); // una mail riassunta sta sotto i 15.000 caratteri
    var chi = verifica(d.tipo, String(d.token || ''));
    if (!chi) return risposta(401, 'accesso');
    if (!conta(chi, d.tipo === 'demo' ? DEMO_AL_GIORNO : AL_GIORNO)) {
      // finite le richieste a Gemini di oggi: risponde la riserva, così l'app non resta senza AI
      var oltre = d.corpo && percorso.indexOf(':generateContent') > 0 && d.tipo !== 'demo' ? conRiserva(d.corpo) : null;
      diario('limite persona, riserva ' + (oltre ? 'ok' : 'no'));
      return oltre ? risposta(200, oltre) : risposta(429, 'limite di oggi');
    }
    var r = UrlFetchApp.fetch(GEMINI + percorso, {
      method: d.corpo ? 'post' : 'get',
      contentType: 'application/json',
      headers: accesso(),
      payload: d.corpo || undefined,
      muteHttpExceptions: true,
    });
    var codice = r.getResponseCode();
    // Modello pieno o fuori servizio: prima gli altri Gemini veloci (misurati il 20/12), poi Groq se c'è la sua chiave (GROQ_KEY).
    if ((codice === 429 || codice >= 500) && d.corpo && percorso.indexOf(':generateContent') > 0) {
      var altri = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'].filter(function (x) { return percorso.indexOf('/' + x + ':') < 0; });
      for (var i = 0; i < altri.length; i++) {
        var a = UrlFetchApp.fetch(GEMINI + '/models/' + altri[i] + ':generateContent', { method: 'post', contentType: 'application/json', headers: accesso(), payload: d.corpo, muteHttpExceptions: true });
        diario('pieno ' + codice + ', provo ' + altri[i] + ': ' + a.getResponseCode());
        if (a.getResponseCode() === 200) return risposta(200, a.getContentText());
      }
      var riserva = conRiserva(d.corpo);
      diario('riserva groq: ' + (riserva ? 'ok' : 'no'));
      if (riserva) return risposta(200, riserva);
    }
    return risposta(codice, r.getContentText());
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
      if (info.aud === GOOGLE_CLIENT_ID || info.azp === GOOGLE_CLIENT_ID) {
        // Pilù chiede solo i permessi di Gmail: Google allora non mette email né sub, e l'indirizzo lo dà Gmail
        chi = info.email || info.sub;
        if (!chi) {
          var pr = UrlFetchApp.fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
          if (pr.getResponseCode() === 200) chi = JSON.parse(pr.getContentText()).emailAddress;
          else diario('profilo gmail ' + pr.getResponseCode());
        }
      } else diario('token di un altro client');
    } else diario('tokeninfo ' + g.getResponseCode());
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
  // solo il tipo di accesso, il modello e l'esito: mai la mail né chi la legge
  if (stato !== 200) diario('esito ' + stato + ' ' + String(testo).slice(0, 120));
  return ContentService.createTextOutput(JSON.stringify({ stato: stato, testo: testo })).setMimeType(ContentService.MimeType.JSON);
}

// Registro degli ultimi 60 esiti (solo tipo, modello e codici: mai mail né indirizzi). Si legge con leggiDiario dall'editor.
function diario(riga) {
  try {
    var c = CacheService.getScriptCache(), d = JSON.parse(c.get('diario') || '[]');
    d.push(new Date().toISOString().slice(11, 19) + ' ' + riga);
    c.put('diario', JSON.stringify(d.slice(-60)), 21600);
  } catch (e) {}
}
function leggiDiario() { Logger.log(JSON.parse(CacheService.getScriptCache().get('diario') || '[]').join('\n')); }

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

// ---------- Accesso Gmail che si rinnova da solo ----------
// Google dà il codice di rinnovo solo a chi ha il segreto del client: il segreto sta qui, nelle Proprietà
// dello script (GOOGLE_SECRET), mai nel codice e mai sul telefono. Il guardiano non salva niente:
// scambia il codice di Google e rinnova l'accesso, poi dimentica.
function accessoGmail(d) {
  var segreto = PropertiesService.getScriptProperties().getProperty('GOOGLE_SECRET');
  if (d.azione === 'stato') return risposta(200, segreto ? 'si' : 'no');
  if (!segreto) return risposta(503, 'nosegreto');
  var dati = { client_id: GOOGLE_CLIENT_ID, client_secret: segreto };
  if (d.azione === 'codice') { dati.grant_type = 'authorization_code'; dati.code = String(d.codice || ''); dati.redirect_uri = 'postmessage'; }
  else if (d.azione === 'rinnova') { dati.grant_type = 'refresh_token'; dati.refresh_token = String(d.rinnovo || ''); }
  else return risposta(400, 'azione');
  if (!(dati.code || dati.refresh_token) || String(dati.code || dati.refresh_token).length > 2000) return risposta(400, 'vuoto');
  if (!conta('g' + (dati.code || dati.refresh_token).slice(-40), 200)) return risposta(429, 'limite di oggi');
  var r = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', { method: 'post', payload: dati, muteHttpExceptions: true });
  var j = JSON.parse(r.getContentText());
  if (!j.access_token) return risposta(r.getResponseCode(), j.error || 'errore');
  return risposta(200, JSON.stringify({ access_token: j.access_token, expires_in: j.expires_in, refresh_token: j.refresh_token || '', scope: j.scope || '' }));
}

// ---------- Riserva: Groq (piano gratuito, senza carta) ----------
// Risponde nel formato di Gemini, così l'app non vede differenze.
function conRiserva(corpo) {
  var chiave = PropertiesService.getScriptProperties().getProperty('GROQ_KEY');
  if (!chiave) return null;
  try {
    var g = JSON.parse(corpo);
    var testo = (g.contents || []).map(function (c) { return (c.parts || []).map(function (p) { return p.text || ''; }).join(''); }).join('\n');
    var schema = g.generationConfig && g.generationConfig.responseSchema;
    if (schema) testo += '\n\nRispondi solo con un oggetto JSON valido che segue questo schema (i tipi sono in maiuscolo): ' + JSON.stringify(schema);
    var modelli = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'];
    for (var i = 0; i < modelli.length; i++) {
      var r = UrlFetchApp.fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        headers: { Authorization: 'Bearer ' + chiave },
        payload: JSON.stringify({ model: modelli[i], temperature: 0.3, messages: [{ role: 'user', content: testo }], response_format: schema ? { type: 'json_object' } : undefined }),
      });
      diario('groq ' + modelli[i] + ': ' + r.getResponseCode());
      if (r.getResponseCode() !== 200) continue;
      var out = JSON.parse(r.getContentText()).choices[0].message.content;
      return JSON.stringify({ candidates: [{ content: { parts: [{ text: out }] } }], riserva: 'groq' });
    }
    return null;
  } catch (e) { return null; }
}

// Da lanciare dall'editor dopo aver messo GROQ_KEY: controlla che Groq risponda.
function provaRiserva() {
  var chiave = PropertiesService.getScriptProperties().getProperty('GROQ_KEY');
  if (!chiave) return Logger.log('GROQ_KEY manca nelle Proprietà dello script');
  var r = UrlFetchApp.fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + chiave },
    payload: JSON.stringify({ model: 'openai/gpt-oss-120b', messages: [{ role: 'user', content: 'Rispondi con la parola: pronto' }] }) });
  Logger.log('Groq risponde ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 300));
  var l = UrlFetchApp.fetch('https://api.groq.com/openai/v1/models', { headers: { Authorization: 'Bearer ' + chiave }, muteHttpExceptions: true });
  Logger.log((JSON.parse(l.getContentText()).data || []).map(function (x) { return x.id; }).join(', '));
  // come la usa Pilù: con lo schema la risposta deve essere JSON
  Logger.log(conRiserva(JSON.stringify({ contents: [{ parts: [{ text: 'Riassumi: Marco chiede se domani alle 10 va bene per la riunione.' }] }], generationConfig: { responseSchema: { type: 'OBJECT', properties: { riassunto: { type: 'STRING' } } } } })));
}
