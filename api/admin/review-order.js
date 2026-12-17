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

  let orderRef = null;
  let claimStartedAt = 0;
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
    orderRef = db.ref('orders/' + id);
    const snap = await orderRef.get();
    if (!snap.exists()) return res.status(404).json({ error: 'Không tìm thấy đơn hàng. Hãy tải lại danh sách.' });
    const order = snap.val() || {};

    if (status === 'approved' && order.status !== 'transfer_reported') {
      return res.status(409).json({
        error: order.status === 'approved' ? 'Đơn này đã được duyệt trước đó.' :
          order.status === 'cancelled' ? 'Đơn này đã bị hủy trước đó.' :
          order.status === 'processing_approved' ? 'Đơn đang được xử lý ở Telegram hoặc website. Vui lòng chờ.' :
          'Chỉ được duyệt sau khi khách đã báo chuyển khoản và Admin kiểm tra tiền thực nhận. Trạng thái hiện tại: ' + String(order.status || 'không xác định') + '.'
      });
    }
    if (status === 'cancelled' && !['pending', 'transfer_reported'].includes(order.status)) {
      return res.status(409).json({ error: 'Đơn đã được xử lý ở nơi khác. Trạng thái hiện tại: ' + String(order.status || 'không xác định') + '.' });
    }

    if (status === 'approved' && ((!order.uid && !order.telegramChatId) || !Number.isFinite(Number(order.days)) || Number(order.days) <= 0)) {
      return res.status(400).json({ error: 'Đơn hàng thiếu thông tin nhận KEY hoặc thời hạn KEY hợp lệ.' });
    }

    const now = Date.now();
    if (status === 'cancelled') {
      const cancelClaim = await orderRef.transaction(current => {
        if (!current || !['pending', 'transfer_reported'].includes(current.status)) return;
        return { ...current, status: 'cancelled', reviewedAt: now, reviewedBy: ADMIN_UID, updatedAt: now, reviewSource: 'web' };
      }, undefined, false);
      if (!cancelClaim.committed) {
        const latest = cancelClaim.snapshot.val() || {};
        return res.status(409).json({ error: 'Đơn vừa được xử lý ở nơi khác. Trạng thái hiện tại: ' + String(latest.status || 'không xác định') + '.' });
      }
      const cancelled = cancelClaim.snapshot.val();
      const logRef = db.ref('activityLogs').push();
      await logRef.set({
        type: 'order_cancelled', orderId: id, orderCode: order.orderCode || id,
        uid: order.uid || '', username: order.username || order.email || 'Khách hàng',
        actorUid: ADMIN_UID, actorName: 'HYGANGZ', reviewSource: 'web', createdAt: now
      });
      return res.status(200).json({ ok: true, status: 'cancelled', order: cancelled });
    }

    // Claim the order atomically so the website and Telegram bot cannot approve it simultaneously.
    claimStartedAt = now;
    const claim = await orderRef.transaction(current => {
      if (!current || current.status !== 'transfer_reported') return;
      return { ...current, status: 'processing_approved', approvalStartedAt: now, reviewedBy: ADMIN_UID, reviewSource: 'web', updatedAt: now };
    }, undefined, false);
    if (!claim.committed) {
      const latest = claim.snapshot.val() || {};
      return res.status(409).json({
        error: latest.status === 'approved' ? 'Đơn này đã được duyệt trước đó.' :
          latest.status === 'processing_approved' ? 'Đơn đang được xử lý ở Telegram hoặc website. Vui lòng chờ.' :
          'Trạng thái đơn vừa thay đổi: ' + String(latest.status || 'không xác định') + '. Hãy làm mới danh sách.'
      });
    }

    const claimedOrder = claim.snapshot.val() || order;
    let issuedKey = null;
    const updates = {};
    if (claimedOrder.uid) {
      const licenseRef = db.ref('licenses/' + claimedOrder.uid);
      const existing = (await licenseRef.get()).val() || {};
      const stillActive = existing.status === 'active' && Number(existing.expiresAt) > now;
      const baseTime = stillActive ? Number(existing.expiresAt) : now;
      updates['licenses/' + claimedOrder.uid] = {
        uid: claimedOrder.uid,
        username: claimedOrder.username || claimedOrder.email,
        keyCode: 'ORDER-' + (claimedOrder.orderCode || id),
        planName: claimedOrder.planName,
        activatedAt: stillActive ? Number(existing.activatedAt) || now : now,
        expiresAt: baseTime + Number(claimedOrder.days) * 86400000,
        status: 'active', source: 'web_order', orderId: id, grantedBy: ADMIN_UID
      };
    } else {
      issuedKey = await createOrderKey(claimedOrder, id);
    }

    const finalOrder = {
      ...claimedOrder, status: 'approved', reviewedAt: Date.now(),
      reviewedBy: ADMIN_UID, updatedAt: Date.now(), reviewSource: 'web'
    };
    if (Number(claimedOrder.expiresAt || 0) > 0 && now >= Number(claimedOrder.expiresAt)) finalOrder.adminOverrideExpired = true;
    if (issuedKey) {
      finalOrder.issuedKeyCode = issuedKey.code;
      finalOrder.keyIssuedAt = Date.now();
    }
    updates['orders/' + id] = finalOrder;

    const logRef = db.ref('activityLogs').push();
    updates['activityLogs/' + logRef.key] = {
      type: 'order_approved', orderId: id, orderCode: claimedOrder.orderCode || id,
      uid: claimedOrder.uid || '', username: claimedOrder.username || claimedOrder.email || 'Khách hàng',
      planName: claimedOrder.planName || '', amount: Number(claimedOrder.amount) || 0,
      keyCode: issuedKey ? issuedKey.code : '', actorUid: ADMIN_UID,
      actorName: 'HYGANGZ', reviewSource: 'web', createdAt: Date.now()
    };

    await db.ref().update(updates);
    await notifyGroupPurchase({ ...claimedOrder, username: claimedOrder.username || claimedOrder.email || claimedOrder.telegramUsername || 'Thành viên', planName: claimedOrder.planName });
    if (issuedKey) {
      try { await notifyCustomerKey(claimedOrder, issuedKey); }
      catch (notifyError) { console.error('[admin/review-order] Customer KEY notification failed:', notifyError); }
    }
    return res.status(200).json({ ok: true, status: 'approved', order: finalOrder });
  } catch (e) {
    if (orderRef && claimStartedAt) {
      try {
        await orderRef.transaction(current => {
          if (!current || current.status !== 'processing_approved' || Number(current.approvalStartedAt) !== claimStartedAt) return;
          return { ...current, status: 'transfer_reported', approvalError: String(e.message || e).slice(0, 300), updatedAt: Date.now() };
        }, undefined, false);
      } catch (recoveryError) {
        console.error('[admin/review-order] Could not release approval claim:', recoveryError);
      }
    }
    console.error('admin/review-order:', e);
    return res.status(500).json({ error: e.message || 'Không thể xử lý đơn hàng.' });
  }
};
