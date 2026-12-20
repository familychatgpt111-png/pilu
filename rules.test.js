import { test } from 'node:test';
import assert from 'node:assert/strict';
import { automatica, straniera, soloGrazie, serveRisposta, trovaScadenza, scadeOggi, priorita, riassunto, attivita, bozza, aspettaRisposta, suggerimenti, registro, componi, consiglioOrario, altriDestinatari } from './rules.js';

const oggi = new Date(2026, 11, 16); // mercoledi 16 dicembre 2026
const mail = (o) => ({ id: '1', from: 'Mario Rossi <mario@rossi.it>', fromEmail: 'mario@rossi.it', subject: '', snippet: '', labels: [], date: 0, unsubscribe: false, lastFromMe: false, ...o });

test('scadenze', () => {
  assert.equal(trovaScadenza(mail({ snippet: 'mandare preventivo entro venerdì' }), oggi).getDate(), 18);
  assert.equal(trovaScadenza(mail({ snippet: 'entro venerdi' }), oggi).getDate(), 18);
  assert.equal(trovaScadenza(mail({ snippet: 'scade il 20/12' }), oggi).getDate(), 20);
  assert.ok(scadeOggi(mail({ subject: 'Pagamento entro oggi' }), oggi));
  assert.equal(trovaScadenza(mail({ snippet: 'ciao come stai' }), oggi), null);
});

test('priorita e newsletter', () => {
  const urg = priorita(mail({ subject: 'URGENTE fattura' }), [], oggi);
  assert.ok(urg.motivi.includes('c\'è scritto "urgente"'));
  const imp = priorita(mail({ subject: 'ciao' }), ['rossi.it'], oggi);
  assert.ok(imp.motivi.includes('persona importante'));
  const news = mail({ subject: 'Offerte urgenti!', unsubscribe: true });
  assert.ok(priorita(news, [], oggi).punti < urg.punti);
  assert.equal(aspettaRisposta(mail({ snippet: 'Mi fai sapere?', lastFromMe: true })), false);
});

test('riassunto, attivita, bozza', () => {
  const r = riassunto([mail({ id: 'a', subject: 'news', unsubscribe: true }), mail({ id: 'b', subject: 'Puoi confermare entro oggi?' })], [], oggi);
  assert.equal(r.ordinati[0].id, 'b');
  assert.equal(r.daRispondere.length, 1);
  assert.equal(r.scadonoOggi.length, 1);
  assert.match(attivita(mail({ subject: 'Preventivo', snippet: 'mandare preventivo entro venerdì' }), oggi).testo, /Mario Rossi.*venerdì/);
  assert.equal(attivita(mail({ subject: 'ciao' }), oggi), null);
  assert.match(bozza(mail({ subject: 'Preventivo da mandare' }), { ora: new Date(2026, 11, 16, 10) }), /^Gentile Mario Rossi,/);
});

test('risposte veloci', () => {
  const ora = new Date(2026, 11, 16, 10);
  assert.equal(suggerimenti(mail({ subject: 'Cena di sabato', snippet: 'ci siete?' }), { ora })[0].etichetta, 'Confermo');
  assert.equal(suggerimenti(mail({ subject: 'Bolletta', snippet: 'scadenza il 28/12' }), { ora })[0].etichetta, 'Provvedo');
  assert.equal(suggerimenti(mail({ subject: 'Offerte', unsubscribe: true })).length, 0);
});

test('tono, saluto, firma e copia', () => {
  const amico = mail({ from: 'Laura Bianchi <laura@gmail.com>', fromEmail: 'laura@gmail.com', snippet: 'Ciao! ci vediamo?' });
  const cliente = mail({ snippet: 'Buongiorno, può inviarmi il preventivo? Cordiali saluti' });
  const collega = mail({ from: 'Marco Neri <marco@azienda.it>', fromEmail: 'marco@azienda.it', snippet: 'Ciao, puoi mandarmi il file?' });
  const ufficio = mail({ from: 'Studio Rossi <info@studiorossi.it>', fromEmail: 'info@studiorossi.it', snippet: 'Il documento è pronto.' });
  assert.equal(registro(amico), 'amico');
  assert.equal(registro(cliente), 'lei');
  assert.equal(registro(collega), 'collega');
  assert.equal(registro(ufficio), 'lei');
  const sera = new Date(2026, 11, 16, 19);
  assert.equal(componi(ufficio, 'Grazie.', { tono: 'lei', mioNome: 'Andrea', ora: sera }), 'Buonasera,\n\nGrazie.\n\nCordiali saluti,\nAndrea');
  assert.match(componi(collega, 'Ok.', { tono: 'collega', ora: new Date(2026, 11, 16, 9) }), /^Buongiorno Marco,[\s\S]*Buona giornata,$/);
  assert.match(componi(mail({ date: new Date(2026, 11, 10).getTime() }), 'Ok.', { tono: 'lei', ora: sera }), /Mi scuso per il ritardo/);
  assert.match(consiglioOrario('lei', new Date(2026, 11, 16, 23, 5)), /domattina/);
  assert.equal(consiglioOrario('amico', new Date(2026, 11, 16, 23)), '');
  assert.deepEqual(altriDestinatari(mail({ to: 'Io <io@x.it>, Anna <anna@x.it>', cc: 'capo@x.it, mario@rossi.it' }), 'IO@x.it'), ['anna@x.it', 'capo@x.it']);
});

