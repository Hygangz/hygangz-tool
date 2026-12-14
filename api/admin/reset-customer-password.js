const admin = require('firebase-admin');

const ADMIN_UID = 'm6KaCB6Ig6ciaRRKVz1h9WMTPPD3';
const DATABASE_URL = process.env.FIREBASE_DATABASE_URL || 'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app';

function getApp() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Missing FIREBASE_SERVICE_ACCOUNT_JSON.');
  return admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(raw)),
    databaseURL: DATABASE_URL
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
    const password = String(body.password || '');
    if (!/^[A-Za-z0-9_-]{10,128}$/.test(uid)) {
      return res.status(400).json({ error: 'UID tài khoản không hợp lệ.' });
    }
    if (uid === ADMIN_UID) {
      return res.status(403).json({ error: 'Không thể đổi mật khẩu tài khoản Admin tại đây.' });
    }
    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({ error: 'Mật khẩu phải có từ 8 đến 128 ký tự.' });
    }

    const auth = admin.auth(app);
    const target = await auth.getUser(uid);
    await auth.updateUser(uid, { password });
    await admin.database(app).ref('customerProfiles/' + uid).update({
      passwordUpdatedAt: Date.now(),
      passwordUpdatedBy: ADMIN_UID
    });

    return res.status(200).json({
      ok: true,
      username: target.displayName || (target.email || '').split('@')[0]
    });
  } catch (error) {
    console.error('reset-customer-password:', error);
    return res.status(500).json({ error: error.message || 'Không thể đổi mật khẩu.' });
  }
};
