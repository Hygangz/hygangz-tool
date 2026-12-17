const admin = require('firebase-admin');

function getFirebaseApp() {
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

// Public read-only endpoint: the homepage must show the Admin's notice
// even to visitors who have not signed in yet.
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    const firebaseApp = getFirebaseApp();
    const snapshot = await admin.database(firebaseApp).ref('system/globalNotice').get();
    const value = snapshot.val() || {};
    const enabled = value.enabled === true;
    const globalNotice = {
      enabled,
      title: String(value.title || 'Thông báo chung').slice(0, 100),
      message: enabled ? String(value.message || '').slice(0, 2000) : '',
      type: ['info', 'success', 'warning', 'danger'].includes(value.type) ? value.type : 'info',
      updatedAt: Number(value.updatedAt) || 0
    };

    return res.status(200).json({ globalNotice });
  } catch (error) {
    console.error('[public-notice] Read failed:', error);
    return res.status(500).json({ error: 'Không tải được thông báo chung.' });
  }
};
