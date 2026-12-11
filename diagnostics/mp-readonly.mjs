import pg from 'pg';
import {createHash,createDecipheriv} from 'node:crypto';
const tag='MP_READONLY_DIAGNOSTIC';let stage='guard';
try {
 if(process.env.MARAN_MP_READONLY!=='enabled-once')throw Error('guard');
 const linkId=process.env.DIAGNOSTIC_LINK_ID,paymentId=process.env.DIAGNOSTIC_PAYMENT_ID,reservationId=process.env.DIAGNOSTIC_RESERVATION_ID;
 if(!/^[a-f0-9-]{36}$/.test(linkId||'')||!/^\d{1,30}$/.test(paymentId||'')||!/^[a-f0-9-]{36}$/.test(reservationId||''))throw Error('identity');
 stage='database-readonly';const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,options:'-c default_transaction_read_only=on -c statement_timeout=15000',max:1});
 let row,receipts,queue;
 try {
  row=(await pool.query(`SELECT l.id,l.config_id,l.amount_cents,l.expires_at,l.preference_id,c.collector_id,c.token_encrypted
   FROM maran_online_payment_links l JOIN maran_online_payment_configs c ON c.id=l.config_id
   WHERE l.id=$1 AND l.reservation_id=$2`,[linkId,reservationId])).rows[0];if(!row)throw Error('missing link');
  receipts=(await pool.query('SELECT provider_status,posting_status,payment_id IS NOT NULL AS posted,review_reason IS NOT NULL AS has_review FROM maran_online_payment_receipts WHERE link_id=$1',[linkId])).rows;
  queue=(await pool.query('SELECT requested,processed,next_attempt FROM maran_online_payment_notifications WHERE config_id=$1 AND provider_payment_id=$2',[row.config_id,paymentId])).rows;
 } finally {await pool.end();}
 stage='decrypt';const secret=process.env.ONLINE_PAYMENTS_ENCRYPTION_KEY||process.env.SESSION_SECRET;if(!secret||secret.length<32)throw Error('storage unavailable');
 const key=createHash('sha256').update('maran:mercadopago:production:v1\0').update(secret).digest();
 const [version,iv,auth,ciphertext]=row.token_encrypted.split('.');if(version!=='v1')throw Error('version');
 const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'base64'));decipher.setAAD(Buffer.from(row.config_id+':token'));decipher.setAuthTag(Buffer.from(auth,'base64'));
 const token=Buffer.concat([decipher.update(Buffer.from(ciphertext,'base64')),decipher.final()]).toString('utf8');
 const safe=v=>/^[a-zA-Z0-9_-]{1,120}$/.test(String(v||''))?String(v):null;
 async function read(path){
  if(!/^\/(users\/me|checkout\/preferences\/[a-zA-Z0-9_-]+|v1\/payments\/(?:\d+|search\?[a-zA-Z0-9_=&.-]+)|merchant_orders\/\d+)$/.test(path))throw Error('fixed path rejected');
  const r=await fetch('https://api.mercadopago.com'+path,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+token}});
  const body=await r.json().catch(()=>({}));return {status:r.status,body};
 }
 stage='provider-payment';const payment=await read('/v1/payments/'+paymentId);
 const p=payment.body;const report={local:{receipts,queue},payment:{httpStatus:payment.status,error:safe(p.error||p.code),causeCodes:Array.isArray(p.cause)?p.cause.map(v=>safe(v.code)).filter(Boolean):[]}};
 if(payment.status===200){Object.assign(report.payment,{idMatches:String(p.id)===paymentId,status:safe(p.status),liveMode:p.live_mode===true,collectorMatches:String(p.collector_id)===row.collector_id,referenceMatches:p.external_reference===linkId,amountMatches:Math.round(Number(p.transaction_amount)*100)===Number(row.amount_cents),currency:safe(p.currency_id),approvalPresent:!!p.date_approved,orderType:safe(p.order?.type),preferenceMatches:p.preference_id===row.preference_id,metadataLinkMatches:p.metadata?.maran_link_id===linkId,metadataEnvironment:p.metadata?.environment==='production',metadataKeys:Object.keys(p.metadata||{}).filter(v=>/^[A-Za-z0-9_]{1,60}$/.test(v)).slice(0,30)});}
 stage='provider-preference';const preference=await read('/checkout/preferences/'+row.preference_id);const pref=preference.body;report.preference={httpStatus:preference.status,error:safe(pref.error||pref.code),idMatches:pref.id===row.preference_id,referenceMatches:pref.external_reference===linkId,collectorMatches:String(pref.collector_id)===row.collector_id,metadataLinkMatches:pref.metadata?.maran_link_id===linkId,metadataEnvironment:pref.metadata?.environment==='production',itemCount:Array.isArray(pref.items)?pref.items.length:null,amountMatches:Array.isArray(pref.items)&&pref.items.length===1&&Math.round(Number(pref.items[0].unit_price)*Number(pref.items[0].quantity)*100)===Number(row.amount_cents),currencyMatches:Array.isArray(pref.items)&&pref.items.every(x=>x.currency_id==='ARS')};
 stage='provider-account';const account=await read('/users/me');report.account={httpStatus:account.status,error:safe(account.body.error||account.body.code),collectorMatches:String(account.body.id)===row.collector_id,testUser:Array.isArray(account.body.tags)?account.body.tags.includes('test_user'):null};
 stage='provider-search';const search=await read('/v1/payments/search?external_reference='+linkId+'&limit=20&sort=date_created&criteria=desc');report.search={httpStatus:search.status,error:safe(search.body.error||search.body.code),causeCodes:Array.isArray(search.body.cause)?search.body.cause.map(v=>safe(v.code)).filter(Boolean):[],resultCount:Array.isArray(search.body.results)?search.body.results.length:null};
 if(payment.status===200&&p.external_reference===linkId&&/^\d{1,30}$/.test(String(p.order?.id))){stage='provider-order';const order=await read('/merchant_orders/'+p.order.id);report.order={httpStatus:order.status,error:safe(order.body.error||order.body.code),referenceMatches:order.body.external_reference===linkId,collectorMatches:String(order.body.collector?.id)===row.collector_id};}
 console.log(tag+' '+JSON.stringify(report));
} catch(error) {console.log(tag+' '+JSON.stringify({fatal:true,stage,code:typeof error.code==='string'&&/^[A-Z0-9_]{1,30}$/.test(error.code)?error.code:null}));process.exitCode=1;}
