const admin = require('firebase-admin');
const crypto = require('crypto');

const ADMIN_UID = 'm6KaCB6Ig6ciaRRKVz1h9WMTPPD3';
const ADMIN_TELEGRAM_ID = String(process.env.TELEGRAM_ADMIN_ID || '6491286043');
const BOT_TOKEN = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
const API = BOT_TOKEN ? 'https://api.telegram.org/bot' + BOT_TOKEN : '';
const BANK = { name: 'MB Bank', account: '0947980353', owner: 'LA BAO HY' };
const TRIAL_HOURS = Math.min(24, Math.max(1, Number(process.env.TELEGRAM_TRIAL_HOURS || 1)));
const PLANS = {
  day1: { name: 'KEY 1 NGÀY', days: 1, amount: 50000 },
  day3: { name: 'KEY 3 NGÀY', days: 3, amount: 100000 },
  day7: { name: 'KEY 7 NGÀY', days: 7, amount: 200000 },
  day15: { name: 'KEY 15 NGÀY', days: 15, amount: 350000 },
  day30: { name: 'KEY 30 NGÀY', days: 30, amount: 500000 },
  day45: { name: 'KEY 45 NGÀY VIP', days: 45, amount: 700000 },
  day60: { name: 'KEY 60 NGÀY', days: 60, amount: 850000 }
};
let botUsername = '';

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
function db() { return admin.database(firebaseApp()); }
async function telegram(method, payload) {
  if (!API) throw new Error('Telegram bot is not configured.');
  const response = await fetch(API + '/' + method, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.description || 'Telegram API request failed.');
  return data.result;
}
function money(value) { return Number(value || 0).toLocaleString('vi-VN') + 'đ'; }
const SOURCE_DEFAULT_PRICES = { sunwin: 299000, go88: 159000, hitclub: 249000, b52: 139000, rikvip: 129000, lc79: 199000, combo: 735000 };
const SOURCE_NAMES = { sunwin: 'Sunwin', go88: 'Go88', hitclub: 'Hitclub', b52: 'B52', rikvip: 'Rikvip', lc79: 'LC79', combo: 'FULL SOURCE · 735 SOURCE' };
async function getSourcePrices() {
  const saved = (await db().ref('telegramConfig/sourcePrices').get()).val() || {};
  return { ...SOURCE_DEFAULT_PRICES, ...saved };
}

function parsePromoDate(value) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})$/.exec(String(value || '').trim());
  if (!m) return NaN;
  const [,d,mo,y,h,mi] = m;
  const ts = Date.UTC(+y,+mo-1,+d,+h-7,+mi), check = new Date(ts+7*3600000);
  return check.getUTCFullYear()===+y && check.getUTCMonth()===+mo-1 && check.getUTCDate()===+d && check.getUTCHours()===+h && check.getUTCMinutes()===+mi ? ts : NaN;
}
function promoWhen(ts) { return new Date(Number(ts)).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}); }
async function activePromo(kind) {
  const p=(await db().ref('telegramConfig/promotions/'+kind).get()).val();
  return p && p.enabled===true && Date.now()>=Number(p.startsAt) && Date.now()<=Number(p.endsAt) ? p : null;
}
function promoAmount(base,p) {
  if (!p) return Number(base);
  const cut=p.type==='percent' ? Math.round(base*Math.min(90,Number(p.value))/100) : Math.min(base,Number(p.value));
  return Math.max(1000,Math.min(base,Math.round((base-cut)/1000)*1000));
}
function promoLabel(base,p) { const n=promoAmount(base,p); return n<base ? money(base)+' → '+money(n) : money(base); }
function promoPreviewText(kind,p,prices) {
  const rows=kind==='key' ? Object.values(PLANS).map(x=>'• '+x.name+': '+promoLabel(x.amount,p)) :
    Object.keys(SOURCE_NAMES).map(id=>'• '+SOURCE_NAMES[id]+': '+promoLabel(prices[id],p));
  return '🎉 HYGANGZ · XEM TRƯỚC KHUYẾN MÃI\n\nÁp dụng: '+(kind==='key'?'TẤT CẢ GÓI KEY':'TẤT CẢ SOURCE')+
    '\nMức giảm: '+(p.type==='percent'?p.value+'%':money(p.value))+
    '\nBắt đầu: '+promoWhen(p.startsAt)+'\nKết thúc: '+promoWhen(p.endsAt)+'\n\n'+rows.join('\n');
}
async function showPromotions(chatId) {
  const [k,s]=await Promise.all([db().ref('telegramConfig/promotions/key').get(),db().ref('telegramConfig/promotions/source').get()]);
  const status=p=>!p.enabled?'Đang tắt':Date.now()<p.startsAt?'Chưa bắt đầu':Date.now()>p.endsAt?'Đã kết thúc':'Đang chạy';
  const kp=k.val()||{}, sp=s.val()||{};
  await telegram('sendMessage',{chat_id:chatId,text:'🎉 QUẢN LÝ KHUYẾN MÃI\n\n💎 KEY: '+status(kp)+'\n🛍️ SOURCE: '+status(sp),
    reply_markup:{inline_keyboard:[
      [{text:'💎 TẠO KHUYẾN MÃI KEY',callback_data:'admin:promo:new:key'}],
      [{text:'🛍️ TẠO KHUYẾN MÃI SOURCE',callback_data:'admin:promo:new:source'}],
      [{text:'⛔ TẮT KHUYẾN MÃI KEY',callback_data:'admin:promo:off:key'}],
      [{text:'⛔ TẮT KHUYẾN MÃI SOURCE',callback_data:'admin:promo:off:source'}],
      [{text:'↻ TẢI LẠI',callback_data:'admin:promotions'}]
    ]}});
}
async function sendSourcePriceAdminMenu(chatId) {
  const prices = await getSourcePrices();
  const rows = [
    [{ text: '☀️ Sunwin · ' + promoLabel(prices.sunwin,sourcePromo), callback_data: 'admin:sourceprice:sunwin' }],
    [{ text: '🎮 Go88 · ' + promoLabel(prices.go88,sourcePromo), callback_data: 'admin:sourceprice:go88' }],
    [{ text: '🔥 Hitclub · ' + promoLabel(prices.hitclub,sourcePromo), callback_data: 'admin:sourceprice:hitclub' }],
    [{ text: '💎 B52 · ' + promoLabel(prices.b52,sourcePromo), callback_data: 'admin:sourceprice:b52' }],
    [{ text: '🎯 Rikvip · ' + promoLabel(prices.rikvip,sourcePromo), callback_data: 'admin:sourceprice:rikvip' }],
    [{ text: '🌀 LC79 · ' + promoLabel(prices.lc79,sourcePromo), callback_data: 'admin:sourceprice:lc79' }],
    [{ text: '🎁 Combo 6 source · ' + promoLabel(prices.combo,sourcePromo), callback_data: 'admin:sourceprice:combo' }]
  ];
  await telegram('sendMessage', {
    chat_id: chatId,
    text: '💰 HYGANGZ · QUẢN LÝ GIÁ SOURCE\n\nGiá hiện tại:\n' +
      Object.keys(SOURCE_NAMES).map(id => '• ' + SOURCE_NAMES[id] + ': ' + money(prices[id])).join('\n') +
      '\n\nChọn gói muốn đổi giá. Giá được lưu trực tiếp trên Firebase.',
    reply_markup: { inline_keyboard: rows }
  });
}

async function createOrderKey(order, orderId) {
  const database = db();
  if (order.issuedKeyCode) {
    const existing = await database.ref('keys/' + order.issuedKeyCode).get();
    if (existing.exists()) return { code: order.issuedKeyCode, ...(existing.val() || {}) };
  }
  const days = Number(order.days);
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new Error('Thời hạn gói KEY không hợp lệ.');
  const durationMs = days * 86400000;
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = 'HYGANGZ-' + crypto.randomBytes(5).toString('hex').toUpperCase();
    const ref = database.ref('keys/' + code);
    const result = await ref.transaction(current => current === null ? {
      durationMs, durationLabel: String(order.planName || ('KEY ' + days + ' NGÀY')).slice(0, 120),
      maxUsers: 1, usedCount: 0, users: {}, used: false, createdAt: Date.now(),
      createdBy: ADMIN_UID, createdByName: 'HYGANGZ', source: 'telegram_purchase', orderId: String(orderId)
    } : undefined, undefined, false);
    if (result.committed) return { code, ...(result.snapshot.val() || {}) };
  }
  throw new Error('Không tạo được KEY duy nhất. Vui lòng thử duyệt lại.');
}

async function notifyCustomerKey(order, key) {
  if (!API || !order.telegramChatId || !key || !key.code) return false;
  await telegram('sendMessage', {
    chat_id: order.telegramChatId,
    text: [
      '🎉 HYGANGZ · THANH TOÁN THÀNH CÔNG', '',
      '✅ Admin đã xác nhận thanh toán của bạn.',
      '💎 Gói đã mua: ' + String(order.planName || 'KEY').slice(0, 80),
      '🔑 KEY CỦA BẠN: ' + key.code, '',
      '📌 CÁCH KÍCH HOẠT',
      '1. Đăng nhập website HYGANGZ.',
      '2. Mở mục “XÁC NHẬN KEY” / “NHẬP KEY”.',
      '3. Dán KEY phía trên và xác nhận kích hoạt.', '',
      '⏳ Thời hạn: ' + Number(order.days) + ' ngày kể từ lúc kích hoạt.',
      '🔒 KEY chỉ dùng một lần cho một tài khoản. Không chia sẻ KEY cho người khác.'
    ].join('\n'),
    reply_markup: { inline_keyboard: [[{ text: '🌐 MỞ WEBSITE HYGANGZ', url: 'https://hygangz-tool-render-ux5o.onrender.com' }]] }
  });
  return true;
}
function safe(value) { return String(value || '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])); }

function orderMessage(order) {
  return [
    '🔔 HYGANGZ · CÓ YÊU CẦU XÁC NHẬN THANH TOÁN', '',
    '🧾 Mã đơn: ' + String(order.orderCode || order.id || '—'),
    '👤 Khách hàng: ' + String(order.username || 'Khách hàng'),
    '📱 Telegram: ' + (order.telegramUsername ? '@' + String(order.telegramUsername) : String(order.username || 'Khách hàng')),
    '🎟️ Gói KEY: ' + String(order.planName || '—'),
    ...(Number(order.discountAmount||0)>0 ? ['🏷️ Giá gốc: '+money(order.originalAmount),'🎉 Giảm giá: -'+money(order.discountAmount)] : []),
    '💰 Số tiền: ' + money(order.amount),
    '🕒 Thời gian đặt: ' + new Date(Number(order.createdAt) || Date.now()).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }),
    '', '⚠️ Chỉ duyệt sau khi Admin đã kiểm tra tiền thực nhận.'
  ].join('\n');
}
function publicAccountName(order) {
  // Only show the website login username; never expose the email address.
  const candidates = [order.loginUsername, order.accountUsername, order.userName];
  const raw = String(candidates.find(value => value && !String(value).includes('@')) || 'Thành viên').trim();
  if (raw.length <= 3) return raw + '***';
  return raw.slice(0, 3) + '***';
}
async function notifyGroupPurchase(order) {
  try {
    if (!API) return false;
    const groupSnap = await db().ref('telegramConfig/groupChatId').get();
    const groupChatId = groupSnap.val();
    if (!groupChatId) {
      console.warn('[telegram] Group purchase announcement skipped: run /postmenu in the target group first.');
      return false;
    }
    let accountOrder = order || {};
    // Older orders may not contain loginUsername; recover it from the website profile.
    if (!accountOrder.loginUsername && accountOrder.uid) {
      const profile = (await db().ref('customerProfiles/' + accountOrder.uid).get()).val() || {};
      if (profile.username) accountOrder = { ...accountOrder, loginUsername: profile.username };
    }
    const planName = String(accountOrder.planName || accountOrder.plan || 'Gói KEY').slice(0, 80);
    const username = publicAccountName(accountOrder);
    const message = [
      '🎉 HYGANGZ · MUA KEY THÀNH CÔNG',
      '👤 Tài khoản: ' + username,
      '💎 Gói: ' + planName,
      '💰 Đã thanh toán: ' + money(accountOrder.amount),
      '✅ Thanh toán xác nhận · KEY đã cấp',
      '',
      '💙 Cảm ơn bạn đã tin tưởng HYGANGZ!'
    ].join('\n');
    await telegram('sendMessage', { chat_id: groupChatId, text: message, disable_web_page_preview: true });
    return true;
  } catch (error) {
    console.warn('[telegram] Group purchase announcement failed:', error.message);
    return false;
  }
}
async function notifyOrder(order) {
  if (!API) { console.warn('[telegram] Missing TELEGRAM_BOT_TOKEN; order notification skipped.'); return false; }
  const message = await telegram('sendMessage', {
    chat_id: ADMIN_TELEGRAM_ID, text: orderMessage(order),
    reply_markup: { inline_keyboard: [[
      { text: '✅ DUYỆT ĐƠN', callback_data: 'hg:approve:' + order.id },
      { text: '❌ HỦY ĐƠN', callback_data: 'hg:reject:' + order.id }
    ]] }
  });
  try {
    await db().ref('orders/' + order.id).update({
      adminTelegramChatId: String(ADMIN_TELEGRAM_ID),
      adminTelegramMessageId: Number(message.message_id),
      adminTelegramNotifiedAt: Date.now()
    });
  } catch (error) { console.warn('[telegram] could not save admin message reference:', error.message); }
  return !!message.message_id;
}
async function answerCallback(id, text) {
  try { await telegram('answerCallbackQuery', { callback_query_id: id, text, show_alert: false }); }
  catch (error) { console.warn('[telegram] callback answer failed:', error.message); }
}
async function updateTelegramMessage(query, text, keepReviewButtons = false) {
  const message = query.message;
  if (!message || !message.chat || !message.message_id) return;
  const match = /^hg:(approve|reject):([A-Za-z0-9_-]{8,128})$/.exec(String(query.data || ''));
  const replyMarkup = keepReviewButtons && match ? { inline_keyboard: [[
    { text: '✅ DUYỆT ĐƠN', callback_data: 'hg:approve:' + match[2] },
    { text: '❌ HỦY ĐƠN', callback_data: 'hg:reject:' + match[2] }
  ]] } : { inline_keyboard: [] };
  try {
    await telegram('editMessageText', {
      chat_id: message.chat.id, message_id: message.message_id, text,
      reply_markup: replyMarkup
    });
  } catch (error) { console.warn('[telegram] message update failed:', error.message); }
}

