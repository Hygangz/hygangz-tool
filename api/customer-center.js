const admin = require('firebase-admin');
const ADMIN_UID = 'm6KaCB6Ig6ciaRRKVz1h9WMTPPD3';
function app() {
  if (admin.apps.length) return admin.app();
  const raw=process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if(!raw)throw new Error('Missing Firebase service account.');
  return admin.initializeApp({credential:admin.credential.cert(JSON.parse(raw)),databaseURL:process.env.FIREBASE_DATABASE_URL||'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app'});
}
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'Method not allowed.'});}
  try{
    const a=app(),h=req.headers.authorization||'',token=h.startsWith('Bearer ')?h.slice(7):'';
    if(!token)return res.status(401).json({error:'Login required.'});
    const user=await admin.auth(a).verifyIdToken(token),db=admin.database(a);
    const uid=user.uid;
    const [ordersSnap,licenseSnap,maintenanceSnap,versionSnap]=await Promise.all([
      db.ref('orders').orderByChild('uid').equalTo(uid).limitToLast(30).get(),
      db.ref('licenses/'+uid).get(),
      db.ref('system/maintenance').get(),
      db.ref('system/version').get()
    ]);
    const notices=[];
    ordersSnap.forEach(child=>{
      const o=child.val()||{};
      if(o.status==='approved')notices.push({id:'order-'+child.key,type:'success',title:'Đơn hàng đã được duyệt',message:'Đơn '+(o.orderCode||child.key)+' · '+(o.planName||'KEY')+' đã được duyệt và kích hoạt.',createdAt:Number(o.reviewedAt||o.createdAt)||Date.now()});
      else if(o.status==='cancelled')notices.push({id:'order-'+child.key,type:'warning',title:'Đơn hàng đã bị hủy',message:'Đơn '+(o.orderCode||child.key)+' đã bị hủy. Liên hệ Admin nếu cần hỗ trợ.',createdAt:Number(o.reviewedAt||o.createdAt)||Date.now()});
    });
    const license=licenseSnap.val()||null, now=Date.now();
    if(license && license.status==='active'){
      const remaining=Number(license.expiresAt)-now;
      if(remaining>0 && remaining<=86400000)notices.push({id:'license-expiry-'+license.expiresAt,type:'warning',title:'KEY sắp hết hạn',message:'KEY '+(license.planName||'của bạn')+' còn '+Math.max(1,Math.ceil(remaining/3600000))+' giờ sử dụng.',createdAt:now});
      if(remaining<=0)notices.push({id:'license-expired-'+license.expiresAt,type:'danger',title:'KEY đã hết hạn',message:'Thời hạn KEY đã kết thúc. Vui lòng liên hệ Admin nếu muốn gia hạn.',createdAt:now});
    }
    const maintenance=maintenanceSnap.val()||{enabled:false,message:''};
    const version=versionSnap.val()||{current:'1.0',message:''};
    if(maintenance.enabled)notices.push({id:'maintenance-'+(maintenance.updatedAt||'active'),type:'warning',title:'Thông báo bảo trì',message:String(maintenance.message||'Hệ thống đang bảo trì.') ,createdAt:Number(maintenance.updatedAt)||now});
    if(version.message)notices.push({id:'version-'+(version.updatedAt||version.current),type:'info',title:'Cập nhật phiên bản '+String(version.current||''),message:String(version.message),createdAt:Number(version.updatedAt)||now});
    notices.sort((x,y)=>y.createdAt-x.createdAt);
    return res.status(200).json({ok:true,notices,license,maintenance,version,serverTime:now});
  }catch(e){return res.status(e.code==='auth/id-token-expired'?401:500).json({error:e.message||'Không thể tải trung tâm thông báo.'});}
};