'use strict';
// The owner's conversation with the accountant. Mounted at /api/company/accountant.
const express = require('express');
const { authenticate } = require('../middleware/auth');
const { accountVersion } = require('../modules/account-policy');

function createAccountantRouter({ service = () => require('../accountant-agent/service').getAccountantService() } = {}) {
  const router = express.Router();
  router.use(authenticate, (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  const refuse = (res, error) => {
    const known = /^(ACCOUNTANT_|BANKING_REQUEST$)/.test(error.code || '') && [400, 403, 404, 409].includes(error.status);
    if (!known) console.error('[accountant] request failed:', error.message);
    res.status(known ? error.status : 500).json({ error: known ? error.message : 'The accountant could not be reached. Nothing you saved is lost; try again.', code: known ? error.code : 'ACCOUNTANT_UNAVAILABLE' });
  };
  const action = work => async (req, res) => { try { res.json({ data: await work(req) }); } catch (error) { refuse(res, error); } };
  router.get('/', action(async req => ({ state: await service().state(req.user), messages: await service().history(req.user, req.query) })));
  router.get('/status', action(async req => {
    const { health, sync, status, recovering, turn, next, worker, problem, holdUntil, limitedUntil, continuing, enabled } = await service().state(req.user);
    return { health, sync, status, recovering, turn, next, worker, problem, holdUntil, limitedUntil, continuing, enabled };
  }));
  router.get('/messages', action(req => service().history(req.user, req.query)));
  router.get('/changes', action(req => service().changes(req.user, req.query)));
  router.post('/messages', action(req => service().send(req.user, req.body || {})));
  router.post('/stop', action(req => service().stop(req.user)));
  router.post('/wake', action(req => service().wake(req.user)));
  router.put('/settings', action(req => service().configure(req.user, req.body || {})));
  router.get('/bank', action(req => service().bankAccounts(req.user)));
  router.get('/bank/:id', action(req => service().bankAccount(req.user, req.params.id)));
  router.get('/bank/:id/lines', action(req => service().bankLines(req.user, req.params.id, req.query)));
  router.get('/bank/:id/:month/:kind(csv|pdf)', async (req, res) => {
    try {
      const file = await service().bankDocument(req.user, req.params.id, req.params.month, req.params.kind);
      res.set({ 'Content-Type': file.type, 'Content-Disposition': 'attachment; filename="' + file.name + '"', 'X-Content-Type-Options': 'nosniff' }); res.send(file.bytes);
    } catch (error) { refuse(res, error); }
  });
  // Live updates. The page reads the current state after connecting, so nothing is missed between the two.
  router.get('/stream', async (req, res) => {
    let unsubscribe = null, beat = null, check = null;
    const end = () => { unsubscribe?.(); clearInterval(beat); clearInterval(check); if (!res.writableEnded) res.end(); };
    try {
      unsubscribe = await service().subscribe(req.user, ({ type, data }) => { if (!res.writableEnded) res.write('event: ' + type + '\ndata: ' + JSON.stringify(data) + '\n\n'); });
      res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' }); res.flushHeaders();
      res.write('event: ready\ndata: {}\n\n');
      beat = setInterval(() => res.write('event: beat\ndata: {}\n\n'), 20000);
      // A signed-out or changed account stops receiving within a minute.
      const { sessionExpiresAt } = req.currentAccount || {};
      check = setInterval(async () => {
        if (sessionExpiresAt && new Date(sessionExpiresAt).getTime() <= Date.now()) return end();
        try { const account = await req.readCurrentAccount?.(req.currentAccount.actorId || req.currentAccount.id); if (req.readCurrentAccount && (!account || accountVersion(account) !== req.currentAccount.authVersion)) end(); } catch { /* storage is briefly away; look again next minute */ }
      }, 60000);
      req.on('close', end);
    } catch (error) { end(); if (!res.headersSent) refuse(res, error); }
  });
  return router;
}
module.exports = { createAccountantRouter };
