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
function normalize(value) {
  return String(value || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
}

// Public endpoint returns only an aggregate total, never account records.
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=60');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  try {
    const app = getApp();
    const auth = admin.auth(app), db = admin.database(app);
    const [auxSnap, profilesSnap] = await Promise.all([
      db.ref('auxiliaryAccounts').get(),
      db.ref('customerProfiles').get()
    ]);
    const auxiliary = auxSnap.val() || {};
    const profiles = profilesSnap.val() || {};
    const names = new Set(), emails = new Set();
    let memberCount = 0, pageToken;
    do {
      const page = await auth.listUsers(1000, pageToken);
      for (const user of page.users) {
        if (user.uid === ADMIN_UID) continue;
        memberCount++;
        const profile = profiles[user.uid] || {};
        const username = profile.username || user.displayName || (user.email || '').split('@')[0];
        if (username) names.add(normalize(username));
        const email = user.email || profile.email || '';
        if (email) emails.add(String(email).trim().toLowerCase());
      }
      pageToken = page.pageToken;
    } while (pageToken);

    for (const account of Object.values(auxiliary)) {
      if (!account || account.source !== 'legacy_migration') continue;
      const name = normalize(account.username), email = String(account.email || '').trim().toLowerCase();
      if (!name || names.has(name) || (email && emails.has(email))) continue;
      memberCount++;
      names.add(name);
      if (email) emails.add(email);
    }
    return res.status(200).json({ memberCount });
  } catch (error) {
    console.error('public-stats:', error);
    return res.status(500).json({ error: 'Unable to load public statistics.' });
  }
};
