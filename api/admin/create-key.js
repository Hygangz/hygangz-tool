const admin=require('firebase-admin');
const crypto=require('crypto');
const ADMIN_UID='m6KaCB6Ig6ciaRRKVz1h9WMTPPD3';
function app(){if(admin.apps.length)return admin.app();const raw=process.env.FIREBASE_SERVICE_ACCOUNT_JSON;if(!raw)throw new Error('Missing Firebase service account.');return admin.initializeApp({credential:admin.credential.cert(JSON.parse(raw)),databaseURL:process.env.FIREBASE_DATABASE_URL||'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app'});}
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).json({error:'Method not allowed.'});}
 try{const a=app(),h=req.headers.authorization||'',token=h.startsWith('Bearer ')?h.slice(7):'';if(!token)return res.status(401).json({error:'Admin login required.'});const decoded=await admin.auth(a).verifyIdToken(token);if(decoded.uid!==ADMIN_UID)return res.status(403).json({error:'Admin only.'});
 const b=req.body||{},ms=Number(b.durationMs),label=String(b.durationLabel||'').trim().slice(0,120);
 if(!Number.isSafeInteger(ms)||ms<1000||ms>3153600000000||!label)return res.status(400).json({error:'Thời hạn KEY không hợp lệ.'});
 const db=admin.database(a);let code,created=false;
 for(let i=0;i<5&&!created;i++){code='HYGANGZ-'+crypto.randomBytes(5).toString('hex').toUpperCase();const ref=db.ref('keys/'+code);const result=await ref.transaction(current=>current===null?{durationMs:ms,durationLabel:label,used:false,createdAt:Date.now(),createdBy:ADMIN_UID,createdByName:'HYGANGZ'}:undefined,undefined,false);created=result.committed;}
 if(!created)throw new Error('Không tạo được mã KEY duy nhất, vui lòng thử lại.');
 const now=Date.now(),log=db.ref('activityLogs').push();await log.set({type:'key_created',keyCode:code,durationMs:ms,durationLabel:label,actorUid:ADMIN_UID,actorName:'HYGANGZ',createdAt:now});
 return res.status(200).json({ok:true,code,durationMs:ms,durationLabel:label});
 }catch(e){console.error('admin/create-key:',e);return res.status(500).json({error:e.message||'Không thể tạo KEY.'});}
};