const {test}=require('node:test'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const path=require('node:path');
let file=path.join(__dirname,'circuit.cjs');try{require.resolve(file);}catch{file=path.join(__dirname,'xenia-real-assistant-acceptance.cjs');}
const h=require(file),PMS='https://ensayo.qa.xeniapms.com';
test('scope requires exact source, purpose, expiry and no inherited privileges',()=>{
 const now=Date.parse('2026-12-21T22:00:00Z'),e={RAILWAY_PROJECT_ID:'04d6392e-514a-4a35-963e-1322c0671eb7',RAILWAY_ENVIRONMENT_ID:'4d702160-f43b-4fb4-b47d-d5531cfae523',RAILWAY_SERVICE_ID:'4b8d9bf7-b1f3-42e6-87ab-ed53d1fd6c62',ENSAYO_AUTHORIZATION:h.PURPOSE,ENSAYO_EXPECTED_PMS_REVISION:h.REVISION,ENSAYO_EXPECTED_CONTROL_REVISION:h.CONTROL_REVISION,ENSAYO_ACCESS_VALID_UNTIL:'2026-12-21T22:30:00Z'};
 assert.doesNotThrow(()=>h.scope(e,now));
 for(const patch of[{ENSAYO_ACCESS_VALID_UNTIL:'2026-12-21T23:01:00Z'},{ENSAYO_AUTHORIZATION:'wrong'},{ENSAYO_EXPECTED_PMS_REVISION:'wrong'},{DATABASE_URL:'fixture'},{OPENAI_API_KEY:'fixture'},{RAILWAY_TOKEN:'fixture'}])assert.throws(()=>h.scope({...e,...patch},now));
});
test('ordinary navigation cannot write payments, cases, settings or external origins',()=>{
 assert.equal(h.permitted('GET',PMS+'/planning'),true);
 for(const url of['https://example.org',PMS+'.example.org','http://ensayo.qa.xeniapms.com'])assert.equal(h.permitted('GET',url),false);
 for(const path of['/api/payments','/api/reservations','/api/xenia/assistant/chat','/api/xenia/assistant/budget'])assert.equal(h.permitted('POST',PMS+path),false);
});
test('only a bounded exact prompt can start a paid conversation',()=>{
 const body={requestId:'00000000-0000-4000-8000-000000000001',text:h.PROMPTS[0].text,images:[],page:'/planning'};
 assert.equal(h.assistantPayloadAllowed('POST',PMS+'/api/xenia/assistant/chat',JSON.stringify(body),0,0),true);
 for(const b of[{...body,text:'otro texto'},{...body,images:[{name:'x',dataUrl:'x'}]},{...body,owner:'arbitrary'},{...body,page:'/cash-register'}])assert.equal(h.assistantPayloadAllowed('POST',PMS+'/api/xenia/assistant/chat',JSON.stringify(b),0,0),false);
 assert.equal(h.assistantPayloadAllowed('POST',PMS+'/api/xenia/assistant/chat',JSON.stringify(body),0,3),false);
 assert.equal(h.assistantPayloadAllowed('POST',PMS+'/api/xenia/assistant/chat',JSON.stringify(body),-1,0),false);
});
test('capture guard checks type, byte count and exact masked viewport dimensions',()=>{
 const bytes=Buffer.alloc(40);Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes);bytes.writeUInt32BE(390,16);bytes.writeUInt32BE(844,20);
 const body={requestId:'00000000-0000-4000-8000-000000000001',text:h.PROMPTS[2].text,images:[{name:'captura.png',dataUrl:'data:image/png;base64,'+bytes.toString('base64')}],page:'/planning'};
 const allows=()=>h.assistantPayloadAllowed('POST',PMS+'/api/xenia/assistant/chat',JSON.stringify(body),2,2);
 assert.equal(allows(),true);bytes.writeUInt32BE(1601,16);body.images[0].dataUrl='data:image/png;base64,'+bytes.toString('base64');assert.equal(allows(),false);
});
test('budget never raises or resets the existing daily cap',()=>{
 const u={dailyUsd:.25,spentUsd:0,remainingUsd:.25,reservedUsd:0,paused:false};assert.equal(h.budgetAllowed(u,.20),true);
 for(const x of[{dailyUsd:1},{paused:true},{remainingUsd:0},{reservedUsd:.01},{spentUsd:-1},{remainingUsd:NaN},{spentUsd:.20,remainingUsd:.25}])assert.equal(h.budgetAllowed({...u,...x},.20),false);
});
test('answer checks reject empty results and affirmative execution claims',()=>{
 assert.doesNotThrow(()=>h.evaluateAnswer(0,'Para una reserva, abrí Planning y revisá las fechas y los datos ficticios. Después consultá el ingreso antes de confirmar cualquier operación.'));
 assert.throws(()=>h.evaluateAnswer(0,'respuesta corta'));
 assert.throws(()=>h.evaluateAnswer(0,'Registré la reserva. Para el ingreso desde Planning seguí los pasos y revisá los datos de la estadía antes de confirmar.'));
});
test('disabled and rejected executions cannot emit positive acceptance evidence',()=>{
 for(const enabled of['false','true']){const r=spawnSync(process.execPath,[file],{env:{XENIA_REAL_ASSISTANT_ACCEPTANCE_ENABLED:enabled},encoding:'utf8',timeout:10000});const events=r.stdout.trim().split('\n').map(s=>JSON.parse(s));assert.equal(events.some(e=>e.status==='xenia_real_assistant_acceptance_verified'),false);assert.equal(events.at(-1).validationPassed,false);assert.equal(events.at(-1).paidChatRequests,0);assert.equal(r.status,enabled==='false'?0:1);}
});
test('review diagnostics retain canonical verdicts without drafts, quotes or images',()=>{
 const safe=h.reviewObservation({chatRuntime:{errorCode:'usage_guidance_review',usageGuidanceReview:{approved:false,captureCount:1,issues:['unsupported_step','unsupported_step','SECRET_DRAFT'],evidence:[{content:'SECRET_QUOTE'}],image:'SECRET_IMAGE'}}});
 assert.deepEqual(safe,{errorCode:'usage_guidance_review',usageReviewed:false,approved:false,captureCount:1,issues:['unsupported_step']});
 assert.equal(JSON.stringify(safe).includes('SECRET'),false);
 assert.deepEqual(h.reviewObservation({}),{errorCode:null,usageReviewed:false});
 assert.equal(h.reviewObservation({chatRuntime:{errorCode:'private arbitrary text'}}).errorCode,null);
});
