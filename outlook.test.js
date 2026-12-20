import test from 'node:test';
import assert from 'node:assert/strict';
import { daGraph, richiestaGraph, azioniGraph, mimePerGraph, sfida } from './outlook.js';

test('Outlook: una mail di Graph diventa una mail di Pilù', () => {
  const m = daGraph({
    id: 'A1', conversationId: 'C1', subject: 'Preventivo', bodyPreview: 'Mi manda il preventivo?', isRead: false, importance: 'high',
    from: { emailAddress: { name: 'Giulia Ferri', address: 'G.Ferri@cliente.it' } },
    toRecipients: [{ emailAddress: { name: 'io@outlook.it', address: 'io@outlook.it' } }],
    receivedDateTime: '2026-12-18T09:00:00Z', parentFolderId: 'F-IN', webLink: 'https://outlook.live.com/x',
    internetMessageHeaders: [{ name: 'List-Unsubscribe', value: '<https://x.it/via>' }],
  }, 'io@outlook.it', { inbox: 'F-IN', sentitems: 'F-OUT' });
  assert.equal(m.from, 'Giulia Ferri <G.Ferri@cliente.it>');
  assert.equal(m.fromEmail, 'g.ferri@cliente.it');
  assert.equal(m.to, 'io@outlook.it');
  assert.deepEqual(m.labels, ['INBOX', 'UNREAD', 'IMPORTANT']);
  assert.equal(m.threadId, 'C1');
  assert.equal(m.date, Date.parse('2026-12-18T09:00:00Z'));
  assert.equal(m.unsubscribe, '<https://x.it/via>');
  assert.equal(m.lastFromMe, false);
});

test('Outlook: le ricerche alla Gmail diventano richieste Graph', () => {
  const ora = Date.parse('2026-12-19T12:00:00Z');
  const p = decodeURIComponent(richiestaGraph('in:inbox newer_than:7d', 50, ora));
  assert.match(p, /^\/mailFolders\/inbox\/messages\?\$top=50&/);
  assert.match(p, /\$filter=receivedDateTime ge 2026-12-12T12:00:00.000Z&\$orderby=receivedDateTime desc/);
  const s = decodeURIComponent(richiestaGraph('in:sent newer_than:14d older_than:2d -in:chats', 25, ora));
  assert.match(s, /^\/mailFolders\/sentitems\//);
  assert.match(s, /sentDateTime ge 2026-12-05T12:00:00.000Z and sentDateTime lt 2026-12-17T12:00:00.000Z/);
  assert.doesNotMatch(s, /\$search/);
  assert.equal(richiestaGraph('-in:inbox -in:spam is:unread newer_than:14d', 15), null);
  const c = richiestaGraph('fattura enel', 25);
  assert.match(decodeURIComponent(c), /^\/messages\?\$top=25&.*\$search="fattura enel"$/);
  assert.doesNotMatch(c, /\+/); // gli spazi vanno come %20
});

test('Outlook: archivia, rimetti in Posta, segna letta', () => {
  assert.deepEqual(azioniGraph('X', { removeLabelIds: ['INBOX'] }), [['/messages/X/move', { method: 'POST', body: '{"destinationId":"archive"}' }]]);
  assert.deepEqual(azioniGraph('X', { addLabelIds: ['INBOX'], removeLabelIds: ['SPAM'] }).map((a) => a[0]), ['/messages/X/move']);
  assert.deepEqual(azioniGraph('X', { removeLabelIds: ['UNREAD'] })[0], ['/messages/X', { method: 'PATCH', body: '{"isRead":true}' }]);
});

test('Outlook: MIME in base64 normale e PKCE', async () => {
  const raw = Buffer.from('Subject: ciao?>\r\n\r\nè').toString('base64url');
  assert.equal(Buffer.from(mimePerGraph(raw), 'base64').toString(), 'Subject: ciao?>\r\n\r\nè');
  assert.equal(mimePerGraph(raw).length % 4, 0);
  // esempio ufficiale RFC 7636
  assert.equal(await sfida('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('erroreAccessoMs: blocchi aziendali spiegati', async () => {
  const { erroreAccessoMs } = await import('./outlook.js');
  assert.match(erroreAccessoMs('access_denied', 'AADSTS90094: The grant requires admin permission.'), /amministratore/);
  assert.match(erroreAccessoMs('access_denied', ''), /annullato/);
  assert.match(erroreAccessoMs('access_denied', 'AADSTS53003: Access has been blocked by Conditional Access policies.'), /dispositivi o app approvati/);
  assert.match(erroreAccessoMs('invalid_grant', 'AADSTS50076: multi-factor'), /doppio controllo/);
  assert.match(erroreAccessoMs('server_error', 'AADSTS12345: boh'), /codice Microsoft 12345/);
  assert.equal(erroreAccessoMs(), 'Accesso non riuscito. Riprova.');
});

test('richiestaGraph: le archiviate sono nella cartella Archivio', () => {
  const p = richiestaGraph('in:archive newer_than:30d', 30, Date.UTC(2026, 11, 20));
  assert.match(p, /^\/mailFolders\/archive\/messages\?/);
  assert.match(decodeURIComponent(p), /receivedDateTime ge 2026-11-20/);
});
