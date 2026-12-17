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
    const db = admin.database(firebaseApp);
    const [manualSnapshot, availabilitySnapshot] = await Promise.all([
      db.ref('system/manualToolVisible').get(),
      db.ref('system/toolAvailability').get()
    ]);
    return res.status(200).json({ manualToolVisible: manualSnapshot.val() === true, toolAvailability: availabilitySnapshot.val() || { providers:{}, games:{}, message:'Mục này hiện đang bảo trì. Vui lòng quay lại sau.' } });
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Không tải được cấu hình.' });
  }
};
