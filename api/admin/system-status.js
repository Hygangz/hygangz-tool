const admin = require('firebase-admin');

const ADMIN_UID = 'm6KaCB6Ig6ciaRRKVz1h9WMTPPD3';

function app() {
  if (admin.apps.length) return admin.app();

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Missing Firebase service account.');

  return admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(raw)),
    databaseURL:
      process.env.FIREBASE_DATABASE_URL ||
      'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app'
  });
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');

  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    const firebaseApp = app();
    const authorization = req.headers.authorization || '';
    const token = authorization.startsWith('Bearer ')
      ? authorization.slice(7)
      : '';

    if (!token) {
      return res.status(401).json({ error: 'Admin login required.' });
    }

    const decoded = await admin.auth(firebaseApp).verifyIdToken(token);
    if (decoded.uid !== ADMIN_UID) {
      return res.status(403).json({ error: 'Admin only.' });
    }

    const db = admin.database(firebaseApp);

    if (req.method === 'POST' && req.body && req.body.manualActivityRefresh === true) {
      const now = Date.now();
      await db.ref('activityLogs').push().set({
        type: 'activity_log_refreshed',
        actorUid: ADMIN_UID,
        actorName: decoded.name || (decoded.email ? decoded.email.split('@')[0] : 'HYGANGZ'),
        createdAt: now
      });
      const snapshot = await db.ref('activityLogs').limitToLast(300).get();
      const logs = [];
      snapshot.forEach((child) => logs.push({ id: child.key, ...(child.val() || {}) }));
      logs.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      return res.status(200).json({ ok: true, logs });
    }

    if (req.method === 'POST' && req.body && req.body.manualToolVisibleOnly === true) {
      const visible = req.body.manualToolVisible === true;
      const now = Date.now();
      await db.ref().update({
        'system/manualToolVisible': visible,
        ['activityLogs/manual-tool-' + now]: {
          type: 'manual_tool_visibility_updated',
          actorUid: ADMIN_UID,
          actorName: 'HYGANGZ',
          visible,
          createdAt: now
        }
      });
      return res.status(200).json({ ok: true, manualToolVisible: visible });
    }

    // GET: record an explicit manual refresh, then return the latest admin activity records.
    if (req.method === 'POST' && req.body && req.body.toolAvailabilityOnly === true) {
      const raw = req.body.toolAvailability || {};
      const providerNames = ['Sunwin','Go88','Hitclub','B52','Rikvip','LC79'];
      const gameNames = ['taixiu','md5','baccarat','xocdia'];
      const providers = {}, games = {}, providerGames = {};
      providerNames.forEach(name => { providers[name] = { enabled: !(raw.providers && raw.providers[name] && raw.providers[name].enabled === false) }; });
      gameNames.forEach(name => { games[name] = { enabled: !(raw.games && raw.games[name] && raw.games[name].enabled === false) }; });
      providerNames.forEach(provider => {
        providerGames[provider] = {};
        gameNames.forEach(game => {
          if (raw.providerGames && raw.providerGames[provider] && typeof raw.providerGames[provider][game] === 'boolean') {
            providerGames[provider][game] = raw.providerGames[provider][game];
          } else {
            const defaults = {Sunwin:{taixiu:true},LC79:{taixiu:true,md5:true,xocdia:true}};
            providerGames[provider][game] = defaults[provider]?.[game] === true;
          }
        });
      });
      const toolAvailability = { providers, games, providerGames, message: String(raw.message || 'Mục này hiện đang bảo trì. Vui lòng quay lại sau.').trim().slice(0,300), updatedAt: Date.now(), updatedBy: ADMIN_UID };
      await db.ref('system/toolAvailability').set(toolAvailability);
      await db.ref('activityLogs').push({ type:'tool_availability_updated', actorUid:ADMIN_UID, actorName:'HYGANGZ', disabledProviders:providerNames.filter(name=>!providers[name].enabled), disabledGames:gameNames.filter(name=>!games[name].enabled), createdAt:Date.now() });
      return res.status(200).json({ ok:true, toolAvailability });
    }

    if (req.method === 'GET') {
      if (req.query && req.query.manual === '1') {
        await db.ref('activityLogs').push().set({
          type: 'activity_log_refreshed',
          actorUid: ADMIN_UID,
          actorName: decoded.name || (decoded.email ? decoded.email.split('@')[0] : 'HYGANGZ'),
          createdAt: Date.now()
        });
      }
      // Read a bounded recent window and sort in code to avoid requiring a Firebase .indexOn rule.
      const [snapshot, maintenanceSnapshot, versionSnapshot, manualToolSnapshot, globalNoticeSnapshot, toolAvailabilitySnapshot] = await Promise.all([
        db.ref('activityLogs').limitToLast(300).get(),
        db.ref('system/maintenance').get(),
        db.ref('system/version').get(),
        db.ref('system/manualToolVisible').get(),
        db.ref('system/globalNotice').get(),
        db.ref('system/toolAvailability').get()
      ]);

      const globalNotice = globalNoticeSnapshot.val() || { enabled: false, title: '', message: '', type: 'info' };
      const logs = [];
      snapshot.forEach((child) => {
        logs.push({ id: child.key, ...(child.val() || {}) });
      });

      logs.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      return res.status(200).json({
        logs,
        maintenance: maintenanceSnapshot.val() || { enabled: false, message: '' },
        version: versionSnapshot.val() || { current: '1.0', message: '' },
        manualToolVisible: manualToolSnapshot.val() === true,
        globalNotice,
        toolAvailability: toolAvailabilitySnapshot.val() || { providers:{}, games:{}, message:'Mục này hiện đang bảo trì. Vui lòng quay lại sau.' }
      });
    }

    // POST: update maintenance and version settings.
    const body = req.body || {};
    const now = Date.now();

    const maintenance = {
      enabled: body.maintenanceEnabled === true,
      message: String(body.maintenanceMessage || '').trim().slice(0, 500),
      updatedAt: now,
      updatedBy: ADMIN_UID
    };

    const version = {
      current: String(body.version || '1.1').trim().slice(0, 24),
      message: String(body.versionMessage || '').trim().slice(0, 500),
      updatedAt: now,
      updatedBy: ADMIN_UID
    };
    const globalNotice = {
      enabled: body.globalNoticeEnabled === true,
      title: String(body.globalNoticeTitle || '').trim().slice(0, 100) || 'Thông báo từ Admin',
      message: String(body.globalNoticeMessage || '').trim().slice(0, 2000),
      type: ['info','success','warning','danger'].includes(String(body.globalNoticeType || 'info')) ? String(body.globalNoticeType || 'info') : 'info',
      updatedAt: now,
      updatedBy: ADMIN_UID
    };
    if (globalNotice.enabled && !globalNotice.message) {
      return res.status(400).json({ error: 'Vui lòng nhập nội dung thông báo chung.' });
    }

    await db.ref().update({
      'system/maintenance': maintenance,
      'system/version': version,
      'system/globalNotice': globalNotice,
      ['activityLogs/system-' + now]: {
        type: 'system_status_updated',
        actorUid: ADMIN_UID,
        actorName: 'HYGANGZ',
        maintenanceEnabled: maintenance.enabled,
        version: version.current,
        globalNoticeEnabled: globalNotice.enabled,
        createdAt: now
      }
    });

    return res.status(200).json({
      ok: true,
      maintenance,
      version,
      globalNotice
    });
  } catch (error) {
    return res.status(500).json({
      error: error.message || 'Không xử lý được yêu cầu hệ thống.'
    });
  }
};
