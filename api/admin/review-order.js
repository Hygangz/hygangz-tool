const admin = require('firebase-admin');
const ADMIN_UID = 'm6KaCB6Ig6ciaRRKVz1h9WMTPPD3';
function app() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Missing Firebase service account.');
  return admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)), databaseURL: process.env.FIREBASE_DATABASE_URL || 'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app' });
}
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({error:'Method not allowed.'}); }
  try {
    const a=app(), header=req.headers.authorization||'', token=header.startsWith('Bearer ')?header.slice(7):'';
    if(!token)return res.status(401).json({error:'Admin login required.'});
    const decoded=await admin.auth(a).verifyIdToken(token);
    if(decoded.uid!==ADMIN_UID)return res.status(403).json({error:'Admin only.'});
    const body=req.body||{}, id=String(body.orderId||''), status=body.status;
    if(!/^[A-Za-z0-9_-]{8,128}$/.test(id)||!['approved','cancelled'].includes(status))return res.status(400).json({error:'Thông tin đơn hàng không hợp lệ.'});
    const db=admin.database(a), ref=db.ref('orders/'+id), snap=await ref.get();
    if(!snap.exists())return res.status(404).json({error:'Không tìm thấy đơn hàng.'});
    const o=snap.val()||{};
    if(!['pending','transfer_reported'].includes(o.status))return res.status(409).json({error:'Đơn hàng đã được xử lý trước đó.'});
    if(status==='approved' && Date.now()>Number(o.expiresAt||0))return res.status(409).json({error:'Đơn hàng đã hết hạn, không thể duyệt.'});
    if(status==='approved' && (!o.uid || !Number.isFinite(Number(o.days)) || Number(o.days)<=0))return res.status(400).json({error:'Dữ liệu đơn hàng thiếu thông tin kích hoạt.'});
    const now=Date.now();
    const result=await ref.transaction(current=>{
      if(!current || !['pending','transfer_reported'].includes(current.status))return;
      if(status==='approved' && now>Number(current.expiresAt||0))return;
      current.status=status; current.reviewedAt=now; current.reviewedBy=ADMIN_UID;
      return current;
    },undefined,false);
    if(!result.committed)return res.status(409).json({error:'Đơn hàng vừa được xử lý hoặc đã hết hạn.'});
    const finalOrder=result.snapshot.val();
    const updates={};
    if(status==='approved')updates['licenses/'+o.uid]={uid:o.uid,username:o.username||o.email,keyCode:'ORDER-'+o.orderCode,planName:o.planName,activatedAt:now,expiresAt:now+Number(o.days)*86400000,status:'active',source:'web_order',orderId:id};
    const logRef=db.ref('activityLogs').push();
    updates['activityLogs/'+logRef.key]={type:'order_'+status,orderId:id,orderCode:o.orderCode||id,uid:o.uid||'',username:o.username||o.email||'Khách hàng',planName:o.planName||'',amount:Number(o.amount)||0,actorUid:ADMIN_UID,actorName:'HYGANGZ',createdAt:now};
    await db.ref().update(updates);
    return res.status(200).json({ok:true,status,order:finalOrder});
  } catch(e) {
    console.error('admin/review-order:',e);
    return res.status(500).json({error:e.message||'Không thể xử lý đơn hàng.'});
  }
};