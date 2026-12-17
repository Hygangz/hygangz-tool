const admin = require('firebase-admin');
const crypto = require('crypto');

const ADMIN_UID = 'm6KaCB6Ig6ciaRRKVz1h9WMTPPD3';
const WEB_API_KEY = 'AIzaSyCg--0nbtRLfFyyoG4ENHdKNCJTsNc3CBA';

function getApp() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Firebase service account is not configured.');
  return admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(raw)),
    databaseURL: process.env.FIREBASE_DATABASE_URL ||
      'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app'
  });
}

function normalizeName(value) {
  return String(value || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
}

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return json(res, 405, { error: 'Method not allowed.' });
  }

  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!username || username.length > 64 || !password || password.length > 128) {
    return json(res, 400, { error: 'Vui lòng kiểm tra tên tài khoản và mật khẩu.' });
  }

  try {
    const app = getApp();
    const db = admin.database(app);
    const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
    const bucket = crypto.createHash('sha256').update('username-login:' + ip).digest('hex');
    const now = Date.now();
    const limit = await db.ref('privateRateLimits/' + bucket).transaction(current => {
      if (!current || !Number.isFinite(current.resetAt) || current.resetAt <= now) {
        return { count: 1, resetAt: now + 15 * 60 * 1000 };
      }
      if (Number(current.count || 0) >= 10) return;
      return { count: Number(current.count || 0) + 1, resetAt: current.resetAt };
    });
    if (!limit.committed) return json(res, 429, { error: 'Bạn đăng nhập quá nhiều lần. Vui lòng thử lại sau 15 phút.' });

    const key = encodeURIComponent(normalizeName(username)).replace(/\\./g, '%2E');
    let index = (await db.ref('usernameIndex/' + key).get()).val();
    let profile = null;
    let user = null;

    // Resolve older accounts even when the username index/profile was not created correctly.
    if (index?.uid) {
      const profileSnap = await db.ref('customerProfiles/' + index.uid).get();
      profile = profileSnap.val() || null;
      try { user = await admin.auth(app).getUser(index.uid); } catch (_) { user = null; }
    }

    const matchesUsername = value => normalizeName(value) === normalizeName(username);
    if (!user || (!matchesUsername(profile?.username) && !matchesUsername(user.displayName))) {
      const profiles = (await db.ref('customerProfiles').get()).val() || {};
      const profileMatch = Object.entries(profiles).find(([, p]) => p && matchesUsername(p.username));
      if (profileMatch) {
        const [uid, p] = profileMatch;
        try {
          user = await admin.auth(app).getUser(uid);
          profile = p;
          index = { uid, username: p.username };
        } catch (_) {}
      }
    }

    // Last-resort migration lookup: Firebase Auth displayName is the original registration name.
    if (!user) {
      let pageToken;
      do {
        const page = await admin.auth(app).listUsers(1000, pageToken);
        user = page.users.find(candidate => matchesUsername(candidate.displayName));
        pageToken = page.nextPageToken;
      } while (!user && pageToken);
      if (user) {
        const snap = await db.ref('customerProfiles/' + user.uid).get();
        profile = snap.val() || null;
        index = { uid: user.uid, username: user.displayName };
      }
    }

    if (!user || !index?.uid || user.uid !== index.uid || user.disabled || user.uid === ADMIN_UID) {
      console.warn('Username login lookup miss:', { username: normalizeName(username), hasIndex: !!index?.uid, hasAuthUser: !!user, hasProfile: !!profile });
      return json(res, 401, { error: 'Tên tài khoản hoặc mật khẩu không chính xác.' });
    }

    const canonicalEmail = String(user.email || profile?.email || '').trim().toLowerCase();
    if (!canonicalEmail) {
      console.warn('Username login account has no email:', { uid: user.uid, username: normalizeName(username) });
      return json(res, 401, { error: 'Tài khoản này chưa có địa chỉ email đăng nhập. Vui lòng liên hệ Admin.' });
    }

    const authResponse = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + WEB_API_KEY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: canonicalEmail, password, returnSecureToken: true })
    });
    const authResult = await authResponse.json().catch(() => ({}));
    if (!authResponse.ok || authResult.localId !== index.uid) {
      return json(res, 401, { error: 'Tên tài khoản hoặc mật khẩu không chính xác.' });
    }

    const customToken = await admin.auth(app).createCustomToken(index.uid);
    return json(res, 200, { ok: true, customToken });
  } catch (error) {
    console.error('Username login failed:', { code: error.code || null, message: error.message || 'Unknown error' });
    return json(res, 500, { error: 'Không thể đăng nhập lúc này. Vui lòng thử lại sau.' });
  }
};
