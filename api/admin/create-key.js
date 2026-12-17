const admin = require('firebase-admin');
const crypto = require('crypto');

const ADMIN_UID = 'm6KaCB6Ig6ciaRRKVz1h9WMTPPD3';

function app() {
    if (admin.apps.length) return admin.app();
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (!raw) throw new Error('Missing Firebase service account.');
    return admin.initializeApp({
        credential: admin.credential.cert(JSON.parse(raw)),
        databaseURL: process.env.FIREBASE_DATABASE_URL || 'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app'
    });
}

module.exports = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');

    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ ok: false, error: 'Method not allowed.' });
    }

    console.info('[admin/create-key] POST received');

    try {
        const a = app();
        const header = req.headers.authorization || '';
        const token = header.startsWith('Bearer ') ? header.slice(7) : '';
        if (!token) return res.status(401).json({ ok: false, error: 'Admin login required.' });

        const decoded = await admin.auth(a).verifyIdToken(token);
        if (decoded.uid !== ADMIN_UID) return res.status(403).json({ ok: false, error: 'Admin only.' });

        const body = req.body || {};
        const durationMs = Number(body.durationMs);
        const durationLabel = String(body.durationLabel || '').trim().slice(0, 120);
        const maxUsers = Number(body.maxUsers ?? 1);
        if (!Number.isSafeInteger(durationMs) || durationMs < 1000 || durationMs > 3153600000000 || !durationLabel) {
            return res.status(400).json({ ok: false, error: 'Thời hạn KEY không hợp lệ.' });
        }
        if (!Number.isInteger(maxUsers) || maxUsers < 1 || maxUsers > 1000) {
            return res.status(400).json({ ok: false, error: 'Số tài khoản sử dụng phải từ 1 đến 1.000.' });
        }

        const db = admin.database(a);
        console.info('[admin/create-key] Firebase database:', a.options.databaseURL || '(missing databaseURL)');
        let code = '';
        let created = false;

        for (let attempt = 0; attempt < 5 && !created; attempt++) {
            code = 'HYGANGZ-' + crypto.randomBytes(5).toString('hex').toUpperCase();
            const keyRef = db.ref('keys/' + code);
            const result = await keyRef.transaction(current => current === null ? {
                durationMs,
                durationLabel,
                maxUsers,
                usedCount: 0,
                users: {},
                used: false,
                createdAt: Date.now(),
                createdBy: ADMIN_UID,
                createdByName: 'HYGANGZ'
            } : undefined, undefined, false);
            created = result.committed;
        }

        if (!created) throw new Error('Không tạo được mã KEY duy nhất, vui lòng thử lại.');

        // KEY đã được lưu thành công; nhật ký phụ không được phép làm thất bại giao dịch tạo KEY.
        const verifySaved = await db.ref('keys/' + code).get();
        console.info('[admin/create-key] KEY saved:', code, 'readBackExists:', verifySaved.exists(), 'keysPath:', db.ref('keys').toString());
        try {
            const log = db.ref('activityLogs').push();
            await log.set({
                type: 'key_created',
                keyCode: code,
                durationMs,
                durationLabel,
                actorUid: ADMIN_UID,
                actorName: 'HYGANGZ',
                createdAt: Date.now()
            });
        } catch (logError) {
            console.error('[admin/create-key] Activity log write failed:', logError);
        }

        return res.status(200).json({ ok: true, code, durationMs, durationLabel, maxUsers });
    } catch (error) {
        console.error('[admin/create-key] FAILED:', error);
        return res.status(500).json({
            ok: false,
            error: error && error.message ? error.message : 'Không thể tạo KEY.'
        });
    }
};