function plansKeyboard(isAdmin = false, promo = null) {
  const keyboard = { inline_keyboard: [
    [{ text: '1 ngày · ' + promoLabel(50000,promo), callback_data: 'shop:plan:day1' }, { text: '3 ngày · ' + promoLabel(100000,promo), callback_data: 'shop:plan:day3' }],
    [{ text: '7 ngày · ' + promoLabel(200000,promo), callback_data: 'shop:plan:day7' }, { text: '15 ngày · ' + promoLabel(350000,promo), callback_data: 'shop:plan:day15' }],
    [{ text: '30 ngày · ' + promoLabel(500000,promo), callback_data: 'shop:plan:day30' }],
    [{ text: '45 ngày VIP · ' + promoLabel(700000,promo), callback_data: 'shop:plan:day45' }, { text: '60 ngày · ' + promoLabel(850000,promo), callback_data: 'shop:plan:day60' }],
    [{ text: '🎁 MỜI BẠN BÈ NHẬN KEY TOOL', callback_data: 'ref:invite' }],
    [{ text: '🛒 MUA SOURCE TOOL', callback_data: 'source:menu' }]
  ] };
  if (isAdmin) keyboard.inline_keyboard.push(
    [{ text: '🎁 DÙNG THỬ (CHỈ ADMIN)', callback_data: 'shop:trial' }],
    [{ text: '🛠️ MỞ MENU QUẢN TRỊ', callback_data: 'admin:menu' }]
  );
  return keyboard;
}
function privateMenuText(name, isAdmin = false) {
  return '🛍️ HYGANGZ · MUA KEY\n\nXin chào ' + name + '! Chọn gói KEY bên dưới.' +
    (isAdmin ? '\n\n🎁 Chế độ dùng thử chỉ dành riêng cho Admin (' + TRIAL_HOURS + ' giờ).' : '') +
    '\n\n🔒 Đơn hàng và thông tin cá nhân chỉ gửi trong cuộc trò chuyện riêng này.';
}
async function showPlans(chatId, name, isAdmin = false) {
  const promo=await activePromo('key');
  await telegram('sendMessage', { chat_id: chatId, text: privateMenuText(name, isAdmin)+(promo?'\n\n🎉 Giá ưu đãi đang áp dụng. Giá gốc → giá giảm.':''), reply_markup: plansKeyboard(isAdmin,promo) });
}
async function showAdminMenu(chatId) {
  await telegram('sendMessage', {
    chat_id: chatId,
    text: '🛠️ HYGANGZ · MENU QUẢN TRỊ\n\nChọn chức năng bạn muốn sử dụng:',
    reply_markup: { inline_keyboard: [
      [{ text: '📢 SOẠN / LÊN LỊCH THÔNG BÁO', callback_data: 'admin:broadcast' }],
      [{ text: '🗓️ QUẢN LÝ LỊCH THÔNG BÁO', callback_data: 'admin:schedules' }],
      [{ text: '📋 ĐƠN HÀNG CHỜ DUYỆT', callback_data: 'admin:orders' }],
      [{ text: '🎁 CẤU HÌNH MỜI BẠN', callback_data: 'admin:referral' }],
      [{ text: '📌 CẬP NHẬT MENU NHÓM', callback_data: 'admin:postmenu' }],
      [{ text: '🛑 TẮT THÔNG BÁO TỰ ĐỘNG', callback_data: 'admin:stopbroadcast' }],
      [{ text: '🛍️ BẢNG GIÁ / MUA KEY', callback_data: 'admin:shop' }],
      [{ text: '💰 QUẢN LÝ GIÁ SOURCE', callback_data: 'admin:sourceprices' }],
      [{ text: '🎉 QUẢN LÝ KHUYẾN MÃI', callback_data: 'admin:promotions' }]
    ] }
  });
}
async function sendGroupMenu(chatId) {
  if (!botUsername) {
    const me = await telegram('getMe', {});
    botUsername = me.username || '';
  }
  const botLink = botUsername ? 'https://t.me/' + botUsername + '?start=buy' : '';
  const keyboard = [];
  if (botLink) keyboard.push([{ text: '🛒 MUA KEY', url: botLink }]);
  const referralLink = botUsername ? 'https://t.me/' + botUsername + '?start=ref' : '';
  if (referralLink) keyboard.push([{ text: '🎁 MỜI BẠN BÈ NHẬN KEY TOOL', url: referralLink }]);
  keyboard.push([{ text: '🌐 TRUY CẬP WEBSITE', url: 'https://hygangz-tool-render-ux5o.onrender.com' }]);
  const menuText = [
    '💎 HYGANGZ · BẢNG GIÁ KEY',
    '',
    '🔹 1 NGÀY: 50.000đ',
    '🔹 3 NGÀY: 100.000đ',
    '🔹 7 NGÀY: 200.000đ',
    '🔹 15 NGÀY: 350.000đ',
    '🔹 30 NGÀY: 500.000đ',
    '🔹 45 NGÀY VIP: 700.000đ',
    '🔹 60 NGÀY: 850.000đ',
    '',
    '🛒 Nhấn MUA KEY để mở bot và chọn gói muốn mua.',
    '🔒 Đơn hàng, mã QR và trạng thái thanh toán được gửi riêng cho từng khách.',
    '',
    '⚠️ Không gửi thông tin chuyển khoản hoặc mã KEY trong nhóm.'
  ].join('\n');
  const configRef = db().ref('telegramConfig');
  const saved = (await configRef.get()).val() || {};
  let result;
  const markup = { inline_keyboard: keyboard };
  if (String(saved.groupChatId || '') === String(chatId) && saved.groupMenuMessageId) {
    try {
      result = await telegram('editMessageText', { chat_id: chatId, message_id: Number(saved.groupMenuMessageId), text: menuText, reply_markup: markup });
    } catch {
      result = await telegram('sendMessage', { chat_id: chatId, text: menuText, reply_markup: markup });
    }
  } else result = await telegram('sendMessage', { chat_id: chatId, text: menuText, reply_markup: markup });
  await configRef.update({ groupChatId: String(chatId), groupMenuMessageId: Number(result.message_id || saved.groupMenuMessageId || 0), groupMenuUpdatedAt: Date.now() });
  return result;
}
async function saveSession(userId, value) {
  await db().ref('telegramSessions/' + userId).set({ ...value, updatedAt: Date.now() });
}
async function getSession(userId) {
  return (await db().ref('telegramSessions/' + userId).get()).val() || {};
}
async function createTelegramOrder(chatId, tgUser, planId) {
  const plan = PLANS[planId];
  if (!plan) throw new Error('Gói KEY không hợp lệ.');
  const database = db(), now = Date.now(), telegramUserId = String(tgUser.id);
  const openSnap = await database.ref('orders').get();
  let hasOpen = false;
  openSnap.forEach(child => {
    const item = child.val() || {};
    if (String(item.telegramUserId || '') === telegramUserId &&
        (item.status === 'transfer_reported' || item.status === 'processing_approved' ||
         (item.status === 'pending' && Number(item.expiresAt || 0) > now))) hasOpen = true;
  });
  if (hasOpen) throw new Error('Bạn đang có đơn hàng chưa kết thúc. Hãy hoàn tất hoặc chờ đơn cũ hết hạn trước khi tạo đơn mới.');
  const promo=await activePromo('key');
  const finalAmount=promoAmount(plan.amount,promo);
  const orderCode = 'HG' + String(now).slice(-8) + crypto.randomBytes(2).toString('hex').toUpperCase();
  const ref = database.ref('orders').push();
  const order = {
    uid: '', username: String(tgUser.first_name || tgUser.username || 'Khách Telegram').slice(0, 64),
    telegramUsername: String(tgUser.username || ''), telegramUserId, telegramChatId: String(chatId),
    planId, planName: plan.name, days: plan.days, amount: finalAmount, originalAmount: plan.amount, discountAmount: plan.amount-finalAmount, orderCode,
    status: 'pending', source: 'telegram', createdAt: now, expiresAt: now + 300000
  };
  await ref.set(order);
  return { id: ref.key, ...order };
}
async function showPayment(chatId, order) {
  // VietQR compact2 tạo ảnh QR gọn, tương thích tốt hơn với Telegram sendPhoto.
  const qr = 'https://img.vietqr.io/image/MB-0947980353-compact2.png?amount=' +
    encodeURIComponent(order.amount) + '&addInfo=' + encodeURIComponent(order.orderCode) +
    '&accountName=' + encodeURIComponent(BANK.owner);
  const caption = [
    '💳 HYGANGZ · THANH TOÁN ĐƠN HÀNG', '',
    '📦 Gói: ' + order.planName,
    '💰 Số tiền: ' + money(order.amount),
    '🏦 MB Bank · ' + BANK.account,
    '👤 Người nhận: ' + BANK.owner,
    '📝 Nội dung CK: ' + order.orderCode, '',
    '📲 CÁCH THANH TOÁN',
    '1. Mở ứng dụng ngân hàng và quét mã QR trong ảnh.',
    '2. Kiểm tra đúng người nhận, số tiền và nội dung chuyển khoản.',
    '3. Xác nhận chuyển khoản trong ứng dụng ngân hàng.',
    '4. Quay lại đây và nhấn “TÔI ĐÃ CHUYỂN KHOẢN”.', '',
    '⏳ QR/đơn hàng chỉ có hiệu lực trong 5 PHÚT.',
    '🔒 KEY chỉ được cấp sau khi Admin xác nhận tiền thực nhận.',
    '⚠️ Không chuyển khoản nếu thông tin trên ứng dụng ngân hàng không khớp.'
  ].join(String.fromCharCode(10));
  const replyMarkup = { inline_keyboard: [
    [{ text: '✅ TÔI ĐÃ CHUYỂN KHOẢN', callback_data: 'shop:paid:' + order.id }],
    [{ text: '❌ HỦY ĐƠN · TẠO ĐƠN MỚI', callback_data: 'shop:cancel:' + order.id }],
    [{ text: '🌐 Mở website HYGANGZ', url: 'https://hygangz-tool-render-ux5o.onrender.com' }]
  ] };
  // First let Telegram fetch the VietQR image URL directly.
  try {
    const direct = await telegram('sendPhoto', {
      chat_id: chatId,
      photo: qr,
      caption,
      reply_markup: replyMarkup
    });
    return direct;
  } catch (directError) {
    console.warn('[telegram] direct VietQR send failed; trying image upload:', directError.message);
  }
  // Fallback: download the QR image and upload its bytes to Telegram.
  try {
    const imageResponse = await fetch(qr);
    if (!imageResponse.ok) throw new Error('VietQR HTTP ' + imageResponse.status);
    const contentType = imageResponse.headers.get('content-type') || '';
    if (!contentType.startsWith('image/')) throw new Error('VietQR did not return an image.');
    const imageBytes = await imageResponse.arrayBuffer();
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('photo', new Blob([imageBytes], { type: contentType }), 'hygangz-payment-qr.png');
    form.append('caption', caption);
    form.append('reply_markup', JSON.stringify(replyMarkup));
    const response = await fetch(API + '/sendPhoto', { method: 'POST', body: form });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.description || 'Telegram photo upload failed.');
    return data.result;
  } catch (error) {
    console.warn('[telegram] QR image unavailable:', error.message);
    // Never send a broken VietQR URL as a clickable Markdown link.
    return telegram('sendMessage', {
      chat_id: chatId,
      text: caption + String.fromCharCode(10,10) + '⚠️ Hiện chưa thể tải ảnh QR. Vui lòng thử tạo lại đơn hoặc liên hệ Admin @HYGANGZ10012010.',
      reply_markup: replyMarkup,
      disable_web_page_preview: true
    });
  }
}
async function explainReviewConflict(query, orderRef, orderId) {
  const latest = (await orderRef.get()).val() || {};
  console.warn('[telegram] review conflict state:', JSON.stringify({ orderId, status: latest.status || null, reviewSource: latest.reviewSource || null, approvalStartedAt: latest.approvalStartedAt || null, approvalRecoveredAt: latest.approvalRecoveredAt || null }));
  let message = 'Không thể duyệt vì trạng thái đơn vừa thay đổi.';
  let suffix = '';
  if (latest.status === 'approved') {
    message = 'Đơn này đã được Admin duyệt trên website hoặc Telegram.';
    suffix = '\n\n✅ TRẠNG THÁI: ĐÃ DUYỆT';
    if (latest.issuedKeyCode) suffix += '\n🔑 KEY: ' + latest.issuedKeyCode;
  } else if (latest.status === 'cancelled') {
    message = 'Đơn này đã bị hủy trên website hoặc Telegram.';
    suffix = '\n\n❌ TRẠNG THÁI: ĐÃ HỦY';
  } else if (latest.status === 'processing_approved') {
    message = 'Đơn đang được xử lý duyệt ở một nơi khác. Vui lòng chờ, không bấm duyệt lại.';
    suffix = '\n\n⏳ TRẠNG THÁI: ĐANG XỬ LÝ DUYỆT';
  } else if (latest.status === 'pending') {
    message = 'Đơn chưa được khách xác nhận đã chuyển khoản. Hãy kiểm tra lại trạng thái thanh toán.';
    suffix = '\n\n🕒 TRẠNG THÁI: CHỜ THANH TOÁN';
  } else if (latest.status === 'expired') {
    message = 'Đơn đã hết hạn thanh toán.';
    suffix = '\n\n⌛ TRẠNG THÁI: HẾT HẠN';
  }
  await answerCallback(query.id, message);
  try {
    await updateTelegramMessage(query, orderMessage({ ...latest, id: orderId }) + suffix, latest.status === 'transfer_reported');
  } catch (error) {
    console.warn('[telegram] could not refresh reviewed order message:', error.message);
  }
}