test('le mail automatiche non aspettano risposta', () => {
  assert.equal(aspettaRisposta(mail({ fromEmail: 'noreply@enel.it', snippet: 'Puoi pagare online?' })), false);
  assert.equal(aspettaRisposta(mail({ snippet: 'Puoi confermare?' })), true);
});

test('promozioni senza scadenza, "entro oggi" nelle cose da fare', () => {
  const oggi = new Date(2026, 11, 19, 10);
  const promo = { id: 'p', from: 'Shop <news@shop.it>', fromEmail: 'news@shop.it', subject: 'Sconto', snippet: 'Solo oggi sconto del 30%', labels: ['CATEGORY_PROMOTIONS'], unsubscribe: true };
  const r = priorita(promo, [], oggi);
  assert.ok(!r.motivi.includes('scade oggi'));
  const mail = { id: 'm', from: 'Sara <sara@x.it>', fromEmail: 'sara@x.it', subject: 'Documenti', snippet: 'Puoi mandarmi entro oggi le schede?', labels: [] };
  assert.match(attivita(mail, oggi).testo, /entro oggi$/);
});

test('firma: semplice, con firma di Gmail, con immagine', async () => {
  const { corpoMime } = await import('./rules.js');
  const dec = (r) => Buffer.from(r.join('\n').split('\n\n').pop().replace(/\s/g, ''), 'base64').toString();
  const testo = 'Ciao Sara,\n\nte le mando oggi.\n\nA presto,\nMarco Rossi';
  assert.match(corpoMime(testo)[0], /text\/plain/);
  const g = corpoMime(testo, { firma: 'Marco Rossi', firmaHtml: '<b>Marco Rossi</b>' });
  assert.match(g[0], /multipart\/alternative/);
  const html = Buffer.from(g[g.indexOf('Content-Type: text/html; charset=UTF-8') + 3].replace(/\s/g, ''), 'base64').toString();
  assert.match(html, /te le mando oggi\.<br><br>A presto,<br><b>Marco Rossi<\/b><\/div>$/);
  const i = corpoMime(testo, { firma: 'Marco Rossi', immagine: { tipo: 'image/png', dati: 'iVBORw0KGgo=' } });
  assert.match(i[0], /multipart\/related/);
  assert.ok(i.includes('Content-ID: <firma-pilu>'));
  // firma tolta dal testo: parte semplice
  assert.match(corpoMime('Ciao, ok.', { firma: 'Marco Rossi', firmaHtml: '<b>x</b>' })[0], /text\/plain/);
  assert.equal(dec(corpoMime('Ciao, ok.')), 'Ciao, ok.');
});

test('mail fuori posto: solo quelle che servono', async () => {
  const { serveFuoriPosto } = await import('./rules.js');
  const noti = ['g.ferri@clienteferri.it', 'luca@azienda-x.it'];
  const spam = (o) => mail({ labels: ['SPAM'], ...o });
  assert.match(serveFuoriPosto(spam({ fromEmail: 'g.ferri@clienteferri.it' }), { noti }), /con cui ti scrivi/);
  assert.match(serveFuoriPosto(spam({ fromEmail: 'anna@azienda-x.it' }), { noti }), /azienda-x\.it/);
  // nello spam una "fattura in scadenza" di uno sconosciuto resta lì
  assert.equal(serveFuoriPosto(spam({ fromEmail: 'x@truffa.biz', subject: 'Fattura in scadenza entro oggi' }), { noti }), null);
  // un dominio di posta personale non basta
  assert.equal(serveFuoriPosto(spam({ fromEmail: 'chiunque@gmail.com' }), { noti: ['amico@gmail.com'] }), null);
  // fuori da Posta in arrivo, non spam: conta anche il contenuto
  assert.match(serveFuoriPosto(mail({ fromEmail: 'nuovo@studio.it', snippet: 'Mi può confermare entro venerdì?' }), { oggi }), /risposta|scadenza/);
  assert.equal(serveFuoriPosto(mail({ fromEmail: 'news@shop.it', unsubscribe: true, snippet: 'Solo oggi' }), { oggi }), null);
  assert.match(serveFuoriPosto(spam({ from: 'Capo <capo@ditta.it>', fromEmail: 'capo@ditta.it' }), { importanti: ['capo@ditta.it'] }), /importante/);
});

