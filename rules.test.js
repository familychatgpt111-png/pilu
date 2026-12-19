import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trovaScadenza, scadeOggi, priorita, riassunto, attivita, bozza, aspettaRisposta, suggerimenti, registro, componi, consiglioOrario, altriDestinatari } from './rules.js';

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