async function reviewOrder(query, action, orderId) {
  const database = db();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(orderId)) { await answerCallback(query.id, 'Mã đơn không hợp lệ.'); return; }
  const orderRef = database.ref('orders/' + orderId);
  const snap = await orderRef.get();
  if (!snap.exists()) { await answerCallback(query.id, 'Không tìm thấy đơn hàng.'); return; }
  let order = snap.val() || {};
  console.info('[telegram] review order read:', JSON.stringify({ orderId, action, status: order.status || null, reviewSource: order.reviewSource || null, approvalStartedAt: order.approvalStartedAt || null }));
  const now = Date.now();

  // Recover approval claims abandoned by a crashed bot process.
  if (order.status === 'processing_approved') {
    const startedAt = Number(order.approvalStartedAt || order.updatedAt || 0);
    if (order.reviewSource === 'telegram' && (!startedAt || now - startedAt >= 120000)) {
      const recovery = await orderRef.transaction(current => {
        if (!current || current.status !== 'processing_approved') return;
        const currentStartedAt = Number(current.approvalStartedAt || current.updatedAt || 0);
        if (currentStartedAt && now - currentStartedAt < 120000) return;
        return { ...current, status: 'transfer_reported', approvalRecoveredAt: now,
          approvalRecoveryReason: 'stale_telegram_claim' };
      }, undefined, false);
      order = recovery.committed ? (recovery.snapshot.val() || order) : ((await orderRef.get()).val() || order);
    }
  }

  if (order.status !== 'transfer_reported') {
    const state = order.status === 'approved' ? 'Đơn này đã được duyệt.' :
      order.status === 'cancelled' ? 'Đơn này đã bị hủy.' :
      order.status === 'processing_approved' ? 'Đơn vẫn đang được xử lý. Hãy đợi thêm rồi thử lại.' :
      'Trạng thái hiện tại của đơn: ' + String(order.status || 'không xác định') + '. Không thể duyệt ở trạng thái này.';
    await answerCallback(query.id, state);
    if (order.status === 'approved' || order.status === 'cancelled') {
      await updateTelegramMessage(query, orderMessage({ ...order, id: orderId }) +
        (order.status === 'approved' ? '\n\n✅ TRẠNG THÁI: ĐÃ DUYỆT KEY' : '\n\n❌ TRẠNG THÁI: ĐÃ HỦY ĐƠN'));
    }
    return;
  }
  if (action === 'reject') {
    const result = await orderRef.transaction(current => {
      if (!current || current.status !== 'transfer_reported') return;
      return { ...current, status: 'cancelled', reviewedAt: now, reviewedBy: ADMIN_TELEGRAM_ID, reviewSource: 'telegram' };
    }, undefined, false);
    if (!result.committed) { await explainReviewConflict(query, orderRef, orderId); return; }
    await database.ref('activityLogs').push({
      type: 'order_cancelled', orderId, orderCode: order.orderCode || '', uid: order.uid,
      actorUid: ADMIN_UID, actorName: 'HYGANGZ', reviewSource: 'telegram', createdAt: now
    });
    await answerCallback(query.id, 'Đã hủy đơn hàng.');
    await updateTelegramMessage(query, orderMessage({ ...order, id: orderId }) + '\n\n❌ TRẠNG THÁI: ĐÃ HỦY ĐƠN');
    if (order.telegramChatId) {
      try { await telegram('sendMessage', { chat_id: order.telegramChatId, text: '❌ Đơn ' + order.orderCode + ' đã bị Admin từ chối/hủy. Nếu cần hỗ trợ, vui lòng liên hệ @HYGANGZ10012010.' }); } catch (e) { console.warn('[telegram] customer rejection notice failed:', e.message); }
    }
    return;
  }
  // Firebase Admin may invoke a transaction callback once with null before
  // the server value has been hydrated. Use the just-read order as the
  // provisional base; if the server has changed, RTDB's hash check retries
  // the callback with the actual current value before committing.
  const claim = await orderRef.transaction(current => {
    const latest = current || order;
    console.info('[telegram] approve transaction callback:', JSON.stringify({
      orderId, hasCurrent: !!current, usedReadFallback: !current,
      status: latest && latest.status || null
    }));
    if (!latest || latest.status !== 'transfer_reported') return;
    return {
      ...latest, status: 'processing_approved', approvalStartedAt: now,
      reviewedBy: ADMIN_TELEGRAM_ID, reviewSource: 'telegram'
    };
  }, undefined, false);
  const claimedOrder = claim.snapshot && claim.snapshot.val();
  console.info('[telegram] approve claim result:', JSON.stringify({
    orderId, committed: claim.committed, snapshotStatus: claimedOrder && claimedOrder.status || null
  }));
  if (!claim.committed) { await explainReviewConflict(query, orderRef, orderId); return; }
  try {
    const approvedOrder = claimedOrder || order;
    const uid = String(approvedOrder.uid || '');
    const days = Number(approvedOrder.days);
    if (!Number.isInteger(days) || days < 1 || days > 3650) throw new Error('Thời hạn gói KEY không hợp lệ.');
    if (uid) {
      const target = await admin.auth(firebaseApp()).getUser(uid);
      if (target.disabled) throw new Error('Tài khoản khách đang bị khóa.');
      const licenseRef = database.ref('licenses/' + uid);
      const existing = (await licenseRef.get()).val() || {};
      const baseTime = existing.status === 'active' && Number(existing.expiresAt) > now ? Number(existing.expiresAt) : now;
      const license = {
        uid, username: String(approvedOrder.username || target.displayName || (target.email || '').split('@')[0] || 'Khách hàng').slice(0, 64),
        keyCode: 'ORDER-' + String(approvedOrder.orderCode || orderId),
        planName: String(approvedOrder.planName || ('KEY ' + days + ' NGÀY')),
        activatedAt: existing.status === 'active' && Number(existing.expiresAt) > now ? Number(existing.activatedAt) || now : now,
        expiresAt: baseTime + days * 86400000, status: 'active', source: 'purchase', orderId, grantedBy: ADMIN_UID
      };
      await licenseRef.set(license);
      await orderRef.update({ status: 'approved', reviewedAt: Date.now(), reviewedBy: ADMIN_TELEGRAM_ID,
        reviewSource: 'telegram', activatedAt: license.activatedAt, licenseExpiresAt: license.expiresAt });
      await answerCallback(query.id, 'Đã duyệt đơn và kích hoạt KEY cho tài khoản cũ.');
      await updateTelegramMessage(query, orderMessage({ ...approvedOrder, id: orderId }) + '\n\n✅ ĐÃ DUYỆT ĐƠN CŨ · KEY ĐÃ CẤP CHO TÀI KHOẢN.');
      await notifyGroupPurchase({ ...approvedOrder, username: license.username, planName: license.planName });
    } else {
      const key = await createOrderKey(approvedOrder, orderId);
      await orderRef.update({ status: 'approved', issuedKeyCode: key.code, reviewedAt: Date.now(),
        reviewedBy: ADMIN_TELEGRAM_ID, reviewSource: 'telegram', keyIssuedAt: Date.now() });
      await answerCallback(query.id, 'Đã duyệt và tạo KEY. Bot đang gửi KEY cho khách.');
      await updateTelegramMessage(query, orderMessage({ ...approvedOrder, id: orderId }) + '\n\n✅ ĐÃ DUYỆT THANH TOÁN\n🔑 KEY ĐÃ TẠO: ' + key.code);
      await notifyCustomerKey(approvedOrder, key);
      await notifyGroupPurchase({ ...approvedOrder, username: approvedOrder.username, planName: approvedOrder.planName });
    }
    await database.ref('activityLogs').push({
      type: 'order_approved', orderId, orderCode: approvedOrder.orderCode || '', uid,
      username: approvedOrder.username || 'Khách Telegram', keyCode: approvedOrder.issuedKeyCode || '',
      actorUid: ADMIN_UID, actorName: 'HYGANGZ', reviewSource: 'telegram', createdAt: Date.now()
    });
  } catch (error) {
    await orderRef.update({ status: 'transfer_reported', approvalError: String(error.message || error).slice(0, 300) });
    await answerCallback(query.id, 'Chưa duyệt được: ' + String(error.message || error).slice(0, 150));
    console.error('[telegram] approve order failed:', error);
  }
}

