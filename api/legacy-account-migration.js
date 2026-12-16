const admin = require('firebase-admin');
const crypto = require('crypto');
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
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  try {
    const app = getApp();
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) return res.status(401).json({ error: 'Cần đăng nhập Admin.' });
    const actor = await admin.auth(app).verifyIdToken(header.slice(7));
    if (actor.uid !== ADMIN_UID) return res.status(403).json({ error: 'Chỉ Admin được đồng bộ dữ liệu.' });

    const incoming = Array.isArray(req.body && req.body.users) ? req.body.users.slice(0, 2000) : [];
    const auth = admin.auth(app), db = admin.database(app);
    const [auxSnap] = await Promise.all([db.ref('auxiliaryAccounts').get()]);
    const auxiliary = auxSnap.val() || {};
    const knownNames = new Set(), knownEmails = new Set();
    let pageToken;
    do {
      const page = await auth.listUsers(1000, pageToken);
      for (const user of page.users) {
        if (user.uid === ADMIN_UID) continue;
        if (user.displayName) knownNames.add(normalize(user.displayName));
        if (user.email) knownEmails.add(String(user.email).trim().toLowerCase());
      }
      pageToken = page.pageToken;
    } while (pageToken);
    for (const item of Object.values(auxiliary)) {
      if (item && item.username) knownNames.add(normalize(item.username));
      if (item && item.email) knownEmails.add(String(item.email).trim().toLowerCase());
    }

    let imported = 0, skipped = 0;
    const now = Date.now();
    for (const raw of incoming) {
      if (!raw || typeof raw !== 'object') { skipped++; continue; }
      const username = String(raw.username || raw.displayName || '').normalize('NFKC').trim().replace(/\s+/g, ' ').slice(0, 64);
      const email = String(raw.email || '').trim().toLowerCase().slice(0, 254);
      const nameKey = normalize(username), emailKey = email;
      if (username.length < 3 || nameKey === normalize('HYGANGZ') || nameKey === normalize('nguyen_van.an95') || raw.isAdmin === true) { skipped++; continue; }
      if (knownNames.has(nameKey) || (emailKey && knownEmails.has(emailKey))) { skipped++; continue; }
      const id = 'legacy_' + crypto.createHash('sha256').update(nameKey).digest('hex').slice(0, 32);
      const record = {
        username,
        email,
        source: 'legacy_migration',
        status: 'legacy',
        createdAt: Number(raw.createdAt) || now,
        importedAt: now
      };
      const result = await db.ref('auxiliaryAccounts/' + id).transaction(current => current || record, undefined, false);
      if (result.committed) {
        imported++;
        knownNames.add(nameKey);
        if (emailKey) knownEmails.add(emailKey);
      } else skipped++;
    }
    return res.status(200).json({ ok: true, imported, skipped, received: incoming.length });
  } catch (error) {
    console.error('legacy-account-migration:', error);
    return res.status(500).json({ error: 'Không thể đồng bộ tài khoản cũ.' });
  }
};