test('mail a cui hai già risposto', () => {
  const m = mail({ snippet: 'Mi mandi il preventivo?', risposto: true, lastFromMe: true });
  assert.equal(aspettaRisposta(m), false);
  assert.ok(priorita(m, [], oggi).motivi.includes('hai già risposto'));
  assert.equal(attivita(mail({ snippet: 'Mi mandi il preventivo?', risposto: true }), oggi), null);
  assert.ok(attivita(mail({ snippet: 'Mandami il preventivo entro venerdì', risposto: true }), oggi));
});

test('da quanto aspetta una risposta', () => {
  const ieri = new Date(2026, 11, 15, 10).getTime(), tre = new Date(2026, 11, 13, 10).getTime();
  assert.ok(priorita(mail({ snippet: 'Mi fai sapere?', date: ieri }), [], oggi).motivi.includes('ti aspetta da ieri'));
  assert.ok(priorita(mail({ snippet: 'Mi fai sapere?', date: tre }), [], oggi).motivi.includes('ti aspetta da 3 giorni'));
  assert.ok(priorita(mail({ snippet: 'Mi fai sapere?', date: tre }), [], oggi).punti > priorita(mail({ snippet: 'Mi fai sapere?', date: ieri }), [], oggi).punti);
});

test('in breve: importi, telefoni, codici, appuntamenti', async () => {
  const { estrai, trovaAppuntamento, sollecito } = await import('./rules.js');
  const e = estrai('La fattura n. 245 di 1.240,00 euro scade il 28/12. Bonifico su IT60 X054 2811 1010 0000 0123 456. Per info chiama 045 1234567 o +39 333 1234567.', oggi);
  assert.deepEqual(e.importi, ['1.240,00 €']);
  assert.equal(e.iban, 'IT60X0542811101000000123456');
  assert.deepEqual(e.telefoni, ['045 1234567', '+39 333 1234567']);
  assert.equal(e.scadenza.getDate(), 28);
  assert.equal(estrai('Il tuo codice di verifica è 482913', oggi).codice, '482913');
  assert.equal(estrai('Importo 84,20 euro', oggi).importi[0], '84,20 €');
  const a = trovaAppuntamento('Può confermarmi l\'appuntamento di giovedì alle 15 presso il vostro ufficio?', oggi);
  assert.equal(a.inizio.getDay(), 4); assert.equal(a.inizio.getHours(), 15); assert.equal(a.inizio.getDate(), 17);
  const b = trovaAppuntamento('Può passare a ritirarla entro domani, dalle 8 alle 18.', oggi);
  assert.equal(b.inizio.getHours(), 8); assert.equal(b.fine.getHours(), 18);
  assert.equal(trovaAppuntamento('Ci vediamo alle 15', oggi), null); // senza giorno non indovino
  assert.equal(estrai('Sconto del 30% solo oggi', oggi).importi.length, 0);
  assert.ok(sollecito({ from: 'Mario Rossi <m@r.it>', subject: 'x', date: 0 }, { tono: 'collega' }).includes('hai avuto modo'));
  assert.ok(!sollecito({ from: 'Mario Rossi <m@r.it>', subject: 'x', date: 0 }, { tono: 'collega' }).includes('ritardo'));
});

test('riassunto al volo', async () => {
  const { riassuntoMail } = await import('./rules.js');
  const r1 = riassuntoMail(mail({ from: 'Giulia Ferri <g@f.it>', subject: 'Richiesta preventivo impianto' }), 'Buongiorno, le scrivo per chiederle un preventivo per l\'impianto. Potrebbe inviarmelo entro venerdì? Resto a disposizione.', oggi);
  assert.equal(r1.fare, 'Mandare il preventivo a Giulia Ferri entro venerdì');
  assert.ok(r1.vogliono[0].startsWith('Le scrivo per chiederle un preventivo'));
  assert.equal(riassuntoMail(mail({ from: 'Sara Conti <s@c.it>', subject: 'Documenti' }), 'Ciao, puoi mandarmi entro oggi le schede tecniche per il cliente Ferri? Grazie!', oggi).fare, 'Mandare le schede tecniche a Sara Conti entro oggi');
  const r2 = riassuntoMail(mail({ from: 'Fornitore <a@f.it>', subject: 'Fattura n. 245' }), 'La fattura di 1.240,00 euro scade il 28/12.', oggi);
  assert.equal(r2.fare, 'Pagare 1.240,00 € entro il 28/12');
  const r3 = riassuntoMail(mail({ from: 'Paolo <p@v.it>', subject: 'Appuntamento' }), 'Può confermarmi l\'appuntamento di giovedì alle 15?', oggi);
  assert.equal(r3.fare, 'Confermare l\'appuntamento di domani alle 15');
  assert.ok(!riassuntoMail(mail({ subject: 'Sconti', labels: ['CATEGORY_PROMOTIONS'] }), 'Solo oggi', oggi).daFare);
});

