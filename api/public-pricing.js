const admin = require('firebase-admin');
const ADMIN_UID = 'm6KaCB6Ig6ciaRRKVz1h9WMTPPD3';
function app(){
  if(admin.apps.length)return admin.app();
  const raw=process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if(!raw)throw new Error('Missing Firebase service account.');
  return admin.initializeApp({credential:admin.credential.cert(JSON.parse(raw)),databaseURL:process.env.FIREBASE_DATABASE_URL||'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app'});
}
module.exports=async function(req,res){
  try{
    if(req.method!=='GET')return res.status(405).json({error:'Method not allowed'});
    const db=admin.database(app());
    const snap=await db.ref('system/keyPromotion').get();
    const promotion=snap.val()||{enabled:false};
    const now=Date.now();
    const active=promotion.enabled===true&&(!Number(promotion.endsAt)||now<Number(promotion.endsAt));
    const safe={enabled:active,title:String(promotion.title||''),percent:Math.max(0,Math.min(90,Number(promotion.percent)||0)),planId:String(promotion.planId||'all'),endsAt:Number(promotion.endsAt)||0};
    const header=req.headers.authorization||'',token=header.startsWith('Bearer ')?header.slice(7):'';
    if(token){
      try{const user=await admin.auth(app()).verifyIdToken(token);if(user.uid===ADMIN_UID)return res.status(200).json({ok:true,promotion:{...promotion,enabled:promotion.enabled===true}});}catch{}
    }
    return res.status(200).json({ok:true,promotion:safe});
  }catch(error){console.error('[public-pricing]',error);return res.status(500).json({error:'Không tải được bảng giá.'});}
};
