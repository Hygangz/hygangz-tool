const admin = require('firebase-admin');

const ADMIN_UID = 'm6KaCB6Ig6ciaRRKVz1h9WMTPPD3';
const ADMIN_TELEGRAM_ID = String(process.env.TELEGRAM_ADMIN_ID || '6491286043');
const BOT_TOKEN = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
const API = BOT_TOKEN ? 'https://api.telegram.org/bot' + BOT_TOKEN : '';

function firebaseApp() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Missing Firebase service account.');
  return admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(raw)),
    databaseURL: process.env.FIREBASE_DATABASE_URL ||
      'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app'
  });
}

async function telegram(method, payload) {
  if (!API) throw new Error('Telegram bot is not configured.');
  const response = await fetch(API + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new Error(data.description || 'Telegram API request failed.');
  }
  return data.result;
}

function money(value) {
  return Number(value || 0).toLocaleString('vi-VN') + 'đ';
}

function orderMessage(order) {
  return [
    '🔔 HYGANGZ · CÓ YÊU CẦU XÁC NHẬN THANH TOÁN',
    '',
    '🧾 Mã đơn: ' + String(order.orderCode || order.id || '—'),
    '👤 Khách hàng: ' + String(order.username || 'Khách hàng'),
    '📧 Email: ' + String(order.email || '—'),
    '🎟️ Gói KEY: ' + String(order.planName || '—'),
    '💰 Số tiền: ' + money(order.amount),
    '🕒 Thời gian đặt: ' + new Date(Number(order.createdAt) || Date.now()).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }),
    '',
    '⚠️ Chỉ duyệt sau khi Admin đã kiểm tra tiền thực nhận.'
  ].join('\n');
}

async function notifyOrder(order) {
  if (!API) {
    console.warn('[telegram] Missing TELEGRAM_BOT_TOKEN; order notification skipped.');
    return false;
  }
  const message = await telegram('sendMessage', {
    chat_id: ADMIN_TELEGRAM_ID,
    text: orderMessage(order),
    reply_markup: {
      inline_keyboard: [[
        { text: '✅ DUYỆT ĐƠN', callback_data: 'hg:approve:' + order.id },
        { text: '❌ HỦY ĐƠN', callback_data: 'hg:reject:' + order.id }
      ]]
    }
  });
  return !!message.message_id;
}

async function answerCallback(id, text) {
  try { await telegram('answerCallbackQuery', { callback_query_id: id, text, show_alert: false }); }
  catch (error) { console.warn('[telegram] callback answer failed:', error.message); }
}

async function updateTelegramMessage(query, text) {
  const message = query.message;
  if (!message || !message.chat || !message.message_id) return;
  try {
    await telegram('editMessageText', {
      chat_id: message.chat.id,
      message_id: message.message_id,
      text,
      reply_markup: { inline_keyboard: [] }
    });
  } catch (error) {
    console.warn('[telegram] message update failed:', error.message);
  }
}