test('come rispondi', async () => {
  const { efficienza } = await import('./rules.js');
  const e = efficienza([
    mail({ risposto: true, lastFromMe: true, tempo: 36e5 }),
    mail({ risposto: true, lastFromMe: true, tempo: 3 * 36e5 }),
    mail({ risposto: true, lastFromMe: true, tempo: 2 * 864e5 }),
    mail({ snippet: 'Mi fai sapere?' }),
    mail({ snippet: 'Offerta', labels: ['CATEGORY_PROMOTIONS'] }),
  ]);
  assert.deepEqual([e.chiedevano, e.risposte, e.inAttesa, e.perc, e.tempoMedio, e.entroGiorno], [4, 3, 1, 75, 3 * 36e5, 2]);
  assert.equal(e.voto, 79); // 75*0.6 + 85*0.4
  assert.equal(e.livello, 'Molto bravo');
  assert.equal(efficienza([]).chiedevano, 0);
});

test('scadenza con giorno e mese: vale la data', async () => {
  const { trovaScadenza } = await import('./rules.js');
  const oggi = new Date(2026, 11, 19);
  assert.equal(trovaScadenza({ subject: '', snippet: 'mandami il preventivo entro venerdì 8 gennaio' }, oggi).getTime(), new Date(2027, 0, 8).getTime());
  assert.equal(trovaScadenza({ subject: '', snippet: 'scade il 22 dicembre' }, oggi).getTime(), new Date(2026, 11, 22).getTime());
  assert.equal(trovaScadenza({ subject: '', snippet: 'entro venerdì' }, oggi).getTime(), new Date(2026, 11, 25).getTime());
});

test('il voto di Gemini sposta la mail e porta il suo motivo', () => {
  const base = { id: 'a', from: 'Ufficio <u@x.it>', fromEmail: 'u@x.it', subject: 'Comunicazione', snippet: 'Ecco il documento.', labels: [], date: Date.now() };
  const senza = priorita(base);
  const con = priorita(base, [], new Date(), { voto: 3, perche: 'serve la tua firma' });
  assert.equal(con.punti - senza.punti, 6);
  assert.equal(con.motivi[0], 'serve la tua firma');
  assert.equal(priorita(base, [], new Date(), { voto: 0, perche: '' }).punti - senza.punti, -3);
  const r = riassunto([{ ...base, id: 'b' }, base], [], new Date(), { a: { voto: 3, perche: 'x' } });
  assert.equal(r.ordinati[0].id, 'a');
});

test('a un grazie non si risponde', () => {
  const m = (snippet, subject = 'Re: documenti') => ({ from: 'Sara <s@x.it>', fromEmail: 's@x.it', subject, snippet, labels: [], date: Date.now() });
  assert.equal(aspettaRisposta(m('Grazie mille per la conferma, a presto!')), false);
  assert.equal(soloGrazie(m('Perfetto, ricevuto. Grazie')), true);
  assert.equal(aspettaRisposta(m('Grazie! Puoi mandarmi anche il listino?')), true);
  // nel dubbio resta: una domanda importante non sparisce da Da rispondere
  assert.equal(serveRisposta(m('Ci vediamo?'), { voto: 2, rispondere: false }), true);
  assert.equal(serveRisposta(m('Ci vediamo?'), { voto: 1, rispondere: false }), false);
  assert.equal(serveRisposta(m('Grazie, tutto chiaro'), { voto: 2, rispondere: false }), false);
  assert.equal(serveRisposta({ ...m('Ci vediamo?'), lastFromMe: true }, { voto: 3, rispondere: true }), false);
  assert.equal(serveRisposta(m('Ecco il file'), { voto: 2, rispondere: true }), true);
  assert.equal(serveRisposta(m('Ci vediamo?'), { voto: 2 }), true);
});

test('riconosce le mail in altre lingue', () => {
  assert.equal(straniera('Hi Marco, thanks for your order. Your package will arrive on Monday, please let us know if you have any questions.'), true);
  assert.equal(straniera('Ciao Marco, grazie per l\'ordine. Il pacco arriva lunedì, fammi sapere se hai domande o se serve altro.'), false);
  assert.equal(straniera('Hola Marco, gracias por tu pedido. Tu paquete llegará el lunes, avísanos si tienes alguna pregunta.'), true);
  assert.equal(straniera('Ok grazie'), false);
});

test('mittenti automatici', () => {
  assert.equal(automatica({ fromEmail: 'noreply@relaxbanking.it' }), true);
  assert.equal(automatica({ fromEmail: 'no-reply@x.it' }), true);
  assert.equal(automatica({ fromEmail: 'sara.conti@x.it' }), false);
});
