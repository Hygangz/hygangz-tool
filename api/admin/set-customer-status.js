const admin = require('firebase-admin');

const ADMIN_UID = 'm6KaCB6Ig6ciaRRKVz1h9WMTPPD3';

function getApp() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Missing FIREBASE_SERVICE_ACCOUNT_JSON.');
  return admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(raw)),
    databaseURL: process.env.FIREBASE_DATABASE_URL || 'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app'
  });
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  try {
    const app = getApp();
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return res.status(401).json({ error: 'Admin login required.' });

    const decoded = await admin.auth(app).verifyIdToken(token);
    if (decoded.uid !== ADMIN_UID) return res.status(403).json({ error: 'Admin only.' });

    const body = req.body || {};
    const uid = String(body.uid || '').trim();
    const enabled = body.enabled;
    if (!/^[A-Za-z0-9_-]{10,128}$/.test(uid)) return res.status(400).json({ error: 'UID tài khoản không hợp lệ.' });
    if (uid === ADMIN_UID) return res.status(403).json({ error: 'Không thể khóa tài khoản Admin.' });
    if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'Trạng thái bật/tắt không hợp lệ.' });

    const auth = admin.auth(app);
    const target = await auth.getUser(uid);
    await auth.updateUser(uid, { disabled: !enabled });
    if (!enabled) await auth.revokeRefreshTokens(uid);
    await admin.database(app).ref('customerProfiles/' + uid).update({
      accountDisabled: !enabled,
      accountStatusUpdatedAt: Date.now(),
      accountStatusUpdatedBy: ADMIN_UID
    });
    await admin.database(app).ref('activityLogs').push({
      type: enabled ? 'customer_enabled' : 'customer_disabled',
      uid, username: target.displayName || target.email || uid,
      actorUid: ADMIN_UID, actorName: 'HYGANGZ', createdAt: Date.now()
    });

    return res.status(200).json({
      ok: true,
      uid,
      username: target.displayName || (target.email || '').split('@')[0],
      disabled: !enabled
    });
  } catch (error) {
    console.error('set-customer-status:', error);
    return res.status(error.code === 'auth/user-not-found' ? 404 : 500).json({ error: error.message || 'Không thể cập nhật trạng thái tài khoản.' });
  }
};
