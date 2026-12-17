const admin = require('firebase-admin');
const ADMIN_UID = 'm6KaCB6Ig6ciaRRKVz1h9WMTPPD3';
const { notifyGroupPurchase, createOrderKey, notifyCustomerKey } = require('../../lib/telegram');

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
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    const a = app();
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return res.status(401).json({ error: 'Admin login required.' });

    const decoded = await admin.auth(a).verifyIdToken(token);
    if (decoded.uid !== ADMIN_UID) return res.status(403).json({ error: 'Admin only.' });

    const body = req.body || {};
    const id = String(body.orderId || '');
    const status = body.status;
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(id) || !['approved', 'cancelled'].includes(status)) {
      return res.status(400).json({ error: 'Thông tin đơn hàng không hợp lệ.' });
    }

    const db = admin.database(a);
    const orderRef = db.ref('orders/' + id);
    const snap = await orderRef.get();
    if (!snap.exists()) return res.status(404).json({ error: 'Không tìm thấy đơn hàng. Hãy tải lại danh sách.' });

    const order = snap.val() || {};
    if (!['pending', 'transfer_reported'].includes(order.status)) {
      return res.status(409).json({
        error: order.status === 'approved' ? 'Đơn này đã được duyệt trước đó.' :
          order.status === 'cancelled' ? 'Đơn này đã bị hủy trước đó.' :
          'Trạng thái đơn đã thay đổi. Hãy làm mới danh sách.'
      });
    }

    if (status === 'approved' && ((!order.uid && !order.telegramChatId) || !Number.isFinite(Number(order.days)) || Number(order.days) <= 0)) {
      return res.status(400).json({ error: 'Đơn hàng thiếu thông tin nhận KEY hoặc thời hạn KEY hợp lệ.' });
    }

    // Admin được phép xử lý đơn hết hạn; chỉ khách hàng mới bị khóa thao tác.
    // Dùng một lần cập nhật đa đường dẫn để cập nhật trạng thái, KEY và nhật ký đồng thời.
    const now = Date.now();
    const updates = {};
    const finalOrder = {
      ...order,
      status,
      reviewedAt: now,
      reviewedBy: ADMIN_UID,
      updatedAt: now
    };
    if (Number(order.expiresAt || 0) > 0 && now >= Number(order.expiresAt)) {
      finalOrder.adminOverrideExpired = true;
    }

    updates['orders/' + id] = finalOrder;

    let issuedKey = null;
    if (status === 'approved') {
      if (order.uid) {
        updates['licenses/' + order.uid] = {
          uid: order.uid,
          username: order.username || order.email,
          keyCode: 'ORDER-' + (order.orderCode || id),
          planName: order.planName,
          activatedAt: now,
          expiresAt: now + Number(order.days) * 86400000,
          status: 'active',
          source: 'web_order',
          orderId: id
        };
      } else {
        issuedKey = await createOrderKey(order, id);
        finalOrder.issuedKeyCode = issuedKey.code;
        finalOrder.keyIssuedAt = now;
        updates['orders/' + id] = finalOrder;
      }
    }

    const logRef = db.ref('activityLogs').push();
    updates['activityLogs/' + logRef.key] = {
      type: 'order_' + status,
      orderId: id,
      orderCode: order.orderCode || id,
      uid: order.uid || '',
      username: order.username || order.email || 'Khách hàng',
      planName: order.planName || '',
      amount: Number(order.amount) || 0,
      actorUid: ADMIN_UID,
      actorName: 'HYGANGZ',
      createdAt: now
    };

    await db.ref().update(updates);
    if (status === 'approved') {
      await notifyGroupPurchase({ ...order, username: order.username || order.email || order.telegramUsername || 'Thành viên', planName: order.planName });
      if (issuedKey) {
        try { await notifyCustomerKey(order, issuedKey); }
        catch (notifyError) { console.error('[admin/review-order] Customer KEY notification failed:', notifyError); }
      }
    }
    return res.status(200).json({ ok: true, status, order: finalOrder });
  } catch (e) {
    console.error('admin/review-order:', e);
    return res.status(500).json({ error: e.message || 'Không thể xử lý đơn hàng.' });
  }
};
