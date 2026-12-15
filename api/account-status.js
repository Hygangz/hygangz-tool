const admin = require('firebase-admin');

function getApp() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Missing Firebase service account.');
  return admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(raw)),
    databaseURL: process.env.FIREBASE_DATABASE_URL || 'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app'
  });
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    const app = getApp();
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return res.status(401).json({ error: 'Vui lòng đăng nhập.' });

    const decoded = await admin.auth(app).verifyIdToken(token, true);
    const account = await admin.auth(app).getUser(decoded.uid);
    if (account.disabled) {
      return res.status(403).json({ code: 'ACCOUNT_DISABLED', error: 'Tài khoản của bạn đã bị Admin khóa. Vui lòng liên hệ Admin để được hỗ trợ.' });
    }
    return res.status(200).json({ ok: true });
  } catch (error) {
    const code = String(error.code || '');
    if (['auth/id-token-revoked', 'auth/user-disabled'].includes(code)) {
      return res.status(403).json({ code: 'ACCOUNT_DISABLED', error: 'Tài khoản của bạn đã bị Admin khóa. Vui lòng liên hệ Admin để được hỗ trợ.' });
    }
    const status = code === 'auth/id-token-expired' || code === 'auth/argument-error' ? 401 : 500;
    return res.status(status).json({ error: status === 401 ? 'Phiên đăng nhập đã hết hạn.' : 'Không thể kiểm tra trạng thái tài khoản.' });
  }
};
