const admin=require('firebase-admin');
const ADMIN_UID='m6KaCB6Ig6ciaRRKVz1h9WMTPPD3';
function app(){if(admin.apps.length)return admin.app();const raw=process.env.FIREBASE_SERVICE_ACCOUNT_JSON;if(!raw)throw new Error('Missing Firebase service account.');return admin.initializeApp({credential:admin.credential.cert(JSON.parse(raw)),databaseURL:process.env.FIREBASE_DATABASE_URL||'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app'});}
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'Method not allowed.'});}
 try{const a=app(),h=req.headers.authorization||'',token=h.startsWith('Bearer ')?h.slice(7):'';if(!token)return res.status(401).json({error:'Admin login required.'});const decoded=await admin.auth(a).verifyIdToken(token);if(decoded.uid!==ADMIN_UID)return res.status(403).json({error:'Admin only.'});const snap=await admin.database(a).ref('activityLogs').orderByChild('createdAt').limitToLast(100).get();const logs=[];snap.forEach(c=>logs.push({id:c.key,...(c.val()||{})}));logs.sort((x,y)=>(y.createdAt||0)-(x.createdAt||0));return res.status(200).json({logs});}catch(e){return res.status(500).json({error:e.message||'Không tải được nhật ký.'});}
};