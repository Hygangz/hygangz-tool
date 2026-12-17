const admin = require('firebase-admin');
const ADMIN_UID = 'm6KaCB6Ig6ciaRRKVz1h9WMTPPD3';
function app() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Thiếu cấu hình máy chủ.');
  return admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(raw)),
    databaseURL: process.env.FIREBASE_DATABASE_URL || 'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app'
  });
}
async function identity(req) {
  const a = app(), h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) { const e = new Error('Cần đăng nhập.'); e.status = 401; throw e; }
  const decoded = await admin.auth(a).verifyIdToken(h.slice(7));
  return { a, decoded };
}
function fail(status,message){const e=new Error(message);e.status=status;throw e;}
function normalizeName(value){
  return String(value||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('vi');
}
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const { a, decoded } = await identity(req);
    const auth = admin.auth(a), db = admin.database(a);
    if (req.method === 'POST') {
      const body = req.body || {};
      const user = await auth.getUser(decoded.uid);
      let username = String(body.username || user.displayName || (user.email || '').split('@')[0]).normalize('NFKC').trim().replace(/\s+/g,' ').slice(0,64);
      if (!username || username.length < 3) fail(400,'Tên đăng nhập phải có ít nhất 3 ký tự.');
      if (normalizeName(username) === normalizeName('HYGANGZ')) fail(409,'Tên đăng nhập này đã được sử dụng. Vui lòng chọn tên khác.');
      const source = body.source === 'auxiliary' ? 'auxiliary' : body.source === 'login' ? 'login' : 'registration';
      const profileRef = db.ref('customerProfiles/' + user.uid);
      const existingProfile = (await profileRef.get()).val() || {};
      // Older records may have stored the complete Gmail address as the username.
      // Normalize only that exact match to the part before @; preserve genuinely
      // different usernames that customers entered during registration.
      const emailLower = String(user.email || '').trim().toLowerCase();
      const emailLocalPart = emailLower.split('@')[0];
      const storedName = String(existingProfile.username || '').trim();
      const authDisplayName = String(user.displayName || '').trim();
      // Repair profiles that were incorrectly saved with the Gmail local-part
      // instead of the custom username entered during registration.
      const legacyEmailAsUsername = !!emailLower && (
        storedName.toLowerCase() === emailLower ||
        (storedName.toLowerCase() === emailLocalPart && !!authDisplayName &&
          normalizeName(authDisplayName) !== normalizeName(emailLocalPart))
      );
      if (legacyEmailAsUsername) {
        username = (authDisplayName && normalizeName(authDisplayName) !== normalizeName(emailLocalPart)
          ? authDisplayName : emailLocalPart).slice(0,64);
        const indexKey = encodeURIComponent(normalizeName(username)).replace(/\\./g,'%2E');
        const indexRef = db.ref('usernameIndex/' + indexKey);
        const claim = await indexRef.transaction(current => {
          if (current && current.uid !== user.uid) return;
          return { uid:user.uid, username, createdAt:Number(existingProfile.createdAt)||Date.now() };
        }, undefined, false);
        if (!claim.committed) fail(409,'Không thể chuẩn hóa tên đăng nhập vì tên này đã được sử dụng. Vui lòng liên hệ Admin.');
        if (String(user.displayName || '') !== username) {
          await auth.updateUser(user.uid, { displayName: username });
        }
      } else if (existingProfile.username) {
        // Registration retries for an already-created UID must reuse its canonical username.
        username = storedName.slice(0,64);
      }
      if (source === 'registration' && !existingProfile.username) {
        const [profilesSnap, auxSnap] = await Promise.all([
          db.ref('customerProfiles').get(),
          db.ref('auxiliaryAccounts').get()
        ]);
        const profiles = profilesSnap.val() || {}, auxiliary = auxSnap.val() || {};
        const duplicateProfile = Object.entries(profiles).some(([uid,p]) => uid !== user.uid && normalizeName(p && p.username) === normalizeName(username));
        const duplicateAux = Object.values(auxiliary).some(p => normalizeName(p && p.username) === normalizeName(username));
        let duplicateAuthName = false, pageToken;
        do {
          const page = await auth.listUsers(1000, pageToken);
          duplicateAuthName = page.users.some(other => other.uid !== user.uid && normalizeName(other.displayName) === normalizeName(username));
          pageToken = page.nextPageToken;
        } while (!duplicateAuthName && pageToken);
        if (duplicateProfile || duplicateAux || duplicateAuthName) fail(409,'Tên đăng nhập "' + username + '" đã có người sử dụng. Vui lòng đặt tên khác nhé!');
        const indexRef = db.ref('usernameIndex/' + encodeURIComponent(normalizeName(username)).replace(/\./g,'%2E'));
        const claim = await indexRef.transaction(current => {
          if (current && current.uid !== user.uid) return;
          return { uid:user.uid, username, createdAt:Date.now() };
        }, undefined, false);
        if (!claim.committed) fail(409,'Tên đăng nhập "' + username + '" đã có người sử dụng. Vui lòng đặt tên khác nhé!');
      } else if (existingProfile.username && normalizeName(existingProfile.username) !== normalizeName(username) && source === 'registration') {
        fail(409,'Tài khoản này đã có tên đăng nhập. Vui lòng đăng nhập lại.');
      }
      const record = { uid:user.uid, username, email:user.email||'', createdAt:Number(existingProfile.createdAt)||Date.now(), source:source==='auxiliary'?'auxiliary':'registration', updatedAt:Date.now() };
      await profileRef.update(record);
      return res.status(200).json({ok:true,profile:record});
    }
    if (req.method === 'GET') {
      if (decoded.uid !== ADMIN_UID) fail(403,'Không có quyền quản trị.');
      const [profilesSnap, auxSnap, licensesSnap] = await Promise.all([db.ref('customerProfiles').get(), db.ref('auxiliaryAccounts').get(), db.ref('licenses').get()]);
      const profiles=profilesSnap.val()||{}, auxiliary=auxSnap.val()||{}, licenses=licensesSnap.val()||{}, users=[];
      const seenNames = new Set();
      const seenEmails = new Set();
      let pageToken;
      do {
        const page=await auth.listUsers(1000,pageToken);
        for(const u of page.users){
          if(u.uid===ADMIN_UID)continue;
          const p=profiles[u.uid]||{}, ax=auxiliary[u.uid]||{};
          const username=p.username||u.displayName||ax.username||(u.email||'').split('@')[0];
          const email=u.email||p.email||'';
          users.push({uid:u.uid,username,email,disabled:!!u.disabled,source:ax.username?'auxiliary':(p.source||'registration'),auxiliaryStatus:ax.status||'',keyStatus:licenses[u.uid]&&licenses[u.uid].status==='active'&&Number(licenses[u.uid].expiresAt)>Date.now()?'active':'inactive',keyDuration:licenses[u.uid]&&licenses[u.uid].planName||'',note:ax.note||'',createdAt:p.createdAt||u.metadata.creationTime||''});
          if(username)seenNames.add(normalizeName(username));
          if(email)seenEmails.add(String(email).trim().toLowerCase());
        }
        pageToken=page.pageToken;
      }while(pageToken);
      // Legacy migration records are stored in auxiliaryAccounts but have no Firebase Auth UID.
      for (const [uid, account] of Object.entries(auxiliary)) {
        if (!account || account.source !== 'legacy_migration') continue;
        const username = String(account.username || '').trim();
        const email = String(account.email || '').trim();
        const nameKey = normalizeName(username);
        const emailKey = email.toLowerCase();
        if (!username || seenNames.has(nameKey) || (emailKey && seenEmails.has(emailKey))) continue;
        users.push({
          uid,
          username,
          email,
          disabled: false,
          source: 'auxiliary',
          auxiliaryStatus: 'not_issued',
          keyStatus: 'inactive',
          keyDuration: '',
          note: account.note || '',
          createdAt: account.createdAt || ''
        });
        seenNames.add(nameKey);
        if (emailKey) seenEmails.add(emailKey);
      }
      return res.status(200).json({users});
    }
    res.setHeader('Allow','GET, POST');
    return res.status(405).json({error:'Method not allowed.'});
  }catch(e){return res.status(e.status||500).json({error:e.message||'Server error.'});}
};