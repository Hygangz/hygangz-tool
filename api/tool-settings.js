const admin = require('firebase-admin');

function app() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Missing Firebase service account.');
  return admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(raw)),
    databaseURL: process.env.FIREBASE_DATABASE_URL ||
      'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app'
  });
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  try {
    const firebaseApp = app();
    const snapshot = await admin.database(firebaseApp).ref('system/manualToolVisible').get();
    return res.status(200).json({ manualToolVisible: snapshot.val() === true });
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Không tải được cấu hình.' });
  }
};