async function handleShopCallback(query) {
  const userId = String(query.from && query.from.id || '');
  const chatId = query.message && query.message.chat && String(query.message.chat.id);
  if (!chatId || query.message.chat.type !== 'private') {
    await answerCallback(query.id, 'Vui lòng mở bot trong tin nhắn riêng để mua KEY.');
    return;
  }
  const data = String(query.data || '');
  if (data === 'shop:trial') {
    if (userId !== ADMIN_TELEGRAM_ID) { await answerCallback(query.id, 'Tính năng dùng thử chỉ dành riêng cho Admin.'); return; }
    await saveSession(userId, { stage: 'trial_email', chatId });
    await answerCallback(query.id, 'Đã chọn dùng thử miễn phí');
    await telegram('sendMessage', { chat_id: chatId, text: '🎁 DÙNG THỬ HYGANGZ\n\nVui lòng gửi email đã đăng ký trên website HYGANGZ.\nMỗi tài khoản chỉ được dùng thử một lần trong ' + TRIAL_HOURS + ' giờ.' });
    return;
  }
  if (data === 'source:menu') {
    await answerCallback(query.id, 'Đang mở danh sách source...');
    const prices = await getSourcePrices();
    const sourcePromo=await activePromo('source');
    await telegram('sendMessage', {
      chat_id: chatId,
      text: '🛒 HYGANGZ · MUA SOURCE TOOL\n\nChọn source muốn mua. Giá hiển thị là giá hiện tại do Admin thiết lập.\n\n🎁 Combo gồm toàn bộ 6 source với mức giá ưu đãi.',
      reply_markup: { inline_keyboard: [
        [{ text: '☀️ SUNWIN · ' + money(prices.sunwin), callback_data: 'source:select:sunwin' }, { text: '🎮 GO88 · ' + money(prices.go88), callback_data: 'source:select:go88' }],
        [{ text: '🔥 HITCLUB · ' + money(prices.hitclub), callback_data: 'source:select:hitclub' }, { text: '💎 B52 · ' + money(prices.b52), callback_data: 'source:select:b52' }],
        [{ text: '🎯 RIKVIP · ' + money(prices.rikvip), callback_data: 'source:select:rikvip' }, { text: '🌀 LC79 · ' + money(prices.lc79), callback_data: 'source:select:lc79' }],
        [{ text: '🎁 COMBO 6 SOURCE · ' + money(prices.combo), callback_data: 'source:select:combo' }]
      ] }
    });
    return;
  }
  const sourceMatch = /^source:select:(sunwin|go88|hitclub|b52|rikvip|lc79|combo)$/.exec(data);
  if (sourceMatch) {
    const selected = sourceMatch[1] === 'combo'
      ? 'COMBO TOÀN BỘ 6 SOURCE (Sunwin, Go88, Hitclub, B52, Rikvip, LC79)'
      : SOURCE_NAMES[sourceMatch[1]];
    const prices = await getSourcePrices();
    const originalSelectedPrice=Number(prices[sourceMatch[1]]||0);
    const sourcePromo=await activePromo('source');
    const selectedPrice=promoAmount(originalSelectedPrice,sourcePromo);
    const requestRef = db().ref('sourceOrders').push();
    const request = {
      id: requestRef.key, telegramUserId: userId, telegramChatId: chatId,
      telegramUsername: String(query.from.username || ''),
      customerName: String(query.from.first_name || query.from.username || 'Khách Telegram'),
      sourceId: sourceMatch[1], sourceName: selected, quotedPrice: selectedPrice, originalQuotedPrice: originalSelectedPrice, discountAmount: originalSelectedPrice-selectedPrice,
      status: 'waiting_admin_contact', createdAt: Date.now()
    };
    await requestRef.set(request);
    await answerCallback(query.id, 'Đã gửi yêu cầu đến HYGANGZ.');
    await telegram('sendMessage', {
      chat_id: chatId,
      text: '✅ ĐÃ GHI NHẬN YÊU CẦU MUA SOURCE\n\n📦 Lựa chọn: ' + selected +
        '\n' + (selectedPrice<originalSelectedPrice?'🏷️ Giá gốc: '+money(originalSelectedPrice)+'\n🎉 Giá ưu đãi: '+money(selectedPrice):'💰 Giá hiện tại: '+money(selectedPrice)) +
        '\n\n📩 Nhấn nút bên dưới để trao đổi chi tiết và nhận thông tin thanh toán.\n⚠️ Vui lòng chỉ thanh toán sau khi đã xác nhận giá và điều kiện bàn giao với Admin.',
      reply_markup: { inline_keyboard: [
        [{ text: '💬 LIÊN HỆ ADMIN @HYGANGZ10012010', url: 'https://t.me/HYGANGZ10012010' }],
        [{ text: '↩️ QUAY LẠI DANH SÁCH SOURCE', callback_data: 'source:menu' }]
      ] }
    });
    try {
      await telegram('sendMessage', {
        chat_id: ADMIN_TELEGRAM_ID,
        text: '🛒 HYGANGZ · YÊU CẦU MUA SOURCE MỚI\n\n📦 Lựa chọn: ' + selected +
          '\n' + (selectedPrice<originalSelectedPrice?'🏷️ Giá gốc: '+money(originalSelectedPrice)+'\n🎉 Giá ưu đãi: '+money(selectedPrice):'💰 Giá niêm yết: '+money(selectedPrice)) +
          '\n👤 Khách: ' + request.customerName +
          '\n📱 Telegram: ' + (request.telegramUsername ? '@' + request.telegramUsername : 'Không có username') +
          '\n🆔 Telegram ID: ' + userId +
          '\n🕒 Thời gian: ' + new Date(request.createdAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) +
          '\n\n📩 Liên hệ khách để báo giá và chốt đơn.'
      });
    } catch (error) {
      console.warn('[telegram] source inquiry admin notification failed:', error.message);
    }
    return;
  }
  const planMatch = /^shop:plan:(day1|day3|day7|day15|day30|day45|day60)$/.exec(data);
  if (planMatch) {
    const plan = PLANS[planMatch[1]];
    await answerCallback(query.id, 'Đang tạo đơn ' + plan.name + '...');
    try {
      const order = await createTelegramOrder(chatId, query.from || {}, planMatch[1]);
      await saveSession(userId, { stage: 'payment', chatId, orderId: order.id });
      await telegram('sendMessage', {
        chat_id: chatId,
        text: '🛍️ BẠN ĐÃ CHỌN ' + plan.name + ' · ' + money(plan.amount) +
          '\n\n✅ Không cần nhập email hoặc tên tài khoản website.' +
          '\n🔐 Sau khi Admin xác nhận thanh toán, bot sẽ gửi KEY riêng cho bạn.' +
          '\n\n📌 Bạn đăng nhập website và tự kích hoạt KEY bằng tài khoản muốn sử dụng.'
      });
      await showPayment(chatId, order);
    } catch (error) {
      await telegram('sendMessage', { chat_id: chatId, text: '⚠️ Không tạo được đơn hàng: ' + String(error.message || error) });
    }
    return;
  }
  const cancelMatch = /^shop:cancel:([A-Za-z0-9_-]{8,128})$/.exec(data);
  if (cancelMatch) {
    const orderId = cancelMatch[1];
    const orderRef = db().ref('orders/' + orderId);
    const snap = await orderRef.get();
    if (!snap.exists()) { await answerCallback(query.id, 'Không tìm thấy đơn hàng.'); return; }
    const order = snap.val() || {};
    if (String(order.telegramUserId || '') !== userId || String(order.telegramChatId || '') !== chatId) {
      await answerCallback(query.id, 'Bạn không có quyền thao tác đơn hàng này.');
      return;
    }
    const now = Date.now();
    const result = await orderRef.transaction(current => {
      if (!current || !['pending', 'transfer_reported'].includes(current.status)) return;
      return { ...current, status: 'cancelled', cancelledAt: now, cancelledBy: 'customer' };
    }, undefined, false);
    if (!result.committed) {
      await answerCallback(query.id, 'Đơn đã được xử lý hoặc không thể hủy. Hãy tải lại menu để kiểm tra.');
      return;
    }
    await answerCallback(query.id, 'Đã hủy đơn. Bạn có thể tạo đơn mới.');
    await telegram('sendMessage', {
      chat_id: chatId,
      text: '❌ ĐÃ HỦY ĐƠN HÀNG\n\nMã đơn: ' + String(order.orderCode || orderId) +
        '\nTrạng thái: Đã hủy theo yêu cầu của bạn.' +
        '\n\n🛒 Bạn có thể chọn gói và tạo đơn hàng mới ngay bây giờ.'
    });
    if (order.status === 'transfer_reported') {
      try {
        await telegram('sendMessage', { chat_id: ADMIN_TELEGRAM_ID,
          text: '⚠️ Khách đã tự hủy đơn sau khi báo chuyển khoản. Vui lòng không duyệt đơn này.\nMã đơn: ' + String(order.orderCode || orderId) });
      } catch (error) { console.warn('[telegram] admin cancellation notice failed:', error.message); }
    }
    return;
  }
  const paidMatch = /^shop:paid:([A-Za-z0-9_-]{8,128})$/.exec(data);
  if (paidMatch) {
    const orderRef = db().ref('orders/' + paidMatch[1]);
    const snap = await orderRef.get();
    if (!snap.exists()) { await answerCallback(query.id, 'Không tìm thấy đơn hàng.'); return; }
    const order = snap.val() || {};
    if (String(order.telegramUserId || '') !== userId || String(order.telegramChatId || '') !== chatId) {
      await answerCallback(query.id, 'Bạn không có quyền thao tác đơn hàng này.');
      return;
    }
    if (Date.now() >= Number(order.expiresAt || 0)) {
      await orderRef.transaction(current => current && current.status === 'pending'
        ? { ...current, status: 'expired', expiredAt: Date.now() } : undefined, undefined, false);
      await answerCallback(query.id, 'Đơn đã hết hạn sau 5 phút. Bạn có thể tạo đơn mới.');
      await telegram('sendMessage', { chat_id: chatId, text: '⌛ Đơn ' + order.orderCode + ' đã hết hạn thanh toán sau 5 phút. Bạn có thể quay lại menu để tạo đơn mới.' });
      return;
    }
    if (order.status === 'transfer_reported') { await answerCallback(query.id, 'Đơn đã được gửi Admin kiểm tra.'); return; }
    if (order.status !== 'pending') { await answerCallback(query.id, 'Đơn không còn ở trạng thái chờ thanh toán.'); return; }
    await orderRef.update({ status: 'transfer_reported', updatedAt: Date.now() });
    const updated = { id: paidMatch[1], ...order, status: 'transfer_reported', updatedAt: Date.now() };
    try { await notifyOrder(updated); }
    catch (error) { console.error('[telegram] Could not notify Admin:', error.message); }
    await answerCallback(query.id, 'Đã gửi Admin kiểm tra thanh toán.');
    await telegram('sendMessage', {
      chat_id: chatId,
      text: '✅ Đã ghi nhận thông báo chuyển khoản cho đơn ' + order.orderCode +
        '. Admin sẽ kiểm tra tiền thực nhận trước khi kích hoạt KEY.\n\nBạn sẽ nhận được tin nhắn riêng khi đơn được xử lý.'
    });
  }
}


