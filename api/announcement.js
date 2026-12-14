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
  try {
    const app = getApp();
    const ref = admin.database(app).ref('system/announcement');
    if (req.method === 'GET') {
      const snap = await ref.get();
      return res.status(200).json(snap.exists() ? snap.val() : {
        text: 'Chào mừng bạn đến với HYGANGZ TOOL V1.0!',
        fontSize: 15,
        speed: 22,
        fontFamily: 'Arial'
      });
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return res.status(405).json({ error: 'Method not allowed.' });
    }

    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return res.status(401).json({ error: 'Admin login required.' });
    const decoded = await admin.auth(app).verifyIdToken(token);
    if (decoded.uid !== ADMIN_UID) return res.status(403).json({ error: 'Admin only.' });

    const body = req.body || {};
    const text = String(body.text || '').trim().slice(0, 1000);
    const fontSize = Number(body.fontSize);
    const speed = Number(body.speed);
    const allowedFonts = ['Arial', 'Roboto', 'Georgia', 'Tahoma', 'Verdana', 'Courier New'];
    const fontFamily = allowedFonts.includes(body.fontFamily) ? body.fontFamily : 'Arial';
    if (!text) return res.status(400).json({ error: 'Vui lòng nhập nội dung thông báo.' });
    if (!Number.isFinite(fontSize) || fontSize < 12 || fontSize > 32) return res.status(400).json({ error: 'Cỡ chữ phải từ 12 đến 32 px.' });
    if (!Number.isFinite(speed) || speed < 5 || speed > 60) return res.status(400).json({ error: 'Tốc độ chạy phải từ 5 đến 60 giây.' });

    const value = { text, fontSize, speed, fontFamily, updatedAt: Date.now(), updatedBy: ADMIN_UID };
    await ref.set(value);
    return res.status(200).json({ ok: true, announcement: value });
  } catch (error) {
    console.error('announcement:', error);
    return res.status(500).json({ error: error.message || 'Không thể xử lý thông báo.' });
  }
};
