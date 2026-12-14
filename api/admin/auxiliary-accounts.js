const admin = require('firebase-admin');
const crypto = require('crypto');

const ADMIN_UID = 'm6KaCB6Ig6ciaRRKVz1h9WMTPPD3';
const TARGET_TOTAL = 271;
const EMAIL_DOMAIN = 'hygangz-tool.firebaseapp.com';

function getApp() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Thiếu FIREBASE_SERVICE_ACCOUNT_JSON trên Vercel.');
  const serviceAccount = JSON.parse(raw);
  return admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    databaseURL: process.env.FIREBASE_DATABASE_URL || 'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app'
  });
}

async function requireAdmin(req) {
  const app = getApp();
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) {
    const error = new Error('Bạn cần đăng nhập Admin.');
    error.status = 401;
    throw error;
  }
  const decoded = await admin.auth(app).verifyIdToken(token);
  if (decoded.uid !== ADMIN_UID) {
    const error = new Error('Không có quyền quản trị.');
    error.status = 403;
    throw error;
  }
  return app;
}

function makeUsername() {
  const first = ['minh','hoang','quang','tuan','duc','thanh','gia','bao','khanh','nhat','phuc','huy','long','son','dat','an','kiet','vinh','khoa','loc','thien','trung','ngoc','hai','lam','quan','thang','phuong'];
  const last = ['nguyen','tran','le','pham','hoang','phan','vu','vo','dang','bui','do','ngo','duong','ly','dinh','mai','cao','truong','ta','luu'];
  const a = last[crypto.randomInt(last.length)];
  const b = first[crypto.randomInt(first.length)];
  const n = String(crypto.randomInt(10, 100));
  return a + b + n;
}

function makePassword() {
  return crypto.randomBytes(9).toString('base64url') + 'A7!';
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const app = await requireAdmin(req);
    const auth = admin.auth(app);
    const db = admin.database(app);
    const ref = db.ref('auxiliaryAccounts');

    if (req.method === 'GET') {
      const snap = await ref.once('value');
      const accounts = [];
      snap.forEach(child => {
        const value = child.val() || {};
        accounts.push({
          uid: child.key,
          username: value.username || '',
          email: value.email || '',
          status: value.status || 'not_issued',
          note: value.note || '',
          createdAt: value.createdAt || 0,
          issuedAt: value.issuedAt || null
        });
      });
      accounts.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      return res.status(200).json({ target: TARGET_TOTAL, total: accounts.length, accounts });
    }

    if (req.method === 'POST') {
      const requested = Math.max(1, Math.min(15, Number((req.body || {}).count) || 15));
      const snap = await ref.once('value');
      const existing = snap.val() || {};
      const remaining = Math.max(0, TARGET_TOTAL - Object.keys(existing).length);
      const amount = Math.min(requested, remaining);
      const credentials = [];
      const usedNames = new Set(Object.values(existing).map(x => String((x || {}).username || '').toLowerCase()));

      for (let i = 0; i < amount; i++) {
        let username = '';
        for (let tries = 0; tries < 100; tries++) {
          const candidate = makeUsername();
          if (!usedNames.has(candidate.toLowerCase())) {
            username = candidate;
            usedNames.add(candidate.toLowerCase());
            break;
          }
        }
        if (!username) throw new Error('Không tạo được tên đăng nhập duy nhất. Hãy thử lại.');
        const email = username + '@' + EMAIL_DOMAIN;
        const password = makePassword();
        const user = await auth.createUser({ email, password, displayName: username, emailVerified: true, disabled: false });
        const record = {
          username, email, status: 'not_issued', note: '',
          createdAt: Date.now(), issuedAt: null
        };
        await ref.child(user.uid).set(record);
        credentials.push({ username, password, email, uid: user.uid });
      }
      return res.status(200).json({ created: credentials.length, total: Object.keys(existing).length + credentials.length, target: TARGET_TOTAL, credentials });
    }

    if (req.method === 'PATCH') {
      const body = req.body || {};
      const uid = String(body.uid || '');
      if (!uid || !/^[A-Za-z0-9_-]{10,128}$/.test(uid)) return res.status(400).json({ error: 'UID không hợp lệ.' });
      const status = body.status;
      if (status !== undefined && !['not_issued', 'issued'].includes(status)) return res.status(400).json({ error: 'Trạng thái không hợp lệ.' });
      const note = body.note === undefined ? undefined : String(body.note).slice(0, 500);
      const accountRef = ref.child(uid);
      const accountSnap = await accountRef.once('value');
      if (!accountSnap.exists()) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
      const patch = { updatedAt: Date.now() };
      if (status !== undefined) {
        patch.status = status;
        patch.issuedAt = status === 'issued' ? Date.now() : null;
      }
      if (note !== undefined) patch.note = note;
      await accountRef.update(patch);
      return res.status(200).json({ ok: true });
    }

    res.setHeader('Allow', 'GET, POST, PATCH');
    return res.status(405).json({ error: 'Method not allowed.' });
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({ error: error.message || 'Server error.' });
  }
};