const REFERRAL_DEFAULTS = { requiredInvites: 5, rewardDays: 1 };
function referralStatus(status) {
  return ['member', 'administrator', 'creator'].includes(String(status || '').toLowerCase());
}
async function referralConfig() {
  const value = (await db().ref('telegramReferrals/config').get()).val() || {};
  return {
    requiredInvites: Math.max(1, Math.min(1000, Number(value.requiredInvites) || REFERRAL_DEFAULTS.requiredInvites)),
    rewardDays: Math.max(1, Math.min(3650, Number(value.rewardDays) || REFERRAL_DEFAULTS.rewardDays))
  };
}
async function showReferralInfo(chatId, user) {
  const database = db();
  const groupId = (await database.ref('telegramConfig/groupChatId').get()).val();
  if (!groupId) {
    await telegram('sendMessage', { chat_id: chatId, text: '⚠️ Nhóm Telegram chưa được cấu hình. Admin hãy dùng /postmenu trong nhóm trước nhé.' });
    return;
  }
  const userId = String(user.id);
  const config = await referralConfig();
  const linkResult = await telegram('createChatInviteLink', {
    chat_id: groupId,
    name: ('HYGANGZ ref ' + userId).slice(0, 32),
    member_limit: 1
  });
  const inviteLink = linkResult.invite_link;
  const hash = crypto.createHash('sha256').update(inviteLink).digest('hex');
  await database.ref('telegramReferrals/inviteLinks/' + hash).set({
    inviterId: userId, groupChatId: String(groupId), inviteLink, createdAt: Date.now()
  });
  const stats = (await database.ref('telegramReferrals/stats/' + userId).get()).val() || {};
  const count = Number(stats.successfulCount || 0);
  const remainder = count % config.requiredInvites;
  const progress = remainder === 0 ? 0 : remainder;
  await telegram('sendMessage', {
    chat_id: chatId,
    text: [
      '🎁 HYGANGZ · MỜI BẠN NHẬN KEY',
      '',
      '🔗 Link mời riêng của bạn:',
      inviteLink,
      '',
      '👥 Mời thành công: ' + count + ' người',
      '🎯 Mốc nhận thưởng: ' + config.requiredInvites + ' người mới',
      '📈 Tiến độ mốc tiếp theo: ' + progress + '/' + config.requiredInvites,
      '🔑 Phần thưởng: KEY ' + config.rewardDays + ' ngày',
      '',
      'ℹ️ Chỉ tính người mới tham gia nhóm bằng link riêng này. Mỗi tài khoản Telegram chỉ được tính một lần; bot và lượt tham gia lại không được tính.',
      '📌 Dùng /moi để xem tiến độ và tạo link mời mới.'
    ].join('\n'),
    disable_web_page_preview: true
  });
}
async function issueReferralRewards(inviterId) {
  const database = db();
  const config = await referralConfig();
  const statsRef = database.ref('telegramReferrals/stats/' + inviterId);
  const stats = (await statsRef.get()).val() || {};
  const count = Number(stats.successfulCount || 0);
  const milestones = Math.floor(count / config.requiredInvites);
  for (let milestone = 1; milestone <= milestones; milestone++) {
    const rewardRef = database.ref('telegramReferrals/rewards/' + inviterId + '/' + milestone);
    let reward = (await rewardRef.get()).val();
    if (reward && reward.status === 'issued') continue;
    if (!reward) {
      const claim = await rewardRef.transaction(current => current || {
        status: 'pending', milestone, inviterId: String(inviterId),
        rewardDays: config.rewardDays, claimedAt: Date.now()
      }, undefined, false);
      reward = claim.snapshot.val();
    }
    if (reward.status === 'issued') continue;
    let code = reward.keyCode;
    if (!code) {
      for (let attempt = 0; attempt < 5 && !code; attempt++) {
        const candidate = 'HYGANGZ-' + crypto.randomBytes(5).toString('hex').toUpperCase();
        const keyRef = database.ref('keys/' + candidate);
        const keyResult = await keyRef.transaction(current => current === null ? {
          durationMs: Number(reward.rewardDays || config.rewardDays) * 86400000,
          durationLabel: 'KEY THƯỞNG MỜI BẠN ' + Number(reward.rewardDays || config.rewardDays) + ' NGÀY',
          maxUsers: 1, usedCount: 0, users: {}, used: false, createdAt: Date.now(),
          createdBy: ADMIN_UID, createdByName: 'HYGANGZ', source: 'telegram_referral',
          inviterTelegramId: String(inviterId), referralMilestone: milestone
        } : undefined, undefined, false);
        if (keyResult.committed) code = candidate;
      }
      if (!code) throw new Error('Không tạo được KEY thưởng mời bạn.');
      await rewardRef.update({ keyCode: code });
    }
    await rewardRef.update({ status: 'issued', keyCode: code, issuedAt: Date.now() });
    const user = (await database.ref('telegramReferrals/users/' + inviterId).get()).val() || {};
    const chatId = user.chatId || inviterId;
    await telegram('sendMessage', {
      chat_id: chatId,
      text: '🎉 CHÚC MỪNG! BẠN ĐÃ ĐẠT MỐC MỜI BẠN HYGANGZ\n\n👥 Mốc: ' + (milestone * config.requiredInvites) + ' người tham gia thành công\n🔑 KEY THƯỞNG: ' + code + '\n⏳ Thời hạn: ' + Number(reward.rewardDays || config.rewardDays) + ' ngày\n\nVào website HYGANGZ và nhập KEY để kích hoạt nhé.'
    });
  }
}
async function handleReferralJoin(update) {
  const event = update.chat_member;
  if (!event || !event.new_chat_member || !event.new_chat_member.user) return;
  const member = event.new_chat_member.user;
  if (member.is_bot || !referralStatus(event.new_chat_member.status) || referralStatus(event.old_chat_member && event.old_chat_member.status)) return;
  const groupId = String(event.chat && event.chat.id || '');
  const configuredGroup = String((await db().ref('telegramConfig/groupChatId').get()).val() || '');
  if (!configuredGroup || groupId !== configuredGroup) return;

  // Notify the admin for every genuine new member, not only referral-link joins.
  // Telegram may also emit a service message for the same join, but this handler
  // consumes chat_member updates only; the timestamp guard protects retries.
  const joinedAt = Number(event.date || 0) * 1000 || Date.now();
  const joinEventRef = db().ref('telegramGroupJoins/' + groupId + '/' + String(member.id));
  const joinClaim = await joinEventRef.transaction(current => {
    if (current && Number(current.joinedAt || 0) === joinedAt) return;
    return { joinedAt, userId: String(member.id), username: String(member.username || ''), firstName: String(member.first_name || '') };
  }, undefined, false);
  if (joinClaim.committed) {
    const displayName = [member.first_name, member.last_name].filter(Boolean).join(' ') || 'Thành viên mới';
    const username = member.username ? '\n🔗 Username: @' + String(member.username) : '';
    const groupName = String(event.chat && event.chat.title || 'Nhóm HYGANGZ');
    try {
      await telegram('sendMessage', {
        chat_id: ADMIN_TELEGRAM_ID,
        text: '🆕 HYGANGZ · THÀNH VIÊN MỚI THAM GIA NHÓM\n\n' +
          '👤 Tên: ' + displayName + username + '\n🆔 Telegram ID: ' + String(member.id) +
          '\n👥 Nhóm: ' + groupName + '\n🕒 Thời gian: ' +
          new Date(joinedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
      });
    } catch (error) {
      console.warn('[telegram] admin new-member notification failed:', error.message);
    }
  }

  // Referral rewards are counted only when the member used a tracked personal invite link.
  if (!event.invite_link || !event.invite_link.invite_link) return;
  const hash = crypto.createHash('sha256').update(String(event.invite_link.invite_link)).digest('hex');
  const link = (await db().ref('telegramReferrals/inviteLinks/' + hash).get()).val();
  if (!link || String(link.groupChatId) !== groupId) return;
  const inviterId = String(link.inviterId || '');
  const inviteeId = String(member.id);
  if (!inviterId || inviterId === inviteeId) return;
  const invitedRef = db().ref('telegramReferrals/invited/' + inviteeId);
  const claim = await invitedRef.transaction(current => current || {
    inviterId, groupChatId: groupId, inviteLinkHash: hash, joinedAt: Date.now()
  }, undefined, false);
  if (!claim.committed) return;
  const statsRef = db().ref('telegramReferrals/stats/' + inviterId);
  await statsRef.transaction(current => ({
    ...(current || {}),
    successfulCount: Number(current && current.successfulCount || 0) + 1,
    updatedAt: Date.now()
  }), undefined, false);
  await issueReferralRewards(inviterId);
  const inviter = (await db().ref('telegramReferrals/users/' + inviterId).get()).val() || {};
  if (inviter.chatId) {
    const config = await referralConfig();
    const stats = (await statsRef.get()).val() || {};
    await telegram('sendMessage', {
      chat_id: inviter.chatId,
      text: '✅ Có người mới tham gia nhóm bằng link mời của bạn!\n👥 Thành công: ' + Number(stats.successfulCount || 0) + ' người\n🎯 Mốc nhận KEY: ' + config.requiredInvites + ' người\n🔑 Thưởng: KEY ' + config.rewardDays + ' ngày.'
    });
  }
}

async function broadcastMenuKeyboard() {
  if (!botUsername) { const me = await telegram('getMe', {}); botUsername = me.username || ''; }
  const rows = [];
  if (botUsername) rows.push([{ text: '🛒 MỞ MENU BOT / MUA KEY', url: 'https://t.me/' + botUsername + '?start=buy' }]);
  if (botUsername) rows.push([{ text: '🎁 MỜI BẠN BÈ NHẬN KEY', url: 'https://t.me/' + botUsername + '?start=ref' }]);
  rows.push([{ text: '🌐 WEBSITE HYGANGZ', url: 'https://hygangz-tool-render-ux5o.onrender.com' }]);
  return rows;
}
async function deliverBroadcast(payload, adminChatId) {
  const audience = payload.audience || 'users';
  const markup = payload.includeMenu ? { inline_keyboard: await broadcastMenuKeyboard() } : undefined;
  let sent = 0, failed = 0, skipped = 0;
  const send = async target => {
    try {
      if (payload.photo) await telegram('sendPhoto', { chat_id: target, photo: payload.photo, caption: payload.text || '', ...(markup ? { reply_markup: markup } : {}) });
      else await telegram('sendMessage', { chat_id: target, text: payload.text || ' ', disable_web_page_preview: true, ...(markup ? { reply_markup: markup } : {}) });
      sent++;
    } catch (error) { failed++; console.warn('[telegram] broadcast delivery failed:', target, error.message); }
  };
  if (audience === 'users' || audience === 'both') {
    const snap = await db().ref('telegramReferrals/users').get();
    const targets = new Set();
    snap.forEach(child => {
      const user = child.val() || {}, id = String(user.chatId || '');
      if (id && id !== String(adminChatId) && user.optedIn !== false) targets.add(id); else skipped++;
    });
    for (const target of targets) { await send(target); await new Promise(resolve => setTimeout(resolve, 45)); }
  }
  if (audience === 'group' || audience === 'both') {
    const groupId = String((await db().ref('telegramConfig/groupChatId').get()).val() || '');
    if (groupId) await send(groupId); else skipped++;
  }
  return { sent, failed, skipped };
}

async function runDueBroadcast() {
  const queueRef = db().ref('telegramBroadcast/queue');
  const queueSnap = await queueRef.get();
  const due = [];
  queueSnap.forEach(child => { const job = child.val() || {}; if (job.active && Number(job.sendAt || 0) <= Date.now() && (!job.sendingAt || Date.now()-Number(job.sendingAt) > 600000)) due.push({ id: child.key, ...job }); });
  for (const job of due.slice(0, 5)) {
    const jobRef = queueRef.child(job.id);
    const claim = await jobRef.transaction(current => {
      if (!current || !current.active || Number(current.sendAt || 0) > Date.now() || (current.sendingAt && Date.now()-Number(current.sendingAt) < 600000)) return;
      return { ...current, sendingAt: Date.now() };
    }, undefined, false);
    if (!claim.committed) continue;
    try {
      const result = await deliverBroadcast(claim.snapshot.val().payload || {}, claim.snapshot.val().adminChatId);
      await jobRef.update({ active: false, sentAt: Date.now(), result, sendingAt: null });
      if (job.adminChatId) await telegram('sendMessage', { chat_id: job.adminChatId, text: '✅ Đã gửi thông báo đã lên lịch.\nThành công: ' + result.sent + ' · Thất bại: ' + result.failed });
    } catch (error) { await jobRef.update({ sendingAt: null, lastError: error.message }); }
  }
  const ref = db().ref('telegramBroadcast/active');
  const snapshot = await ref.get();
  const schedule = snapshot.val();
  if (!schedule || !schedule.active || Number(schedule.nextAt || 0) > Date.now()) return;
  const claim = await ref.transaction(current => {
    if (!current || !current.active || Number(current.nextAt || 0) > Date.now() ||
        current.sendingAt && Date.now() - Number(current.sendingAt) < 10 * 60 * 1000) return;
    return { ...current, sendingAt: Date.now() };
  }, undefined, false);
  if (!claim.committed) return;
  const current = claim.snapshot.val();
  try {
    const result = await deliverBroadcast(current.payload || {}, current.adminChatId);
    const nextAt = Date.now() + Number(current.intervalMs || 3600000);
    await ref.transaction(latest => {
      if (!latest || !latest.active || Number(latest.sendingAt || 0) !== Number(current.sendingAt)) return;
      return { ...latest, nextAt, lastSentAt: Date.now(), lastResult: result, sendingAt: null };
    }, undefined, false);
    if (current.adminChatId) {
      await telegram('sendMessage', {
        chat_id: current.adminChatId,
        text: '🔁 ĐÃ GỬI THÔNG BÁO TỰ ĐỘNG\n\n✅ Thành công: ' + result.sent +
          '\n❌ Thất bại: ' + result.failed + '\n⏭️ Bỏ qua: ' + result.skipped +
          '\n🕒 Lần gửi tiếp theo: ' + new Date(nextAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) +
          '\n\nDùng /stopbroadcast để tắt.'
      });
    }
  } catch (error) {
    console.error('[telegram] scheduled broadcast failed:', error.message);
    await ref.update({ sendingAt: null, nextAt: Date.now() + Number(current.intervalMs || 3600000) });
  }
}

async function handleUpdate(update) {
  if (update.chat_member) { await handleReferralJoin(update); return; }
  const message = update.message;
  if (message) {
    const from = message.from || {};
    const fromId = String(from.id || '');
    const chatId = message.chat && message.chat.id;
    const text = String(message.text || '').trim();
    if (Array.isArray(message.new_chat_members) && message.chat.type !== 'private') {
      for (const member of message.new_chat_members) {
        if (member.is_bot) continue;
        await telegram('sendMessage', {
          chat_id: chatId,
          text: '👋 Chào mừng ' + (member.first_name || 'bạn') + ' đến với HYGANGZ!\n\n💎 Tham gia nhóm để cập nhật thông báo, hỗ trợ và ưu đãi KEY.\n🛒 Muốn mua KEY? Nhấn nút bên dưới.',
          reply_markup: { inline_keyboard: [[{ text: '🛒 MUA KEY', url: botUsername ? 'https://t.me/' + botUsername + '?start=buy' : 'https://t.me/' + botUsername }], [{ text: '🌐 WEBSITE HYGANGZ', url: 'https://hygangz-tool-render-ux5o.onrender.com' }]] }
        });
      }
    }
    const command = text.split(/\s+/)[0].split('@')[0].toLowerCase();
    if (command === '/broadcast' && fromId === ADMIN_TELEGRAM_ID && message.chat.type === 'private') {
      await saveSession(fromId, { stage: 'broadcast_message', chatId: String(chatId) });
      await telegram('sendMessage', {
        chat_id: chatId,
        text: '📢 SOẠN THÔNG BÁO HYGANGZ\n\nGửi nội dung dạng chữ hoặc gửi 1 ảnh kèm chú thích (caption). Có thể dùng emoji và xuống dòng.\n\nSau đó chọn gửi một lần hoặc tự động lặp lại theo chu kỳ.\nGửi /cancel để hủy.'
      });
      return;
    }
    if (command === '/stopbroadcast' && fromId === ADMIN_TELEGRAM_ID && message.chat.type === 'private') {
      await db().ref('telegramBroadcast/active').remove();
      await telegram('sendMessage', { chat_id: chatId, text: '🛑 Đã tắt chế độ tự động gửi thông báo.' });
      return;
    }
    if (command === '/cancel' && fromId === ADMIN_TELEGRAM_ID && message.chat.type === 'private') {
      await saveSession(fromId, { stage: 'menu', chatId: String(chatId) });
      await telegram('sendMessage', { chat_id: chatId, text: 'Đã hủy thao tác.' });
      return;
    }
    if (command === '/setref' && fromId === ADMIN_TELEGRAM_ID && message.chat.type === 'private') {
      const parts = text.split(/\s+/);
      const requiredInvites = Number(parts[1]), rewardDays = Number(parts[2]);
      if (!Number.isInteger(requiredInvites) || requiredInvites < 1 || requiredInvites > 1000 ||
          !Number.isInteger(rewardDays) || rewardDays < 1 || rewardDays > 3650) {
        await telegram('sendMessage', { chat_id: chatId, text: 'Cú pháp: /setref <số người mời> <số ngày KEY>\nVí dụ: /setref 5 1' });
      } else {
        await db().ref('telegramReferrals/config').update({ requiredInvites, rewardDays, updatedAt: Date.now(), updatedBy: ADMIN_TELEGRAM_ID });
        await telegram('sendMessage', { chat_id: chatId, text: '✅ Đã cập nhật thưởng mời bạn.\n👥 Mỗi KEY cần: ' + requiredInvites + ' người mới\n🔑 Thời hạn KEY thưởng: ' + rewardDays + ' ngày.' });
      }
      return;
    }
    if ((command === '/moi' || command === '/ref') && message.chat.type === 'private') {
      await db().ref('telegramReferrals/users/' + fromId).update({
        chatId: String(chatId), username: String(from.username || ''), firstName: String(from.first_name || ''), updatedAt: Date.now()
      });
      await showReferralInfo(chatId, from);
      return;
    }
    if (command === '/postmenu' && fromId === ADMIN_TELEGRAM_ID && message.chat.type !== 'private') {
      await db().ref('telegramConfig/groupChatId').set(String(chatId));
      await sendGroupMenu(chatId);
      return;
    }
    if (command === '/donhang' && fromId === ADMIN_TELEGRAM_ID && message.chat.type === 'private') {
      const snapshot = await db().ref('orders').get();
      const pending = [];
      snapshot.forEach(child => {
        const order = child.val() || {};
        if (order.status === 'transfer_reported') pending.push({ id: child.key, ...order });
      });
      if (!pending.length) {
        await telegram('sendMessage', { chat_id: chatId, text: '✅ Hiện không có đơn nào đang chờ Admin xác nhận thanh toán.' });
        return;
      }
      await telegram('sendMessage', { chat_id: chatId, text: '📋 Có ' + pending.length + ' đơn đang chờ xác nhận. Bot gửi lại từng đơn kèm nút DUYỆT / HỦY bên dưới.' });
      for (const order of pending.slice(0, 30)) {
        try { await notifyOrder(order); }
        catch (error) { console.error('[telegram] resend pending order failed:', order.id, error.message); }
      }
      return;
    }
    if (command === '/start' || command === '/menu') {
      if (message.chat.type === 'private') {
        if (fromId === ADMIN_TELEGRAM_ID) await showAdminMenu(chatId);
        await db().ref('telegramReferrals/users/' + fromId).update({
          chatId: String(chatId), username: String(from.username || ''),
          firstName: String(from.first_name || ''), updatedAt: Date.now(),
          optedIn: true
        });
        await showPlans(chatId, fromId === ADMIN_TELEGRAM_ID ? 'Admin' : (from.first_name || 'bạn'), fromId === ADMIN_TELEGRAM_ID);
        if (text.split(/\\s+/)[1] === 'ref') {
          await showReferralInfo(chatId, from);
        }
      } else {
        await telegram('sendMessage', { chat_id: chatId, text: 'Để mua KEY, hãy mở cuộc trò chuyện với bot và nhấn /start.' });
      }
      return;
    }
    if (message.chat.type === 'private' && text && fromId === ADMIN_TELEGRAM_ID) {
      const pending = await getSession(fromId);
      if (pending.stage === 'source_price_edit' && pending.chatId === String(chatId)) {
        const sourceId = String(pending.sourcePriceId || '');
        const normalized = text.replace(/[.,\s₫đ]/gi, '');
        const amount = Number(normalized);
        if (!Object.prototype.hasOwnProperty.call(SOURCE_DEFAULT_PRICES, sourceId) || !/^\d{5,10}$/.test(normalized) || !Number.isSafeInteger(amount) || amount < 100000 || amount > 1000000000) {
          await telegram('sendMessage', { chat_id: chatId, text: '⚠️ Giá không hợp lệ. Nhập số tiền từ 100.000đ đến 1.000.000.000đ, ví dụ: 4500000.' });
          return;
        }
        await db().ref('telegramConfig/sourcePrices/' + sourceId).set(amount);
        await saveSession(fromId, { stage: 'menu', chatId: String(chatId) });
        await telegram('sendMessage', { chat_id: chatId, text: '✅ ĐÃ CẬP NHẬT GIÁ\n\n📦 ' + SOURCE_NAMES[sourceId] + '\n💰 Giá mới: ' + money(amount) + '\n\nGiá mới sẽ được hiển thị ngay cho khách khi mở lại mục MUA SOURCE TOOL.' });
        await sendSourcePriceAdminMenu(chatId);
        return;
      }
      if (pending.stage === 'promo_value' && pending.chatId === String(chatId)) {
        const value=Number(text.replace(/[.,\s₫đ]/gi,''));
        const valid=pending.promoType==='percent'?Number.isInteger(value)&&value>=1&&value<=90:Number.isSafeInteger(value)&&value>=1000&&value<=1000000000;
        if(!valid){await telegram('sendMessage',{chat_id:chatId,text:'Giá trị giảm không hợp lệ. Hãy nhập lại.'});return;}
        await saveSession(fromId,{...pending,stage:'promo_dates',promoValue:value});
        await telegram('sendMessage',{chat_id:chatId,text:'Nhập thời gian theo mẫu:\nDD/MM/YYYY HH:mm | DD/MM/YYYY HH:mm\nVí dụ: 24/12/2026 00:00 | 26/12/2026 23:59 (giờ Việt Nam).'});
        return;
      }
      if (pending.stage === 'promo_dates' && pending.chatId === String(chatId)) {
        const parts=text.split('|').map(x=>x.trim()), startsAt=parsePromoDate(parts[0]), endsAt=parsePromoDate(parts[1]);
        if(parts.length!==2||!Number.isFinite(startsAt)||!Number.isFinite(endsAt)||startsAt<Date.now()-60000||endsAt<=startsAt){
          await telegram('sendMessage',{chat_id:chatId,text:'Thời gian không hợp lệ. Nhập lại đúng mẫu; kết thúc phải sau bắt đầu.'});return;
        }
        const promoDraft={type:pending.promoType,value:pending.promoValue,startsAt,endsAt};
        await saveSession(fromId,{stage:'promo_preview',chatId:String(chatId),promoKind:pending.promoKind,promoDraft});
        const prices=pending.promoKind==='source'?await getSourcePrices():{};
        await telegram('sendMessage',{chat_id:chatId,text:'📝 BẢN NHÁP — CHƯA ÁP DỤNG\n\n'+promoPreviewText(pending.promoKind,promoDraft,prices),reply_markup:{inline_keyboard:[
          [{text:'👁️ XEM TRƯỚC',callback_data:'admin:promo:preview'}],
          [{text:'✅ XÁC NHẬN & BẬT',callback_data:'admin:promo:confirm'}],
          [{text:'✖️ HỦY',callback_data:'admin:promotions'}]
        ]}});
        return;
      }
      if (pending.stage === 'broadcast_schedule_time' && pending.chatId === String(chatId)) {
        const m = /^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})$/.exec(text);
        if (!m) { await telegram('sendMessage', { chat_id: chatId, text: 'Sai định dạng. Nhập DD/MM/YYYY HH:mm.' }); return; }
        const [,d,mo,y,h,mi] = m;
        const when = Date.UTC(+y,+mo-1,+d,+h-7,+mi), dt = new Date(when + 7*3600000);
        if (dt.getUTCFullYear() !== +y || dt.getUTCMonth() !== +mo-1 || dt.getUTCDate() !== +d || dt.getUTCHours() !== +h || dt.getUTCMinutes() !== +mi || when < Date.now()+60000) {
          await telegram('sendMessage', { chat_id: chatId, text: 'Ngày giờ không hợp lệ hoặc phải cách hiện tại ít nhất 1 phút.' }); return;
        }
        const job = db().ref('telegramBroadcast/queue').push();
        await job.set({ active: true, sendAt: when, payload: pending.broadcastPayload, adminChatId: String(chatId), createdAt: Date.now(), createdBy: fromId });
        await saveSession(fromId, { stage: 'menu', chatId: String(chatId) });
        await telegram('sendMessage', { chat_id: chatId, text: '✅ Đã lên lịch gửi lúc ' + dt.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) + '.' });
        return;
      }
    }
    if (message.chat.type === 'private' && (text || (message.photo && message.photo.length)) && fromId === ADMIN_TELEGRAM_ID) {
      const session = await getSession(fromId);
      if (session.stage === 'broadcast_message' && session.chatId === String(chatId)) {
        const photo = message.photo && message.photo.length ? message.photo[message.photo.length - 1].file_id : '';
        const caption = String(message.caption || text || '').trim();
        if (!photo && (!caption || caption.length > 4000)) {
          await telegram('sendMessage', { chat_id: chatId, text: '⚠️ Nội dung phải có chữ và tối đa 4.000 ký tự.' });
          return;
        }
        if (photo && caption.length > 1000) {
          await telegram('sendMessage', { chat_id: chatId, text: '⚠️ Chú thích ảnh tối đa 1.000 ký tự. Hãy gửi lại ảnh với caption ngắn hơn.' });
          return;
        }
        const payload = { text: caption, photo };
        await saveSession(fromId, { stage: 'broadcast_confirm', chatId: String(chatId), broadcastPayload: payload });
        const keyboard = { inline_keyboard: [
          [{ text: '👤 GỬI RIÊNG TỪNG NGƯỜI', callback_data: 'broadcast:audience:users' }],
          [{ text: '📣 GỬI LÊN NHÓM', callback_data: 'broadcast:audience:group' }],
          [{ text: '👥📣 GỬI CẢ NHÓM VÀ RIÊNG', callback_data: 'broadcast:audience:both' }],
          [{ text: '✖️ HỦY', callback_data: 'broadcast:cancel' }]
        ] };
        if (photo) {
          await telegram('sendPhoto', { chat_id: chatId, photo, caption: '👀 XEM TRƯỚC THÔNG BÁO\n\n' + caption, reply_markup: keyboard });
        } else {
          await telegram('sendMessage', { chat_id: chatId, text: '👀 XEM TRƯỚC THÔNG BÁO\n\n' + caption + '\n\nChọn cách gửi:', reply_markup: keyboard });
        }
        return;
      }
    }
    if (message.chat.type === 'private' && text && !text.startsWith('/')) {
      const session = await getSession(fromId);
      if (session.stage === 'trial_email' && session.chatId === String(chatId)) {
        const email = text.toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          await telegram('sendMessage', { chat_id: chatId, text: 'Email chưa đúng định dạng. Vui lòng gửi lại email đã đăng ký trên website.' });
          return;
        }
        try {
          if (session.stage === 'trial_email') {
            const auth = admin.auth(firebaseApp());
            let account;
            try { account = await auth.getUserByEmail(email); }
            catch (error) {
              if (error.code === 'auth/user-not-found') throw new Error('Email này chưa có tài khoản HYGANGZ. Hãy đăng ký trên website trước.');
              throw error;
            }
            if (account.uid !== ADMIN_UID) throw new Error('Chỉ tài khoản HYGANGZ Admin mới được dùng thử.');
            if (account.disabled) throw new Error('Tài khoản HYGANGZ đang bị khóa.');
            const database = db();
            const uid = account.uid;
            const licenseRef = database.ref('licenses/' + uid);
            const currentLicense = (await licenseRef.get()).val() || {};
            if (currentLicense.status === 'active' && Number(currentLicense.expiresAt) > Date.now()) throw new Error('Tài khoản đang có KEY hoạt động nên chưa thể dùng thử.');
            const trialRef = database.ref('telegramTrials/' + uid);
            const now = Date.now();
            const claim = await trialRef.transaction(current => current ? undefined : ({ uid, email: account.email || email, telegramUserId: fromId, usedAt: now, status: 'claimed' }), undefined, false);
            if (!claim.committed) throw new Error('Tài khoản này đã sử dụng lượt dùng thử trước đó.');
            const expiresAt = now + TRIAL_HOURS * 3600000;
            const trialLicense = {
              uid,
              username: String(account.displayName || (account.email || email).split('@')[0] || 'Khách hàng').slice(0, 64),
              keyCode: 'TRIAL-' + crypto.randomBytes(5).toString('hex').toUpperCase(),
              planName: 'DÙNG THỬ ' + TRIAL_HOURS + ' GIỜ',
              activatedAt: now, expiresAt, status: 'active', source: 'telegram_trial',
              grantedBy: ADMIN_UID
            };
            await licenseRef.set(trialLicense);
            await trialRef.update({ status: 'activated', expiresAt, keyCode: trialLicense.keyCode });
            await saveSession(fromId, { stage: 'menu', chatId: String(chatId) });
            await telegram('sendMessage', { chat_id: chatId, text: '🎉 ĐÃ KÍCH HOẠT DÙNG THỬ HYGANGZ!\n\n🔑 KEY: ' + trialLicense.keyCode + '\n⏳ Thời hạn: ' + TRIAL_HOURS + ' giờ\n📧 Tài khoản: ' + (account.email || email) + '\n🕒 Hết hạn: ' + new Date(expiresAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) + '\n\nBạn có thể đăng nhập website HYGANGZ để trải nghiệm.' });
          }
        } catch (error) {
          await telegram('sendMessage', { chat_id: chatId, text: '⚠️ Không xử lý được yêu cầu: ' + String(error.message || error) });
        }
      }
      return;
    }
  }
  const query = update.callback_query;
  if (!query) return;
  const data = String(query.data || '');
  if (data === 'ref:invite') {
    const chatId = query.message && query.message.chat && String(query.message.chat.id);
    if (!chatId || query.message.chat.type !== 'private') {
      await answerCallback(query.id, 'Vui lòng mở menu bot trong tin nhắn riêng.');
      return;
    }
    const from = query.from || {};
    const userId = String(from.id || '');
    await db().ref('telegramReferrals/users/' + userId).update({
      chatId, username: String(from.username || ''), firstName: String(from.first_name || ''), updatedAt: Date.now()
    });
    await answerCallback(query.id, 'Đang tạo link mời riêng cho bạn...');
    await showReferralInfo(chatId, from);
    return;
  }
  if (data.startsWith('shop:') || data.startsWith('source:')) {
    await handleShopCallback(query);
    return;
  }
  if (data.startsWith('admin:')) {
    if (String(query.from && query.from.id || '') !== ADMIN_TELEGRAM_ID ||
        !query.message || query.message.chat.type !== 'private') {
      await answerCallback(query.id, 'Bạn không có quyền thao tác.');
      return;
    }
    const adminChatId = String(query.message.chat.id);
    const action = data.slice('admin:'.length);
    await answerCallback(query.id, 'Đang mở chức năng...');
    if (action === 'menu') {
      await showAdminMenu(adminChatId);
    } else if (action === 'broadcast') {
      await saveSession(ADMIN_TELEGRAM_ID, { stage: 'broadcast_message', chatId: adminChatId });
      await telegram('sendMessage', { chat_id: adminChatId, text: '📢 SOẠN THÔNG BÁO\n\nGửi nội dung chữ hoặc gửi ảnh kèm caption. Sau đó chọn gửi một lần hoặc cài đặt tự động.\nGửi /cancel để hủy.' });
    } else if (action === 'orders') {
      const snapshot = await db().ref('orders').get();
      const pending = [];
      snapshot.forEach(child => {
        const order = child.val() || {};
        if (order.status === 'transfer_reported') pending.push({ id: child.key, ...order });
      });
      if (!pending.length) {
        await telegram('sendMessage', { chat_id: adminChatId, text: '✅ Hiện không có đơn nào đang chờ xác nhận thanh toán.' });
      } else {
        await telegram('sendMessage', { chat_id: adminChatId, text: '📋 Có ' + pending.length + ' đơn đang chờ xác nhận. Bot gửi từng đơn kèm nút DUYỆT / HỦY.' });
        for (const order of pending.slice(0,30)) {
          try { await notifyOrder(order); }
          catch (error) { console.warn('[telegram] admin menu resend order failed:', order.id, error.message); }
        }
      }
    } else if (action === 'referral') {
      await telegram('sendMessage', { chat_id: adminChatId, text: '🎁 CẤU HÌNH MỜI BẠN\n\nDùng lệnh:\n/setref 5 1\n\nVí dụ trên: cần 5 thành viên mới để nhận KEY thưởng 1 ngày. Bạn có thể thay đổi hai con số theo ý muốn.' });
    } else if (action === 'postmenu') {
      const groupId = (await db().ref('telegramConfig/groupChatId').get()).val();
      if (groupId) {
        await sendGroupMenu(String(groupId));
        await telegram('sendMessage', { chat_id: adminChatId, text: '✅ Đã cập nhật menu nhóm; bot sẽ chỉnh sửa bài menu cũ nếu còn tồn tại.' });
      } else await telegram('sendMessage', { chat_id: adminChatId, text: '📌 Thêm bot làm quản trị viên rồi gửi /postmenu trong nhóm một lần để liên kết nhóm.' });
    } else if (action === 'schedules') {
      const snap = await db().ref('telegramBroadcast/queue').get();
      const jobs = [];
      snap.forEach(child => { const job = child.val() || {}; if (job.active) jobs.push({ id: child.key, ...job }); });
      if (!jobs.length) await telegram('sendMessage', { chat_id: adminChatId, text: '📭 Không có lịch thông báo một lần đang chờ.' });
      for (const job of jobs.slice(0, 20)) await telegram('sendMessage', { chat_id: adminChatId, text: '🗓️ ' + new Date(Number(job.sendAt)).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) + '\nĐối tượng: ' + (job.payload && job.payload.audience || 'users'), reply_markup: { inline_keyboard: [[{ text: '🗑️ HỦY LỊCH', callback_data: 'broadcast:delete:' + job.id }]] } });
    } else if (action === 'stopbroadcast') {
      await db().ref('telegramBroadcast/active').remove();
      await telegram('sendMessage', { chat_id: adminChatId, text: '🛑 Đã tắt lịch gửi thông báo tự động.' });
    } else if (action === 'shop') {
      await showPlans(adminChatId, 'Admin', true);
    } else if (action === 'sourceprices') {
      await sendSourcePriceAdminMenu(adminChatId);
    } else if (action === 'promotions') {
      await showPromotions(adminChatId);
    } else if (action.startsWith('promo:')) {
      const p=action.split(':'), cmd=p[1], kind=p[2];
      if(cmd==='new' && ['key','source'].includes(kind)) {
        await telegram('sendMessage',{chat_id:adminChatId,text:'Chọn kiểu giảm giá:',reply_markup:{inline_keyboard:[
          [{text:'Giảm theo phần trăm (%)',callback_data:'admin:promo:type:'+kind+':percent'}],
          [{text:'Giảm số tiền cố định (VNĐ)',callback_data:'admin:promo:type:'+kind+':fixed'}],
          [{text:'Hủy',callback_data:'admin:promotions'}]
        ]}});
      } else if(cmd==='type' && ['key','source'].includes(p[2]) && ['percent','fixed'].includes(p[3])) {
        await saveSession(ADMIN_TELEGRAM_ID,{stage:'promo_value',chatId:adminChatId,promoKind:p[2],promoType:p[3]});
        await telegram('sendMessage',{chat_id:adminChatId,text:p[3]==='percent'?'Nhập % giảm (1–90), ví dụ 20.':'Nhập số tiền giảm bằng VNĐ, ví dụ 50000.'});
      } else if(cmd==='off' && ['key','source'].includes(kind)) {
        await db().ref('telegramConfig/promotions/'+kind).update({enabled:false,disabledAt:Date.now()});
        await telegram('sendMessage',{chat_id:adminChatId,text:'⛔ Đã tắt khuyến mãi. Giá gốc được áp dụng.'});
        await showPromotions(adminChatId);
      } else if(cmd==='preview' || cmd==='confirm') {
        const session=await getSession(ADMIN_TELEGRAM_ID);
        if(session.chatId!==adminChatId || session.stage!=='promo_preview' || !session.promoDraft) {
          await telegram('sendMessage',{chat_id:adminChatId,text:'Phiên khuyến mãi đã hết hạn. Hãy tạo lại.'});
        } else if(cmd==='preview') {
          const prices=session.promoKind==='source'?await getSourcePrices():{};
          await telegram('sendMessage',{chat_id:adminChatId,text:promoPreviewText(session.promoKind,session.promoDraft,prices)});
        } else {
          await db().ref('telegramConfig/promotions/'+session.promoKind).set({...session.promoDraft,enabled:true,updatedAt:Date.now(),updatedBy:ADMIN_TELEGRAM_ID});
          await saveSession(ADMIN_TELEGRAM_ID,{stage:'menu',chatId:adminChatId});
          await telegram('sendMessage',{chat_id:adminChatId,text:'✅ Đã bật khuyến mãi. Bot tự áp dụng đúng thời gian đã cài.'});
          await showPromotions(adminChatId);
        }
      } else await telegram('sendMessage',{chat_id:adminChatId,text:'Thao tác khuyến mãi không hợp lệ.'});

    } else if (action.startsWith('sourceprice:')) {
      const sourceId = action.split(':')[1];
      if (!Object.prototype.hasOwnProperty.call(SOURCE_DEFAULT_PRICES, sourceId)) {
        await telegram('sendMessage', { chat_id: adminChatId, text: 'Gói source không hợp lệ.' });
      } else {
        const prices = await getSourcePrices();
        await saveSession(ADMIN_TELEGRAM_ID, { stage: 'source_price_edit', chatId: adminChatId, sourcePriceId: sourceId });
        await telegram('sendMessage', { chat_id: adminChatId, text: '✏️ ĐỔI GIÁ ' + SOURCE_NAMES[sourceId] + '\n\nGiá hiện tại: ' + money(prices[sourceId]) + '\n\nNhập giá mới bằng VNĐ (chỉ nhập số, ví dụ: 4500000).\nGửi /cancel để hủy.' });
      }
    } else {
      await telegram('sendMessage', { chat_id: adminChatId, text: 'Chức năng không hợp lệ.' });
    }
    return;
  }
  if (data.startsWith('broadcast:')) {
    if (String(query.from && query.from.id || '') !== ADMIN_TELEGRAM_ID ||
        !query.message || query.message.chat.type !== 'private') {
      await answerCallback(query.id, 'Bạn không có quyền thao tác.');
      return;
    }
    const adminId = String(query.from.id);
    const adminChatId = String(query.message.chat.id);
    const session = await getSession(adminId);
    if (data.startsWith('broadcast:audience:')) {
      if (session.chatId !== adminChatId || session.stage !== 'broadcast_confirm' || !session.broadcastPayload) { await answerCallback(query.id, 'Phiên soạn đã hết hạn.'); return; }
      const audience = data.split(':')[2];
      if (!['users','group','both'].includes(audience)) { await answerCallback(query.id, 'Đối tượng không hợp lệ.'); return; }
      await saveSession(adminId, { ...session, stage: 'broadcast_delivery', broadcastPayload: { ...session.broadcastPayload, audience } });
      await answerCallback(query.id, 'Đã chọn đối tượng.');
      await telegram('sendMessage', { chat_id: adminChatId, text: '📌 Có đính kèm menu bot HYGANGZ không?', reply_markup: { inline_keyboard: [
        [{ text: '➕ CÓ, KÈM MENU BOT', callback_data: 'broadcast:menu:on' }],
        [{ text: '➡️ KHÔNG KÈM MENU', callback_data: 'broadcast:menu:off' }]
      ] } });
      return;
    }
    if (data.startsWith('broadcast:menu:')) {
      if (session.chatId !== adminChatId || session.stage !== 'broadcast_delivery' || !session.broadcastPayload) { await answerCallback(query.id, 'Phiên soạn đã hết hạn.'); return; }
      const payload = { ...session.broadcastPayload, includeMenu: data.endsWith(':on') };
      await saveSession(adminId, { ...session, stage: 'broadcast_delivery', broadcastPayload: payload });
      await answerCallback(query.id, 'Đã lưu lựa chọn menu.');
      await telegram('sendMessage', { chat_id: adminChatId, text: '🕒 Chọn thời điểm gửi thông báo:', reply_markup: { inline_keyboard: [
        [{ text: '🚀 GỬI NGAY', callback_data: 'broadcast:sendnow' }],
        [{ text: '🗓️ ĐẶT NGÀY / GIỜ GỬI', callback_data: 'broadcast:schedule' }],
        [{ text: '🔁 GỬI LẶP LẠI', callback_data: 'broadcast:auto' }],
        [{ text: '✖️ HỦY', callback_data: 'broadcast:cancel' }]
      ] } });
      return;
    }
    if (data === 'broadcast:schedule') {
      if (session.chatId !== adminChatId || session.stage !== 'broadcast_delivery' || !session.broadcastPayload) { await answerCallback(query.id, 'Phiên soạn đã hết hạn.'); return; }
      await saveSession(adminId, { ...session, stage: 'broadcast_schedule_time' });
      await answerCallback(query.id, 'Nhập ngày giờ gửi.');
      await telegram('sendMessage', { chat_id: adminChatId, text: 'Nhập ngày giờ theo giờ Việt Nam: DD/MM/YYYY HH:mm\nVí dụ: 25/12/2026 19:30\nGửi /cancel để hủy.' });
      return;
    }
    if (data.startsWith('broadcast:delete:')) {
      const id = data.slice('broadcast:delete:'.length);
      if (!/^[A-Za-z0-9_-]{8,128}$/.test(id)) { await answerCallback(query.id, 'Mã lịch không hợp lệ.'); return; }
      await db().ref('telegramBroadcast/queue/' + id).update({ active: false, cancelledAt: Date.now() });
      await answerCallback(query.id, 'Đã hủy lịch.');
      return;
    }
    if (data === 'broadcast:cancel') {
      await saveSession(adminId, { stage: 'menu', chatId: adminChatId });
      await answerCallback(query.id, 'Đã hủy gửi thông báo.');
      await telegram('sendMessage', { chat_id: adminChatId, text: 'Đã hủy thao tác gửi thông báo.' });
      return;
    }
    const isIntervalChoice = data.startsWith('broadcast:interval:');
    const expectedStage = isIntervalChoice ? 'broadcast_interval' : (['broadcast:auto','broadcast:sendnow'].includes(data) ? 'broadcast_delivery' : 'broadcast_confirm');
    if (session.chatId !== adminChatId || session.stage !== expectedStage || !session.broadcastPayload) {
      await answerCallback(query.id, 'Phiên gửi thông báo không còn hợp lệ. Hãy dùng /broadcast lại.');
      return;
    }
    if (data === 'broadcast:auto') {
      await answerCallback(query.id, 'Chọn chu kỳ tự động gửi.');
      await telegram('sendMessage', {
        chat_id: adminChatId,
        text: '🔁 CHỌN CHU KỲ TỰ ĐỘNG GỬI\n\nBot sẽ gửi lại cùng nội dung và ảnh theo chu kỳ đã chọn. Chỉ có một lịch tự động hoạt động tại một thời điểm. Dùng /stopbroadcast để tắt.',
        reply_markup: { inline_keyboard: [
          [{ text: 'Mỗi 1 giờ', callback_data: 'broadcast:interval:3600000' }, { text: 'Mỗi 3 giờ', callback_data: 'broadcast:interval:10800000' }],
          [{ text: 'Mỗi 6 giờ', callback_data: 'broadcast:interval:21600000' }, { text: 'Mỗi 12 giờ', callback_data: 'broadcast:interval:43200000' }],
          [{ text: 'Mỗi 24 giờ', callback_data: 'broadcast:interval:86400000' }],
          [{ text: '✖️ HỦY', callback_data: 'broadcast:cancel' }]
        ] }
      });
      await saveSession(adminId, { ...session, stage: 'broadcast_interval' });
      return;
    }
    if (data.startsWith('broadcast:interval:')) {
      const intervalMs = Number(data.split(':')[2]);
      const allowed = [3600000,10800000,21600000,43200000,86400000];
      if (session.stage !== 'broadcast_interval' || !allowed.includes(intervalMs)) {
        await answerCallback(query.id, 'Chu kỳ không hợp lệ.');
        return;
      }
      const schedule = {
        payload: session.broadcastPayload, intervalMs, nextAt: Date.now() + intervalMs,
        active: true, createdAt: Date.now(), createdBy: adminId, adminChatId
      };
      await db().ref('telegramBroadcast/active').set(schedule);
      await saveSession(adminId, { stage: 'menu', chatId: adminChatId });
      await answerCallback(query.id, 'Đã bật gửi tự động.');
      await telegram('sendMessage', {
        chat_id: adminChatId,
        text: '✅ ĐÃ BẬT THÔNG BÁO TỰ ĐỘNG\n\n⏱️ Chu kỳ: mỗi ' + (intervalMs / 3600000) + ' giờ\n🕒 Lần gửi tiếp theo: ' + new Date(schedule.nextAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) + '\n\nDùng /stopbroadcast để tắt lịch.'
      });
      return;
    }
    if (data === 'broadcast:once' || data === 'broadcast:sendnow') {
      await answerCallback(query.id, 'Đang gửi thông báo...');
      await saveSession(adminId, { stage: 'broadcast_sending', chatId: adminChatId });
      const result = await deliverBroadcast(session.broadcastPayload, adminChatId);
      await saveSession(adminId, { stage: 'menu', chatId: adminChatId });
      await telegram('sendMessage', {
        chat_id: adminChatId,
        text: '📊 KẾT QUẢ GỬI THÔNG BÁO\n\n✅ Gửi thành công: ' + result.sent +
          '\n❌ Gửi thất bại: ' + result.failed + '\n⏭️ Bỏ qua: ' + result.skipped
      });
      return;
    }
    await answerCallback(query.id, 'Thao tác không hợp lệ.');
    return;
  }
  if (String(query.from && query.from.id || '') !== ADMIN_TELEGRAM_ID) {
    await answerCallback(query.id, 'Bạn không có quyền thao tác.');
    return;
  }
  const match = /^hg:(approve|reject):([A-Za-z0-9_-]{8,128})$/.exec(data);
  if (!match) { await answerCallback(query.id, 'Thao tác không hợp lệ.'); return; }
  await reviewOrder(query, match[1] === 'approve' ? 'approve' : 'reject', match[2]);
}