async function reviewOrder(query, action, orderId) {
  const db = admin.database(firebaseApp());
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(orderId)) {
    await answerCallback(query.id, 'Mã đơn không hợp lệ.');
    return;
  }

  const orderRef = db.ref('orders/' + orderId);
  const snap = await orderRef.get();
  if (!snap.exists()) {
    await answerCallback(query.id, 'Không tìm thấy đơn hàng.');
    return;
  }
  const order = snap.val() || {};
  if (order.status !== 'transfer_reported') {
    const state = order.status === 'approved' ? 'Đơn này đã được duyệt.' :
      order.status === 'cancelled' ? 'Đơn này đã bị hủy.' :
      'Đơn chưa ở trạng thái chờ duyệt chuyển khoản.';
    await answerCallback(query.id, state);
    if (order.status === 'approved' || order.status === 'cancelled') {
      await updateTelegramMessage(query, orderMessage({ ...order, id: orderId }) +
        (order.status === 'approved' ? '\n\n✅ TRẠNG THÁI: ĐÃ DUYỆT KEY' : '\n\n❌ TRẠNG THÁI: ĐÃ HỦY ĐƠN'));
    }
    return;
  }

  const now = Date.now();
  if (action === 'reject') {
    const result = await orderRef.transaction(current => {
      if (!current || current.status !== 'transfer_reported') return;
      return { ...current, status: 'cancelled', reviewedAt: now, reviewedBy: ADMIN_TELEGRAM_ID, reviewSource: 'telegram' };
    }, undefined, false);
    if (!result.committed) {
      await answerCallback(query.id, 'Đơn vừa được xử lý ở nơi khác.');
      return;
    }
    await db.ref('activityLogs').push({
      type: 'order_cancelled', orderId, orderCode: order.orderCode || '',
      uid: order.uid, actorUid: ADMIN_UID, actorName: 'HYGANGZ',
      reviewSource: 'telegram', createdAt: now
    });
    await answerCallback(query.id, 'Đã hủy đơn hàng.');
    await updateTelegramMessage(query, orderMessage({ ...order, id: orderId }) + '\n\n❌ TRẠNG THÁI: ĐÃ HỦY ĐƠN');
    return;
  }

  const claim = await orderRef.transaction(current => {
    if (!current || current.status !== 'transfer_reported') return;
    return { ...current, status: 'processing_approved', approvalStartedAt: now, reviewedBy: ADMIN_TELEGRAM_ID, reviewSource: 'telegram' };
  }, undefined, false);
  if (!claim.committed) {
    await answerCallback(query.id, 'Đơn vừa được xử lý ở nơi khác.');
    return;
  }

  try {
    const approvedOrder = claim.snapshot.val() || order;
    const uid = String(approvedOrder.uid || '');
    if (!/^[A-Za-z0-9_-]{10,128}$/.test(uid) || uid === ADMIN_UID) {
      throw new Error('UID khách hàng trong đơn không hợp lệ.');
    }
    const target = await admin.auth(firebaseApp()).getUser(uid);
    if (target.disabled) throw new Error('Tài khoản khách đang bị khóa.');

    const licenseRef = db.ref('licenses/' + uid);
    const existing = (await licenseRef.get()).val() || {};
    const days = Number(approvedOrder.days);
    if (!Number.isInteger(days) || days < 1 || days > 3650) throw new Error('Thời hạn gói KEY không hợp lệ.');
    const baseTime = existing.status === 'active' && Number(existing.expiresAt) > now
      ? Number(existing.expiresAt) : now;
    const license = {
      uid,
      username: String(approvedOrder.username || target.displayName || (target.email || '').split('@')[0] || 'Khách hàng').slice(0, 64),
      keyCode: 'ORDER-' + String(approvedOrder.orderCode || orderId),
      planName: String(approvedOrder.planName || ('KEY ' + days + ' NGÀY')),
      activatedAt: existing.status === 'active' && Number(existing.expiresAt) > now
        ? Number(existing.activatedAt) || now : now,
      expiresAt: baseTime + days * 86400000,
      status: 'active',
      source: 'purchase',
      orderId,
      grantedBy: ADMIN_UID
    };
    await licenseRef.set(license);
    await orderRef.update({
      status: 'approved',
      reviewedAt: Date.now(),
      reviewedBy: ADMIN_TELEGRAM_ID,
      reviewSource: 'telegram',
      activatedAt: license.activatedAt,
      licenseExpiresAt: license.expiresAt
    });
    await db.ref('activityLogs').push({
      type: 'order_approved', orderId, orderCode: approvedOrder.orderCode || '',
      uid, username: license.username, actorUid: ADMIN_UID,
      actorName: 'HYGANGZ', reviewSource: 'telegram', createdAt: Date.now()
    });
    await answerCallback(query.id, 'Đã duyệt đơn và kích hoạt KEY.');
    await updateTelegramMessage(query, orderMessage({ ...approvedOrder, id: orderId }) +
      '\n\n✅ TRẠNG THÁI: ĐÃ DUYỆT KEY' +
      '\n🔑 KEY: ' + license.keyCode +
      '\n⏳ Hết hạn: ' + new Date(license.expiresAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }));
  } catch (error) {
    await orderRef.update({ status: 'transfer_reported', approvalError: String(error.message || error).slice(0, 300) });
    await answerCallback(query.id, 'Chưa duyệt được: ' + String(error.message || error).slice(0, 150));
    console.error('[telegram] approve order failed:', error);
  }
}

async function handleUpdate(update) {
  if (update.message && update.message.text === '/start') {
    const fromId = String(update.message.from && update.message.from.id || '');
    if (fromId === ADMIN_TELEGRAM_ID) {
      await telegram('sendMessage', {
        chat_id: ADMIN_TELEGRAM_ID,
        text: '✅ HYGANGZ Admin Bot đã kết nối. Khi khách báo chuyển khoản, thông báo duyệt đơn sẽ gửi tại đây.'
      });
    }
    return;
  }
  const query = update.callback_query;
  if (!query) return;
  if (String(query.from && query.from.id || '') !== ADMIN_TELEGRAM_ID) {
    await answerCallback(query.id, 'Bạn không có quyền thao tác.');
    return;
  }
  const match = /^hg:(approve|reject):([A-Za-z0-9_-]{8,128})$/.exec(String(query.data || ''));
  if (!match) {
    await answerCallback(query.id, 'Thao tác không hợp lệ.');
    return;
  }
  await reviewOrder(query, match[1] === 'approve' ? 'approve' : 'reject', match[2]);
}

let pollingStarted = false;
async function startTelegramPolling() {
  if (pollingStarted || !API) return;
  pollingStarted = true;
  try {
    // This integration uses long polling; remove any old webhook registration first.
    await telegram('deleteWebhook', { drop_pending_updates: false });
  } catch (error) {
    console.error('[telegram] Could not prepare polling mode:', error.message);
  }
  console.log('[telegram] Admin order bot polling enabled.');
  let offset = 0;
  while (true) {
    try {
      const updates = await telegram('getUpdates', {
        offset,
        timeout: 25,
        allowed_updates: ['message', 'callback_query']
      });
      for (const update of updates || []) {
        offset = Math.max(offset, Number(update.update_id) + 1);
        try { await handleUpdate(update); }
        catch (error) { console.error('[telegram] update handler failed:', error); }
      }
    } catch (error) {
      console.error('[telegram] polling error:', error.message);
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
  }
}

module.exports = { notifyOrder, startTelegramPolling };
