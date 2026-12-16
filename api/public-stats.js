const admin = require('firebase-admin');

const ADMIN_UID = 'm6KaCB6Ig6ciaRRKVz1h9WMTPPD3';

function getApp() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Missing Firebase service account configuration.');
  return admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(raw)),
    databaseURL: process.env.FIREBASE_DATABASE_URL || 'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app'
  });
}

// Public endpoint intentionally returns only an aggregate count, never user records.
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=60');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  try {
    const app = getApp();
    const auth = admin.auth(app);
    let pageToken;
    let memberCount = 0;
    do {
      const page = await auth.listUsers(1000, pageToken);
      for (const user of page.users) {
        // Match the Admin directory: count every existing Firebase Auth account, including disabled accounts.
        if (user.uid !== ADMIN_UID) memberCount++;
      }
      pageToken = page.pageToken;
    } while (pageToken);
    return res.status(200).json({ memberCount });
  } catch (error) {
    return res.status(500).json({ error: 'Unable to load public statistics.' });
  }
};