let pollingStarted = false;
let pollingOwner = '';
let pollingHeartbeat = null;
const POLLING_LOCK_PATH = 'telegramConfig/pollingLock';
const POLLING_LEASE_MS = 30000;
const POLLING_HEARTBEAT_MS = 8000;

async function acquirePollingLease(owner) {
  const ref = db().ref(POLLING_LOCK_PATH);
  const now = Date.now();
  const result = await ref.transaction(current => {
    if (current && current.owner && current.owner !== owner && Number(current.expiresAt || 0) > now) return;
    return { owner, acquiredAt: current && current.owner === owner ? Number(current.acquiredAt) || now : now,
      heartbeatAt: now, expiresAt: now + POLLING_LEASE_MS };
  }, undefined, false);
  return result.committed && result.snapshot.val() && result.snapshot.val().owner === owner;
}

async function renewPollingLease(owner) {
  const ref = db().ref(POLLING_LOCK_PATH);
  const current = (await ref.get()).val() || null;
  if (!current || current.owner !== owner) {
    console.error('[telegram] polling lease owner changed:', JSON.stringify({ expectedOwner: owner, actualOwner: current && current.owner }));
    return false;
  }
  const now = Date.now();
  await ref.update({ heartbeatAt: now, expiresAt: now + POLLING_LEASE_MS });
  const verified = (await ref.get()).val() || null;
  if (!verified || verified.owner !== owner) {
    console.error('[telegram] polling lease verification failed:', JSON.stringify({ expectedOwner: owner, actualOwner: verified && verified.owner }));
    return false;
  }
  return true;
}

