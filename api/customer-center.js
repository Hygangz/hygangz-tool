const admin = require('firebase-admin');
const crypto = require('crypto');
const { notifyOrder } = require('../lib/telegram');
const ADMIN_UID = 'm6KaCB6Ig6ciaRRKVz1h9WMTPPD3';
const PLANS = {
  day1:{name:'KEY 1 NGÀY',days:1,amount:50000},
  day3:{name:'KEY 3 NGÀY',days:3,amount:100000},
  day7:{name:'KEY 7 NGÀY',days:7,amount:200000},
  day15:{name:'KEY 15 NGÀY',days:15,amount:350000},
  day30:{name:'KEY 30 NGÀY',days:30,amount:500000},
  day45:{name:'KEY 45 NGÀY VIP',days:45,amount:700000},
  day60:{name:'KEY 60 NGÀY',days:60,amount:850000}
};
function app() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Missing Firebase service account.');
  return admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(raw)),
    databaseURL: process.env.FIREBASE_DATABASE_URL || 'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app'
  });
}
function fail(status, message) { const e = new Error(message); e.status = status; throw e; }
async function identity(req) {
  const a = app(), h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token) fail(401, 'Vui lòng đăng nhập.');
  const user = await admin.auth(a).verifyIdToken(token);
  return { a, user, db: admin.database(a) };
}
function orderSafe(id) { return /^[A-Za-z0-9_-]{8,128}$/.test(String(id || '')); }
function getKeyDurationMs(key) {
  const direct = Number(key && (key.durationMs ?? key.durationInMs ?? key.duration));
  if (Number.isSafeInteger(direct) && direct >= 1000 && direct <= 3153600000000) return direct;
  const label = String(key && (key.durationLabel || key.label || key.timeLabel) || '').toLowerCase();
  const re = /(\d+(?:[.,]\d+)?)\s*(ngày|ngay|day|days|giờ|gio|hour|hours|phút|phut|minute|minutes|giây|giay|second|seconds)/g;
  let total = 0, match;
  while ((match = re.exec(label)) !== null) {
    const amount = Number(match[1].replace(',', '.'));
    const unit = match[2];
    const factor = /ngày|ngay|day/.test(unit) ? 86400000 : /giờ|gio|hour/.test(unit) ? 3600000 : /phút|phut|minute/.test(unit) ? 60000 : 1000;
    total += amount * factor;
  }
  return Number.isSafeInteger(total) && total >= 1000 && total <= 3153600000000 ? total : 0;
}
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const { a, user, db } = await identity(req);
    const uid = user.uid;
    if (req.method === 'GET') {
      const action = String((req.query && req.query.action) || 'center');
      if (action === 'orders') {
        const snap = await db.ref('orders').limitToLast(1000).get();
        const orders = [];
        snap.forEach(c => { const order=c.val()||{}; if(order.uid===uid) orders.push({ id:c.key, ...order }); });
        orders.sort((x,y) => Number(y.createdAt||0)-Number(x.createdAt||0));
        return res.status(200).json({ ok:true, orders });
      }
      if (action === 'admin-orders' || action === 'admin-order-history' || action === 'admin-keys') {
        if (uid !== ADMIN_UID) fail(403, 'Chỉ Admin được phép xem dữ liệu này.');
        if (action === 'admin-orders') {
          const snap = await db.ref('orders').limitToLast(300).get();
          const orders = [];
          snap.forEach(c => { const o=c.val()||{}; if(['pending','transfer_reported'].includes(o.status)) orders.push({id:c.key,...o}); });
          orders.sort((x,y)=>Number(y.createdAt||0)-Number(x.createdAt||0));
          return res.status(200).json({ok:true,orders});
        }
        if (action === 'admin-order-history') {
          const snap = await db.ref('orders').limitToLast(1000).get();
          const orders = [];
          snap.forEach(c => orders.push({id:c.key,...(c.val()||{})}));
          orders.sort((x,y)=>Number(y.createdAt||0)-Number(x.createdAt||0));
          return res.status(200).json({ok:true,orders});
        }
        console.info('[admin-keys] Firebase database:', a.options.databaseURL || '(missing databaseURL)', 'keysPath:', db.ref('keys').toString());
        const snap = await db.ref('keys').get(), keys=[];
        snap.forEach(c=>{
          const raw=c.val()||{};
          const rawUsers=raw.users&&typeof raw.users==='object'&&!Array.isArray(raw.users)?raw.users:{};
          // The per-UID users map is the source of truth. Repair a stale/missing
          // denormalized usedCount so the Admin table reflects actual redemptions.
          const actualUsers=Object.fromEntries(Object.entries(rawUsers).map(([usedUid,record])=>{
            const item=record&&typeof record==='object'?record:{};
            return [usedUid,{...item,uid:usedUid,username:String(item.username||item.displayName||usedUid)}];
          }));
          const actualCount=Object.keys(actualUsers).length;
          const storedCount=Number.isSafeInteger(Number(raw.usedCount))?Math.max(0,Number(raw.usedCount)):0;
          const usedCount=Math.max(actualCount,storedCount);
          const maxUsers=Math.max(1,Math.min(1000,Number(raw.maxUsers)||1));
          keys.push({
            code:c.key,
            ...raw,
            users:actualUsers,
            usedCount,
            maxUsers,
            used:usedCount>=maxUsers,
            usedByName:Object.values(actualUsers).map(item=>item.username).join(', ')||raw.usedByName||''
          });
        });
        keys.sort((x,y)=>Number(y.createdAt||0)-Number(x.createdAt||0));
        console.info('[admin-keys] Read keys:', keys.length, keys.slice(0,10).map(k=>k.code+':'+k.usedCount+'/'+k.maxUsers).join(','));
        return res.status(200).json({ok:true,keys});
      }
      if (action !== 'center') fail(400, 'Yêu cầu không hợp lệ.');
      const [ordersSnap, licenseSnap, maintenanceSnap, versionSnap, globalNoticeSnap, notificationClearSnap] = await Promise.all([
        db.ref('orders').limitToLast(1000).get(),
        db.ref('licenses/'+uid).get(),
        db.ref('system/maintenance').get(),
        db.ref('system/version').get(),
        db.ref('system/globalNotice').get(),
        db.ref('notificationClears/'+uid).get()
      ]);
      const notices=[];
      const clearedAt=Number(notificationClearSnap.val()||0);

      ordersSnap.forEach(child=>{
        const o=child.val()||{};
        if(o.uid!==uid) return;
        if(Number(o.reviewedAt||o.createdAt||0)<=clearedAt) return;
        if(o.status==='approved') notices.push({id:'order-'+child.key,type:'success',title:'Đơn hàng đã được duyệt',message:'Đơn '+(o.orderCode||child.key)+' · '+(o.planName||'KEY')+' đã được duyệt và kích hoạt.',createdAt:Number(o.reviewedAt||o.createdAt)||Date.now()});
        else if(o.status==='cancelled') notices.push({id:'order-'+child.key,type:'warning',title:'Đơn hàng đã bị hủy',message:'Đơn '+(o.orderCode||child.key)+' đã bị hủy. Liên hệ Admin nếu cần hỗ trợ.',createdAt:Number(o.reviewedAt||o.createdAt)||Date.now()});
      });
      const globalNotice=globalNoticeSnap.val()||{enabled:false};
      if(globalNotice.enabled===true && String(globalNotice.message||'').trim()){
        notices.push({id:'global-'+(globalNotice.updatedAt||'active'),type:String(globalNotice.type||'info'),title:String(globalNotice.title||'Thông báo từ Admin'),message:String(globalNotice.message),createdAt:Number(globalNotice.updatedAt)||Date.now(),global:true});
      }
      const license=licenseSnap.val()||null, now=Date.now();
      if(license && license.status==='active'){
        const remaining=Number(license.expiresAt)-now;
        if(remaining>0 && remaining<=86400000) notices.push({id:'license-expiry-'+license.expiresAt,type:'warning',title:'KEY sắp hết hạn',message:'KEY '+(license.planName||'của bạn')+' còn '+Math.max(1,Math.ceil(remaining/3600000))+' giờ sử dụng.',createdAt:now});
        if(remaining<=0) notices.push({id:'license-expired-'+license.expiresAt,type:'danger',title:'KEY đã hết hạn',message:'Thời hạn KEY đã kết thúc. Vui lòng liên hệ Admin nếu muốn gia hạn.',createdAt:now});
      }
      const maintenance=maintenanceSnap.val()||{enabled:false,message:''};
      const version=versionSnap.val()||{current:'1.0',message:''};
      if(maintenance.enabled) notices.push({id:'maintenance-'+(maintenance.updatedAt||'active'),type:'warning',title:'Thông báo bảo trì',message:String(maintenance.message||'Hệ thống đang bảo trì.'),createdAt:Number(maintenance.updatedAt)||now});
      if(version.message) notices.push({id:'version-'+(version.updatedAt||version.current),type:'info',title:'Cập nhật phiên bản '+String(version.current||''),message:String(version.message),createdAt:Number(version.updatedAt)||now});
      const visibleNotices=notices.filter(item=>item.global===true || Number(item.createdAt||0)>clearedAt);
      visibleNotices.sort((x,y)=>y.createdAt-x.createdAt);
      return res.status(200).json({ok:true,notices:visibleNotices,license,maintenance,version,globalNotice,serverTime:now});
    }
    if (req.method === 'POST') {
      const body=req.body||{}, action=String(body.action||''), now=Date.now();
      if(action==='clear-notifications'){
        await db.ref('notificationClears/'+uid).set(now);
        return res.status(200).json({ok:true,clearedAt:now});
      }
      if(action==='admin-set-key-promotion'){
        if(uid!==ADMIN_UID) fail(403,'Chỉ Admin được tạo hoặc tắt khuyến mãi.');
        const enabled=body.enabled===true;
        let value={enabled:false,updatedAt:now,updatedBy:ADMIN_UID};
        if(enabled){
          const title=String(body.title||'').trim().slice(0,80);
          const percent=Number(body.percent);
          const planId=String(body.planId||'all');
          const endsAt=Number(body.endsAt||0);
          if(!title) fail(400,'Vui lòng nhập tên chương trình.');
          if(!Number.isInteger(percent)||percent<1||percent>90) fail(400,'Mức giảm phải từ 1% đến 90%.');
          if(!['all','day1','day3','day7','day15','day30','day45','day60'].includes(planId)) fail(400,'Gói áp dụng không hợp lệ.');
          if(endsAt && (!Number.isFinite(endsAt)||endsAt<=now)) fail(400,'Thời điểm kết thúc phải ở tương lai.');
          value={enabled:true,title,percent,planId,endsAt,updatedAt:now,updatedBy:ADMIN_UID};
        }
        await db.ref('system/keyPromotion').set(value);
        await db.ref('activityLogs').push({type:'key_promotion_updated',title:value.title||'Tắt khuyến mãi',enabled,percent:value.percent||0,actorUid:ADMIN_UID,actorName:'HYGANGZ',createdAt:now});
        return res.status(200).json({ok:true,promotion:value});
      }
      if(action==='admin-set-global-notice'){
        if(uid!==ADMIN_UID) fail(403,'Chỉ Admin được quản lý thông báo toàn hệ thống.');
        const title=String(body.title||'').trim().slice(0,100);
        const message=String(body.message||'').trim().slice(0,2000);
        const enabled=body.enabled===true;
        const type=['info','success','warning','danger'].includes(String(body.type||''))?String(body.type):'info';
        if(enabled && !message) fail(400,'Vui lòng nhập nội dung thông báo.');
        const value={enabled,title:title||'Thông báo từ Admin',message,type,updatedAt:now,updatedBy:ADMIN_UID};
        await db.ref('system/globalNotice').set(value);
        await db.ref('activityLogs').push({type:'global_notice_updated',title:value.title,enabled,actorUid:ADMIN_UID,actorName:'HYGANGZ',createdAt:now});
        return res.status(200).json({ok:true,globalNotice:value});
      }
      if(action==='create-order'){
        const plan=PLANS[String(body.planId||'')];
        if(!plan) fail(400,'Gói KEY không hợp lệ.');
        const promotion=(await db.ref('system/keyPromotion').get()).val()||null;
        let amount=plan.amount,discountAmount=0,promotionTitle='',promotionPercent=0;
        if(promotion&&promotion.enabled===true&&(!Number(promotion.endsAt)||now<Number(promotion.endsAt))&&(!promotion.planId||promotion.planId==='all'||promotion.planId===String(body.planId))){
          promotionPercent=Math.max(0,Math.min(90,Number(promotion.percent)||0));
          if(promotionPercent){amount=Math.max(1000,Math.round(plan.amount*(100-promotionPercent)/100/1000)*1000);discountAmount=plan.amount-amount;promotionTitle=String(promotion.title||'Khuyến mãi HYGANGZ');}
        }
        const profile=(await db.ref('customerProfiles/'+uid).get()).val()||{};
        const orderCode='HG'+now.toString().slice(-8)+crypto.randomBytes(2).toString('hex').toUpperCase();
        const ref=db.ref('orders').push();
        const loginUsername=String(profile.username||user.name||'Khách hàng').trim().slice(0,64);
        const order={uid,email:user.email||'',loginUsername,username:loginUsername,planId:String(body.planId),planName:plan.name,days:plan.days,baseAmount:plan.amount,discountAmount,promotionTitle,promotionPercent,amount,orderCode,status:'pending',createdAt:now,expiresAt:now+300000};
        await ref.set(order);
        return res.status(201).json({ok:true,order:{id:ref.key,...order}});
      }
      if(action==='report-transfer' || action==='cancel-order'){
        let id=String(body.orderId||'');
        const orderCode=String(body.orderCode||'').trim();
        if(!orderSafe(id) && !(action==='report-transfer' && /^HG[A-Za-z0-9]{8,32}$/.test(orderCode))) fail(400,'Mã đơn không hợp lệ.');
        let ref=orderSafe(id)?db.ref('orders/'+id):null;
        let currentSnap=ref?await ref.get():null;
        if((!currentSnap || !currentSnap.exists()) && action==='report-transfer' && orderCode){
          const all=await db.ref('orders').limitToLast(1000).get();
          let foundKey=null;
          all.forEach(child=>{const value=child.val()||{};if(value.orderCode===orderCode && String(value.uid||'')===String(uid)) foundKey=child.key;});
          if(foundKey){id=foundKey;ref=db.ref('orders/'+id);currentSnap=await ref.get();}
        }
        if(!ref || !currentSnap || !currentSnap.exists()) fail(404,'Không tìm thấy đơn hàng theo mã nội bộ hoặc mã đơn. Vui lòng tải lại lịch sử.');
        let rejectReason='not_found';
        const current=currentSnap.val()||{};
        if(!current || !Object.keys(current).length) fail(404,'Không tìm thấy đơn hàng trong dữ liệu thanh toán.');
        if(String(current.uid||'')!==String(uid)) fail(403,'Đơn hàng không thuộc tài khoản đang đăng nhập.');
        const status=String(current.status||'').toLowerCase();
        const expiredAt=Number(current.expiresAt||0);
        if(['pending','transfer_reported'].includes(status) && (!expiredAt || now>=expiredAt)) fail(409,'Đơn hàng đã hết hạn. Khách hàng không thể xem thao tác thanh toán, báo chuyển khoản hoặc hủy đơn này. Vui lòng liên hệ Admin nếu cần hỗ trợ.');
        if(action==='report-transfer'){
          if(status==='approved'||status==='cancelled') fail(409,'Đơn đã được Admin duyệt hoặc đã bị hủy.');
          if(status!=='transfer_reported'){
            try {
              await ref.update({status:'transfer_reported',updatedAt:now});
            } catch(updateError) {
              console.error('report-transfer update failed:',updateError);
              throw updateError;
            }
          }
        } else {
          if(!['pending','transfer_reported'].includes(status)) fail(409,'Đơn đã được Admin xử lý nên không thể hủy.');
          await ref.update({status:'cancelled',updatedAt:now});
        }
        const saved=await ref.get();
        if(!saved.exists()) fail(404,'Đơn hàng vừa biến mất khỏi dữ liệu. Vui lòng tải lại lịch sử.');
        if(action==='report-transfer' && status!=='transfer_reported'){
          try {
            await notifyOrder({id,...(saved.val()||{})});
          } catch(telegramError) {
            console.error('[telegram] Could not notify Admin about order:',telegramError.message);
          }
        }
        return res.status(200).json({ok:true,order:{id,...(saved.val()||{})}});
      }
      if(action==='admin-grant-license'){
        if(uid!==ADMIN_UID) fail(403,'Chỉ Admin được phép cấp KEY.');
        const targetUid=String(body.uid||'').trim();
        const durationMs=Number(body.durationMs);
        const durationLabel=String(body.durationLabel||'').trim().slice(0,120);
        if(!/^[A-Za-z0-9_-]{10,128}$/.test(targetUid)||targetUid===ADMIN_UID) fail(400,'UID khách hàng không hợp lệ.');
        if(!Number.isSafeInteger(durationMs)||durationMs<1000||durationMs>3153600000000||!durationLabel) fail(400,'Thời hạn KEY không hợp lệ.');
        const target=await admin.auth(a).getUser(targetUid);
        if(target.disabled) fail(409,'Tài khoản khách đang bị khóa. Hãy mở khóa trước khi cấp KEY.');
        const profile=(await db.ref('customerProfiles/'+targetUid).get()).val()||{};
        const license={
          uid:targetUid,
          username:String(profile.username||target.displayName||(target.email||'').split('@')[0]||'Khách hàng').slice(0,64),
          keyCode:'ADMIN-'+crypto.randomBytes(5).toString('hex').toUpperCase(),
          planName:durationLabel,
          activatedAt:now,
          expiresAt:now+durationMs,
          status:'active',
          source:'admin_grant',
          grantedBy:ADMIN_UID
        };
        await db.ref('licenses/'+targetUid).set(license);
        await db.ref('activityLogs').push({type:'license_granted',uid:targetUid,username:license.username,durationMs,durationLabel,actorUid:ADMIN_UID,actorName:'HYGANGZ',createdAt:now});
        return res.status(200).json({ok:true,license});
      }
      if(action==='admin-revoke-license'){
        if(uid!==ADMIN_UID) fail(403,'Chỉ Admin được phép thu hồi KEY.');
        const targetUid=String(body.uid||'').trim();
        if(!/^[A-Za-z0-9_-]{10,128}$/.test(targetUid)||targetUid===ADMIN_UID) fail(400,'UID khách hàng không hợp lệ.');
        const ref=db.ref('licenses/'+targetUid);
        const result=await ref.transaction(current=>{
          if(!current || current.status!=='active') return;
          current.status='revoked';current.revokedAt=now;current.revokedBy=ADMIN_UID;
          return current;
        },undefined,false);
        if(!result.committed){
          const latest=(await ref.get()).val()||null;
          return res.status(200).json({ok:true,alreadyInactive:true,license:latest});
        }
        await db.ref('activityLogs').push({type:'license_revoked',uid:targetUid,actorUid:ADMIN_UID,actorName:'HYGANGZ',createdAt:now});
        return res.status(200).json({ok:true,alreadyInactive:false,license:result.snapshot.val()});
      }
      if(action==='admin-manage-key'){
        if(uid!==ADMIN_UID) fail(403,'Chỉ Admin được phép quản lý KEY.');
        const code=String(body.code||'').trim().toUpperCase();
        const operation=String(body.operation||'');
        if(!/^HYGANGZ-[A-Z0-9]{5,10}$/.test(code)) fail(400,'Mã KEY không hợp lệ.');
        if(!['revoke','delete'].includes(operation)) fail(400,'Thao tác KEY không hợp lệ.');
        const keyRef=db.ref('keys/'+code);
        const keySnap=await keyRef.get();
        if(!keySnap.exists()) fail(404,'Không tìm thấy KEY.');
        const key=keySnap.val()||{};
        const users=key.users&&typeof key.users==='object'?key.users:{};
        const affected=[];
        for(const targetUid of Object.keys(users)){
          const licenseRef=db.ref('licenses/'+targetUid);
          const result=await licenseRef.transaction(current=>{
            if(!current || current.keyCode!==code || current.status!=='active') return;
            current.status='revoked';current.revokedAt=now;current.revokedBy=ADMIN_UID;
            current.revokeReason=operation==='delete'?'key_deleted':'key_revoked';
            return current;
          },undefined,false);
          if(result.committed) affected.push(targetUid);
        }
        if(operation==='delete'){
          await keyRef.remove();
        } else {
          await keyRef.update({status:'revoked',revokedAt:now,revokedBy:ADMIN_UID});
        }
        await db.ref('activityLogs').push({
          type:operation==='delete'?'key_deleted':'key_revoked',
          keyCode:code,affectedAccounts:affected.length,
          actorUid:ADMIN_UID,actorName:'HYGANGZ',createdAt:now
        });
        return res.status(200).json({ok:true,operation,code,affectedAccounts:affected.length});
      }
      if(action==='activate-key'){
        const code=String(body.code||'').trim().toUpperCase();
        if(!/^HYGANGZ-[A-Z0-9]{5,10}$/.test(code)) fail(400,'Mã KEY không đúng định dạng.');
        const keyRef=db.ref('keys/'+code);
        const licenseRef=db.ref('licenses/'+uid);
        const username=String(body.username||user.name||user.email||'Khách hàng').slice(0,64);

        // Nếu tài khoản đã kích hoạt đúng KEY này và còn hạn, trả lại license hiện tại.
        const existingLicense=(await licenseRef.get()).val();
        if(existingLicense && existingLicense.keyCode===code && existingLicense.status==='active' && Number(existingLicense.expiresAt)>now){
          return res.status(200).json({ok:true,license:existingLicense,alreadyActivated:true});
        }

        let legacyUsed=false, alreadyClaimed=false;
        // Đọc metadata trước, sau đó khóa lượt dùng bằng transaction riêng tại /users.
        // Cách này tránh transaction trên toàn bộ node KEY bị hủy bởi dữ liệu metadata
        // không liên quan, đồng thời vẫn tuần tự hóa việc cấp slot giữa nhiều tài khoản.
        const keyBefore=(await keyRef.get()).val();
        if(!keyBefore) fail(404,'Không tìm thấy KEY.');
        if(keyBefore.status==='revoked') fail(409,'KEY này đã bị Admin thu hồi.');
        const durationMs=getKeyDurationMs(keyBefore);
        if(!durationMs) fail(409,'KEY chưa có thời hạn hợp lệ. Admin vui lòng kiểm tra lại thời lượng KEY.');
        const maxUsers=Math.max(1,Math.min(1000,Number(keyBefore.maxUsers)||1));
        const initialUsers=(keyBefore.users && typeof keyBefore.users==='object' && !Array.isArray(keyBefore.users))?keyBefore.users:{};
        const initialUserCount=Object.keys(initialUsers).length;
        const recordedCount=Number.isSafeInteger(Number(keyBefore.usedCount))?Math.max(0,Number(keyBefore.usedCount)):0;
        // Bảo toàn các lượt cũ chỉ có bộ đếm mà chưa có bản ghi UID tương ứng.
        const reservedSlots=Math.max(0,recordedCount-initialUserCount);
        if(keyBefore.used===true && initialUserCount===0 && recordedCount===0){
          legacyUsed=true;
          fail(409,'KEY này thuộc dạng cũ đã được sử dụng trước đây, vui lòng nhờ Admin cấp KEY mới.');
        }

        const usersRef=keyRef.child('users');
        const claim=await usersRef.transaction(currentUsers=>{
          const users=(currentUsers && typeof currentUsers==='object' && !Array.isArray(currentUsers))?{...currentUsers}:{};
          if(users[uid]){
            alreadyClaimed=true;
            const previous=users[uid] && typeof users[uid]==='object'?users[uid]:{};
            // Giữ nguyên usedAt để không khởi động lại thời hạn 2 giờ.
            users[uid]={...previous,uid,username:String(previous.username||username),usedAt:Number(previous.usedAt)||now,lastVerifiedAt:now};
            return users;
          }
          const totalUsed=reservedSlots+Object.keys(users).length;
          if(totalUsed>=maxUsers) return;
          users[uid]={uid,username,usedAt:now};
          return users;
        },undefined,false);

        if(!claim.committed){
          const latestUsers=(claim.snapshot && claim.snapshot.val() && typeof claim.snapshot.val()==='object')?claim.snapshot.val():{};
          const userAlreadyHasSlot=!!latestUsers[uid];
          const usedCount=reservedSlots+Object.keys(latestUsers).length;
          console.warn('[activate-key] User-slot transaction not committed:',{
            maxUsers,usedCount,reservedSlots,userCount:Object.keys(latestUsers).length,
            userAlreadyHasSlot,durationMs,durationLabel:keyBefore.durationLabel||keyBefore.label||null
          });
          if(usedCount>=maxUsers && !userAlreadyHasSlot) fail(409,'KEY đã sử dụng hết số lượt tài khoản được cấp.');
          fail(409,'Firebase chưa xác nhận được lượt kích hoạt. Vui lòng thử lại sau.');
        }

        const claimedUsers=claim.snapshot.val()||{};
        if(!claimedUsers[uid]) fail(409,'Không tìm thấy lượt kích hoạt của tài khoản. Vui lòng thử lại.');
        // Bộ đếm chỉ là metadata hiển thị; danh sách UID trong transaction mới là nguồn chuẩn.
        const finalUsedCount=reservedSlots+Object.keys(claimedUsers).length;
        await keyRef.update({
          durationMs,
          maxUsers,
          usedCount:finalUsedCount,
          used:finalUsedCount>=maxUsers,
          usedBy:uid,
          usedByName:String(claimedUsers[uid].username||username),
          lastClaimVerifiedAt:now
        });

        const key={...keyBefore,users:claimedUsers,durationMs}, duration=Number(durationMs);
        if(!Number.isSafeInteger(duration)||duration<1000) fail(400,'Thời hạn KEY không hợp lệ.');
        const userClaim=(key.users||{})[uid];
        if(!userClaim) fail(409,'Không tìm thấy lượt kích hoạt của tài khoản. Vui lòng thử lại.');
        if(alreadyClaimed && existingLicense && existingLicense.keyCode===code && Number(existingLicense.expiresAt)<=now){
          fail(409,'KEY này đã được tài khoản của bạn kích hoạt trước đây và đã hết hạn.');
        }
        const latestKey=(await keyRef.get()).val();
        if(!latestKey || latestKey.status==='revoked') fail(409,'KEY này đã bị Admin thu hồi.');
        const activatedAt=Number(userClaim.usedAt)||now;
        const license={uid,username:String(userClaim.username||username),keyCode:code,planName:key.durationLabel||'KEY',activatedAt,expiresAt:activatedAt+duration,status:'active',source:'manual_key'};
        await licenseRef.set(license);
        await db.ref('activityLogs').push({type:'key_activated',uid,username:license.username,keyCode:code,actorUid:uid,createdAt:now});
        return res.status(200).json({ok:true,license,alreadyActivated:alreadyClaimed});
      }
      fail(400,'Thao tác không hợp lệ.');
    }
    res.setHeader('Allow','GET, POST');
    return res.status(405).json({error:'Method not allowed.'});
  } catch(e) {
    console.error('customer-center:',e);
    return res.status(e.status || (e.code==='auth/id-token-expired'?401:500)).json({error:e.message||'Không thể xử lý yêu cầu.'});
  }
};