const admin = require('firebase-admin');
const ADMIN_UID = 'm6KaCB6Ig6ciaRRKVz1h9WMTPPD3';

function app() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Missing Firebase service account.');
  return admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(raw)),
    databaseURL: process.env.FIREBASE_DATABASE_URL || 'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app'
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
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) return res.status(401).json({ error: 'Cần đăng nhập.' });
    const decoded = await admin.auth(firebaseApp).verifyIdToken(header.slice(7));
    const db = admin.database(firebaseApp);

    if (req.method === 'POST') {
      if (decoded.uid === ADMIN_UID) return res.status(403).json({ error: 'Không ghi nhận Admin trong danh sách khách hàng.' });
      const body = req.body || {};
      const authUser = await admin.auth(firebaseApp).getUser(decoded.uid);
      const username = String(body.username || authUser.displayName || (authUser.email || '').split('@')[0] || 'Khách hàng').trim().slice(0, 64);
      await db.ref('userPresence/' + decoded.uid).set({ username, lastSeen: Date.now() });
      return res.status(200).json({ ok: true });
    }

    if (decoded.uid !== ADMIN_UID) return res.status(403).json({ error: 'Admin only.' });
    const snapshot = await db.ref('userPresence').get();
    return res.status(200).json({ presence: snapshot.val() || {} });
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Không xử lý được trạng thái tài khoản.' });
  }
};