async function releasePollingLease(owner) {
  try {
    await db().ref(POLLING_LOCK_PATH).transaction(current => {
      if (!current || current.owner !== owner) return;
      return null;
    }, undefined, false);
  } catch (error) {
    console.warn('[telegram] could not release polling lease:', error.message);
  }
}

async function startTelegramPolling() {
  if (pollingStarted || !API) return;
  pollingStarted = true;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  // Render may briefly run the previous instance during a rolling deploy.
  // Let that process exit before this version starts Telegram getUpdates.
  console.log('[telegram] Waiting 35 seconds for any previous deploy instance to stop.');
  await sleep(35000);
  const owner = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex');
  pollingOwner = owner;
  let offset = 0;
  let ownsLease = false;

  while (!ownsLease) {
    try {
      ownsLease = await acquirePollingLease(owner);
      if (!ownsLease) await sleep(4000);
    } catch (error) {
      console.error('[telegram] polling lease acquire failed:', error.message);
      await sleep(5000);
    }
  }

  pollingHeartbeat = setInterval(async () => {
    try {
      const renewed = await renewPollingLease(owner);
      if (!renewed) {
        console.error('[telegram] polling lease lost; stopping this poller.');
        ownsLease = false;
      }
    } catch (error) {
      console.error('[telegram] polling lease renewal failed:', error.message);
      ownsLease = false;
    }
  }, POLLING_HEARTBEAT_MS);

  try {
    await telegram('deleteWebhook', { drop_pending_updates: false });
    const me = await telegram('getMe', {});
    botUsername = me.username || '';
    console.log('[telegram] Polling lease acquired; started as @' + botUsername);
  } catch (error) {
    console.error('[telegram] Could not prepare polling mode:', error.message);
  }

  try {
    while (ownsLease) {
      try {
        const updates = await telegram('getUpdates', {
          offset, timeout: 20,
          allowed_updates: ['message', 'callback_query', 'chat_member']
        });
        for (const update of updates || []) {
          if (!ownsLease) break;
          offset = Math.max(offset, Number(update.update_id) + 1);
          try { await handleUpdate(update); }
          catch (error) { console.error('[telegram] update handler failed:', error); }
        }
        if (ownsLease) {
          try { await runDueBroadcast(); }
          catch (error) { console.error('[telegram] scheduled broadcast check failed:', error.message); }
        }
      } catch (error) {
        console.error('[telegram] polling error:', error.message);
        if (/Conflict: terminated by other getUpdates request/i.test(error.message)) ownsLease = false;
        else await sleep(3000);
      }
    }
  } finally {
    if (pollingHeartbeat) clearInterval(pollingHeartbeat);
    pollingHeartbeat = null;
    await releasePollingLease(owner);
    pollingStarted = false;
    pollingOwner = '';
    console.warn('[telegram] Polling stopped after lease loss/release; retrying in 5 seconds.');
    setTimeout(() => { startTelegramPolling().catch(error => console.error('[telegram] polling restart failed:', error)); }, 5000);
  }
}
module.exports = { notifyOrder, notifyGroupPurchase, createOrderKey, notifyCustomerKey, startTelegramPolling };
