const admin = require('firebase-admin');
const ADMIN_UID = 'm6KaCB6Ig6ciaRRKVz1h9WMTPPD3';
function app() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Thiếu FIREBASE_SERVICE_ACCOUNT_JSON.');
  return admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(raw)),
    databaseURL: process.env.FIREBASE_DATABASE_URL || 'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app'
  });
}
async function identity(req) {
  const a = app();
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) { const e = new Error('Cần đăng nhập.'); e.status = 401; throw e; }
  const decoded = await admin.auth(a).verifyIdToken(h.slice(7));
  return { a, decoded };
}
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const { a, decoded } = await identity(req);
    const auth = admin.auth(a), db = admin.database(a);
    if (req.method === 'POST') {
      const body = req.body || {};
      const user = await auth.getUser(decoded.uid);
      const username = String(body.username || user.displayName || user.email.split('@')[0]).trim().slice(0, 64);
      const record = { uid: user.uid, username, email: user.email || '', createdAt: Number(body.createdAt) || Date.now(), source: body.source === 'auxiliary' ? 'auxiliary' : 'registration', updatedAt: Date.now() };
      await db.ref('customerProfiles/' + user.uid).update(record);
      return res.status(200).json({ ok: true, profile: record });
    }
    if (req.method === 'GET') {
      if (decoded.uid !== ADMIN_UID) { const e = new Error('Không có quyền quản trị.'); e.status = 403; throw e; }
      const [profilesSnap, auxSnap, licensesSnap] = await Promise.all([db.ref('customerProfiles').once('value'), db.ref('auxiliaryAccounts').once('value'), db.ref('licenses').once('value')]);
      const profiles = profilesSnap.val() || {}, auxiliary = auxSnap.val() || {}, licenses = licensesSnap.val() || {};
      const users = [];
      let pageToken;
      do {
        const page = await auth.listUsers(1000, pageToken);
        for (const u of page.users) {
          if (u.uid === ADMIN_UID) continue;
          const p = profiles[u.uid] || {};
          const ax = auxiliary[u.uid] || {};
          users.push({ uid: u.uid, username: p.username || u.displayName || ax.username || (u.email || '').split('@')[0], email: u.email || p.email || '', disabled: !!u.disabled, source: ax.username ? 'auxiliary' : (p.source || 'registration'), auxiliaryStatus: ax.status || '', keyStatus: licenses[u.uid] && licenses[u.uid].status === 'active' && Number(licenses[u.uid].expiresAt) > Date.now() ? 'active' : 'inactive', keyDuration: licenses[u.uid] && licenses[u.uid].planName || '', note: ax.note || '', createdAt: p.createdAt || u.metadata.creationTime || '' });
        }
        pageToken = page.pageToken;
      } while (pageToken);
      return res.status(200).json({ users });
    }
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  } catch (e) { return res.status(e.status || 500).json({ error: e.message || 'Server error.' }); }
};