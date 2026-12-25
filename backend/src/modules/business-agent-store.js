'use strict';
const { hash } = require('./business-calendar');
const { fail, DEFAULT_SETTINGS, businessBlockers } = require('./business-agent-policy');
const { createBusinessTransaction } = require('./business-transaction');
const { randomUUID } = require('node:crypto');
function loadModels() { return {
  Changes:require('../models/AccountantChange'), Accountants:require('../models/AccountantAgent'),
  Agents:require('../models/BusinessAgent'), Events:require('../models/BusinessAgentEvent'), Records:require('../models/CompanySyncRecord'),
  Users:require('../models/User'), Connections:require('../models/Connection'), Memberships:require('../models/CompanyMembership'), Audits:require('../models/AuditLog'),
  Calendars:require('../models/BusinessCalendar'), Writers:require('../models/CompanyWriter'), Policies:require('../models/CompanyWritePolicy'),
  Runs:require('../models/OperationRun'), Jobs:require('../models/BusinessPopulationJob'), Authorities:require('../models/BusinessAuthority'), Baselines:require('../models/BusinessBaseline'),
  Plans:require('../models/OperationPlan'), Receipts:require('../models/QboWriteReceipt'), Steps:require('../models/OperationStep'), Intents:require('../models/OperationIntent'),
  Versions:require('../models/BlueprintVersion'), Evidence:require('../models/OperationEvidence'), Transcripts:require('../models/BusinessAgentTranscript'), GeneralWriteRuns:require('../models/GeneralWriteRun'), GeneralDayCloses:require('../models/GeneralDayClose'),
}; }
const DUTY_TYPES=['receive-purchase-order','correct-own-record','collect-adopted-invoice','pay-adopted-bill'],FACT_TTL_MS=30000,TODAY_TTL_MS=10000;
const scopeOf=row=>({environment:row.environment,realmId:row.realmId,connectionId:String(row.connectionId)});
const publicEvent=row=>({id:String(row._id),kind:row.kind,role:row.role,title:row.title,detail:row.detail,at:new Date(row.at).toISOString(),...(row.data||{})});
function createBusinessAgentStore({models=loadModels(),connection=require('mongoose').connection,transaction=createBusinessTransaction(connection),now=()=>Date.now()}={}) {
  const {Agents,Events}=models;const completedCounts=new Map(),factCache=new Map(),todayCache=new Map();
  const get=(scope,session)=>Agents.findOne(scope).session(session).maxTimeMS(3000).lean();
  async function setup(){ for(const Model of [Agents,Events,models.Records,...(models.Transcripts?[models.Transcripts]:[])]){await Model.createCollection();await Model.createIndexes();} }
  // Saved review transcripts (business-agent-transcript.js); absent when the models omit them.
  const transcripts=models.Transcripts?require('./business-agent-transcript').createTranscriptStore({Transcripts:models.Transcripts}):null;
  async function event(row,kind,title,detail='',data={},session,key=randomUUID(),role='accountant') {
    if(typeof title!=='string'||!title||title.length>160||typeof detail!=='string'||detail.length>6000||Buffer.byteLength(JSON.stringify(data))>16000)fail('Agent activity exceeds its retained evidence size.');
    const id=hash({agentId:String(row._id),kind,key}).slice(0,24),existing=await Events.findOne({_id:id,agentId:String(row._id)}).session(session).maxTimeMS(3000).lean();
    if(existing)return publicEvent(existing);
    const value={_id:id,agentId:String(row._id),...scopeOf(row),ownerId:row.ownerId,role,kind,title,detail,data,at:new Date(now())};
    await Events.create([value],{session}); return publicEvent(value);
  }
  async function fenceAccess(bound,session){
    await bound.access.authorize(bound.scope,bound.action||'operations.execute',{session});
    for(const id of new Set([bound.ownerId,bound.actorId])) if((await models.Users.updateOne({_id:id,role:{$in:['agent','supervisor']}},{$inc:{connectionSwitchVersion:1}},{session})).matchedCount!==1)fail('Current account changed.');
    if((await models.Connections.updateOne({_id:bound.scope.connectionId,userId:bound.ownerId,realmId:bound.scope.realmId,status:'active'},{$inc:{businessSetupVersion:1}},{session})).matchedCount!==1)fail('The company selection changed.');
    if((await models.Memberships.updateOne({userId:bound.actorId,realmId:bound.scope.realmId,status:'active'},{$inc:{businessSetupVersion:1}},{session})).matchedCount!==1)fail('Active company membership is required.');
  }
  async function control(bound,input,reduce){
    const id=hash(bound.scope).slice(0,24),requestHash=hash(input),eventId=hash({agentId:id,kind:'control',key:input.requestKey}).slice(0,24);
    return transaction(async session=>{
      if(input.command==='run-now'&&input.expectedAgentId!==id)fail('The selected company changed. Refresh before requesting a review.');
      await fenceAccess(bound,session);
      const prior=await Events.findOne({_id:eventId,agentId:id}).session(session).maxTimeMS(3000).lean();
      if(prior){if(prior.data.requestHash!==requestHash)fail('This request identifier already belongs to another decision.');const current=await get(bound.scope,session);return {...current,controlReceipt:{command:input.command,requestId:prior.data.reviewRequestId||null,disposition:'replayed'}};}
      let row=await get(bound.scope,session);
      if(!row&&input.command!=='enable-monitoring')fail('Enable company monitoring first.');
      if(input.command!=='run-now'&&(row?.revision||0)!==input.expectedRevision)fail('Another decision changed the business controls. Refresh before trying again.');
      if(row&&String(row.ownerId)!==bound.ownerId)fail('The saved workspace owner changed.');
      if(!row)row={_id:id,version:1,...bound.scope,ownerId:bound.ownerId,revision:0,settings:{...DEFAULT_SETTINGS,specialists:[]},grant:null};
      if(input.command==='respond-decision'){
        const decision=await Events.findOne({_id:input.decisionId,agentId:id,kind:'decision'}).session(session).maxTimeMS(3000).lean();
        if(!decision)fail('The selected owner decision is unavailable.');
        if(await Events.findOne({agentId:id,kind:'decision-response','data.decisionId':input.decisionId}).session(session).maxTimeMS(3000).lean())fail('This decision already has an owner response.');
      }
      const reduced=await reduce(row,session),review=input.command==='run-now'?require('./business-review-request').requestReview(row,input,now()):null;
      const changes=review?review.changes:{...reduced,leaseToken:null,leaseExpiresAt:null,currentWork:''};
      let saved;
      if(row.createdAt)saved=await Agents.findOneAndUpdate({_id:id,...bound.scope,revision:row.revision},{$set:changes,...(review?{}:{$inc:{revision:1}})},{new:true,session}).lean();
      else { const docs=await Agents.create([{...row,...changes,revision:1}],{session}); saved=docs[0].toObject?docs[0].toObject():docs[0]; }
      if(!saved)fail('The agent control changed while saving.');
      const controlDescriptions={ 'enable-monitoring':'Continuous read-only company monitoring is enabled.', 'enable-autonomy':'The owner granted ongoing business-management authority.', pause:'The accountant is paused. Company monitoring continues.', 'stop-monitoring':'Company monitoring and autonomous work are stopped.', resume:'The accountant can continue under its retained authority.', 'sync-now':'A fresh company read was requested.', 'run-now':'A business review was requested.', 'configure-specialists':'Specialist responsibilities were updated.', configure:'Monitoring and review frequency were updated.', 'configure-usage':'Monthly AI usage limits were updated.', 'retry-plan-limit':'The owner requested another check of the ChatGPT plan limit.', 'respond-decision':'The owner response is saved for the next review.' };
    const data={command:input.command,requestHash,revision:saved.revision,...(review?{reviewRequestId:review.request.id,disposition:review.disposition,passId:review.request.passId||null}:{}),...(input.command==='enable-autonomy'?{grant:saved.grant,approvalSource:'standing-owner-grant'}:{})};
      await event(saved,'control',input.command==='enable-autonomy'?'Owner enabled autonomous business management':'Owner changed business controls',input.command==='save-instructions'?'Owner instructions updated. They apply to the next business decision.':controlDescriptions[input.command],data,session,input.requestKey,'owner');
      if(input.command==='respond-decision')await event(saved,'decision-response','Owner '+(input.choice==='accept'?'accepted':'declined')+' a decision',input.note,{decisionId:input.decisionId,choice:input.choice},session,input.requestKey,'owner');
      await models.Audits.create([{_id:eventId,userId:bound.ownerId,realmId:bound.scope.realmId,action:input.command==='enable-autonomy'?'Business agent standing authority granted':'Business agent control changed',actionType:'manual',outcome:'success',inputParams:{...bound.scope,agentId:id,command:input.command,requestHash},afterState:{...(review?{reviewRequestId:review.request.id,disposition:review.disposition}:{}),revision:saved.revision,monitoring:saved.settings.monitoring,autonomous:saved.settings.autonomous,...(saved.grant?{grantId:saved.grant.id,authorityHash:saved.grant.authorityHash}:{})}}],{session});
      return {...saved,...(review?{controlReceipt:{command:input.command,requestId:review.request.id,disposition:review.disposition}}:{})};
    });
  }
  async function business(scope){
    const calendar=await models.Calendars.findOne(scope).select('authorityHash openingDate verifiedThrough adoption currentOperationId stopRequested pendingCommit lastActivityOperationId lastActivityAt dailyCheck monthClose').maxTimeMS(3000).lean();
    const writer=await models.Writers.findOne(scope).select('populationDelegation operationId unresolved').maxTimeMS(3000).lean();
    const policy=await models.Policies.findOne(scope).select('state').maxTimeMS(3000).lean();
    const job=await models.Jobs.findOne(scope).sort({createdAt:-1}).select('_id status throughDate createdThrough counts updatedAt').maxTimeMS(3000).lean();
    const run=calendar?.currentOperationId?await models.Runs.findOne({_id:calendar.currentOperationId,...scope}).select('_id status fromDate throughDate recordCount nextOrdinal deferredSteps planHash lastError agentAuthority executionRequest activityBatch').maxTimeMS(3000).lean():null;
    const observation=await models.Baselines.findOne(scope).sort({createdAt:-1}).select('payload.period payload.observedAt payload.evaluation.status payload.evaluation.checks').maxTimeMS(3000).lean();
    let recordCount=job?.counts?.saved??null;
    if(recordCount===null&&job&&['populated','populated-with-gaps','adopted'].includes(job.status)){
      const key=String(job._id)+':'+String(job.updatedAt);
      if(!completedCounts.has(key)){const rows=await models.Jobs.aggregate([{$match:{_id:job._id}},{$project:{count:{$size:'$manifest'}}}]).option({maxTimeMS:3000});if(Number.isSafeInteger(rows[0]?.count)){if(completedCounts.size>=20)completedCounts.clear();completedCounts.set(key,rows[0].count);}}
      recordCount=completedCounts.get(key)??null;
    }
    const blockers=businessBlockers({calendar,writer,job,run,policy});
    return {collectionReadiness:await require('./business-collection-readiness').collectionReadiness({models,scope,calendar,day:require('./business-activity-preview').businessDate(new Date(now()))}),scope,published:Boolean(calendar?.authorityHash),authorityHash:calendar?.authorityHash||null,openingDate:calendar?.openingDate||null,verifiedThrough:calendar?.verifiedThrough||null,monthClosedThrough:calendar?.monthClose?.closedThrough||null,dailyCheck:calendar?.dailyCheck?{day:calendar.dailyCheck.day,checkedAt:calendar.dailyCheck.checkedAt,agrees:calendar.dailyCheck.agrees===true,summary:calendar.dailyCheck.summary||null,...(calendar.dailyCheck.agrees===true?{}:{receivables:calendar.dailyCheck.receivables||null,payables:calendar.dailyCheck.payables||null,byAccount:calendar.dailyCheck.byAccount||null,openItemsByCurrency:calendar.dailyCheck.openItemsByCurrency||null,candidates:(calendar.dailyCheck.candidates||[]).slice(0,40)})}:null,verificationBasis:require('./business-calendar').calendarCursor(calendar).basis,adoptedThrough:require('./business-calendar').calendarCursor(calendar).adoptedThrough,lastActivityAt:calendar?.lastActivityAt?new Date(calendar.lastActivityAt).toISOString():null,lastActivityOperationId:calendar?.lastActivityOperationId?String(calendar.lastActivityOperationId):null,recordsThrough:job?.createdThrough||null,recordCount,populationStatus:job?.status||null,currentOperation:run?{operationId:String(run._id),status:run.status,fromDate:run.fromDate,throughDate:run.throughDate,recordCount:run.recordCount,completedRecords:Math.max(0,(run.nextOrdinal||0)-(run.deferredSteps||[]).length),recheckAvailable:Boolean(run.deferredSteps?.length),deferredSteps:run.deferredSteps||[],planHash:run.planHash,agentAuthority:run.agentAuthority||null,activityBatch:run.activityBatch?{decisionKey:run.activityBatch.decisionKey,purpose:run.activityBatch.purpose,day:run.activityBatch.day,types:[...new Set((Array.isArray(run.activityBatch.activities)?run.activityBatch.activities:[]).map(row=>row?.type).filter(type=>typeof type==='string'))]}:null,executionPending:run.executionRequest?.pending===true}:null,bookChecks:observation?{period:observation.payload?.period,observedAt:observation.payload?.observedAt,status:observation.payload?.evaluation?.status,checks:observation.payload?.evaluation?.checks?.map(check=>({key:check.key,label:check.label,status:check.status}))}:null,blockers};
  }
  // Facts for the accountant's standing duties, from saved records only (no QuickBooks calls):
  // verified activity batches by type, and imported invoices/bills the local company copy
  // still shows open. Cached briefly because the Business page polls status.
  async function workFacts(scope){
    const key=hash(scope),cached=factCache.get(key);
    if(cached&&now()-cached.at<FACT_TTL_MS)return cached.value;
    const {Types}=require('mongoose');
    if(!Types.ObjectId.isValid(String(scope.connectionId)))return null;
    const match={environment:scope.environment,realmId:scope.realmId,connectionId:new Types.ObjectId(String(scope.connectionId)),status:'verified','activityBatch.activities.type':{$in:DUTY_TYPES}};
    const rows=await models.Runs.aggregate([
      {$match:match},{$project:{day:'$activityBatch.day',activity:'$activityBatch.activities'}},{$unwind:'$activity'},
      {$match:{'activity.type':{$in:DUTY_TYPES}}},
      {$group:{_id:'$activity.type',count:{$sum:1},last:{$max:'$day'},cents:{$sum:{$ifNull:['$activity.amountCents',0]}}}},
    ]).option({maxTimeMS:3000});
    const done={};for(const row of rows)done[row._id]={count:row.count,last:typeof row.last==='string'?row.last:null,cents:Number(row.cents)||0};
    let open=null;
    try{open=await openAdopted(scope);}catch{open=null;}
    const value={done,open};
    if(factCache.size>=50)factCache.clear();
    factCache.set(key,{at:now(),value});
    return value;
  }
  async function openAdopted(scope,dueBy=null){
    const calendar=await models.Calendars.findOne(scope).select('adoption').maxTimeMS(3000).lean(),adoption=calendar?.adoption;
    if(adoption?.kind!=='adopted-history'||!adoption.jobId)return null;
    const job=await models.Jobs.findOne({_id:adoption.jobId}).select('status authorityHash').maxTimeMS(3000).lean();
    if(job?.status!=='adopted')return null;
    const Records=models.PopulationRecords||require('../models/BusinessPopulationRecord');
    const mirrored=await models.Records.find({...scope,entity:{$in:['Invoice','Bill']},deleted:false,'summary.balanceCents':{$gt:0},...(dueBy?{'summary.dueDate':{$lte:dueBy}}:{})}).select('entity qboId summary.balanceCents').limit(2000).maxTimeMS(3000).lean();
    if(mirrored.length>=2000)return null;
    const imported=mirrored.length?await Records.find({...scope,authorityHash:job.authorityHash,state:'saved',entity:{$in:['Invoice','Bill']},qboId:{$in:mirrored.map(row=>row.qboId)},...(adoption.importedThrough?{txnDate:{$lte:adoption.importedThrough}}:{}),'financialProof.matchesFinancialIntent':true,'relationshipCheck.outcome':{$ne:'error'}}).select('entity qboId').limit(2000).maxTimeMS(3000).lean():[];
    const owned=new Set(imported.map(row=>row.entity+':'+row.qboId)),eligible=[],total={invoices:{count:0,cents:0},bills:{count:0,cents:0}};
    for(const row of mirrored)if(owned.has(row.entity+':'+row.qboId)){const bucket=row.entity==='Invoice'?total.invoices:total.bills;bucket.count+=1;bucket.cents+=Number(row.summary?.balanceCents)||0;eligible.push([row.entity,String(row.qboId),row.summary?.balanceCents]);}
    const complete=eligible.every(([,id,balance])=>/^\d{1,30}$/.test(id)&&Number.isSafeInteger(balance)&&balance>0)&&new Set(eligible.map(row=>row[0]+':'+row[1])).size===eligible.length&&imported.length<2000;
    return {...total,budgetIdentityHash:complete?hash({scope,adoption:{jobId:String(adoption.jobId),authorityHash:job.authorityHash,importedThrough:adoption.importedThrough||null},dueBy,eligible:eligible.sort((a,b)=>(a[0]+':'+a[1]).localeCompare(b[0]+':'+b[1]))}):null};
  }
  // Today's accountant-owned same-day batches and their saved native create receipts
  // (saved records only, no QuickBooks calls). Counted by business-agent-cadence.summarizeToday.
  // fresh:true bypasses the short display cache: write admission always reads current counts.
  async function todayActivity(scope,agentId,day,{fresh=false,session=null}={}){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day||'')||!agentId)throw new Error('Choose a business day.');
    const key=hash({scope,agentId,day}),cached=todayCache.get(key);
    if(!fresh&&!session&&cached&&now()-cached.at<TODAY_TTL_MS)return cached.value;
    const inSession=query=>session?query.session(session):query;
    const since=new Date(Date.parse(day+'T00:00:00Z')-2*86400000);
    const rows=await inSession(models.Runs.find({environment:scope.environment,realmId:scope.realmId,connectionId:scope.connectionId,createdAt:{$gte:since},'activityBatch.day':day,'agentAuthority.agentId':agentId},null,{batchSize:200})).select('_id status planId createdAt recordCount activityBatch.decisionKey').sort({createdAt:-1}).limit(200).maxTimeMS(3000).lean();
    const open=rows.filter(row=>!['verified','retired'].includes(row.status)),plans=new Map();
    if(open.length)for(const plan of await inSession(models.Plans.find({_id:{$in:open.map(row=>row.planId)},environment:scope.environment,realmId:scope.realmId},null,{batchSize:200})).select('_id manifest.createCount').limit(200).maxTimeMS(3000).lean())plans.set(String(plan._id),plan.manifest?.createCount);
    const receipts=rows.length?await inSession(models.Receipts.find({environment:scope.environment,realmId:scope.realmId,kind:'business',operation:'create',state:'saved',operationId:{$in:rows.map(row=>row._id)}},null,{batchSize:5000})).select('operationId entity logicalKey').limit(5000).maxTimeMS(3000).lean():[];
    const value={runs:rows.map(row=>({id:String(row._id),status:row.status,decisionKey:row.activityBatch?.decisionKey||null,createdAt:new Date(row.createdAt).getTime(),recordCount:row.recordCount,createCount:plans.get(String(row.planId))})),receipts:receipts.map(row=>({operationId:String(row.operationId),entity:row.entity,logicalKey:row.logicalKey}))};
    // Count unique general creates by run/ref, including known saved mismatches.
    // Unanswered work reserves the rest once; a repeated decision never doubles it.
    if(models.GeneralWriteRuns){
      const general=await inSession(models.GeneralWriteRuns.find({...scope,contract:'general-write-v1',day,'agentAuthority.agentId':agentId},null,{batchSize:5001})).select('_id status decisionKey createdAt updatedAt plan items batches').sort({_id:1}).limit(5001).maxTimeMS(3000).lean();
      if(general.length>5000||rows.length>=200||receipts.length>=5000)throw new Error('Today’s record count exceeds its enumeration budget.');
      for(const run of general){
        const id=String(run._id),answered=new Map(),creates=(run.plan?.operations||[]).filter(op=>op.op==='create'),createRefs=new Set(creates.map(op=>op.ref));
        for(const batch of run.batches||[])for(const item of batch.transport?.items||[])if(item.outcome==='saved'||item.mismatch){const sent=batch.items.find(row=>row.bId===item.bId);if(sent&&createRefs.has(sent.ref))answered.set(sent.ref,sent.entity);}
        for(const [ref,item]of Object.entries(run.items||{}))if(createRefs.has(ref)&&['saved','mismatch'].includes(item.outcome))answered.set(ref,item.entity);
        for(const [ref,entity]of answered)value.receipts.push({operationId:id,entity,logicalKey:ref});
        const unsent=!(run.batches||[]).length,terminal=['complete','needs-correction','expired-unsent'].includes(run.status);
        const count=terminal?answered.size:creates.length;
        value.runs.push({id,status:terminal?'retired':unsent?'prepared':'blocked',decisionKey:run.decisionKey,createdAt:new Date(run.createdAt).getTime(),recordCount:count,createCount:count,hourlyActivity:true,hourAt:terminal?Math.max(new Date(run.createdAt).getTime(),new Date(run.updatedAt||run.createdAt).getTime(),...(run.batches||[]).map(batch=>Date.parse(batch.transport?.observedAt||batch.savedAt||'')||0)):now()});
      }
    }
    if(!session&&todayCache.size>=50)todayCache.clear();
    if(!session)todayCache.set(key,{at:now(),value});
    return value;
  }
  // Display/review evidence only; operational admission continues to use the
  // unchanged todayActivity/summarizeToday saved and reservation calculations.
  async function proofCounts(scope,agentId,ownerId,day,{fresh=false}={}){
    const activity=await todayActivity(scope,agentId,day,{fresh}),key=hash({scope,agentId,day}),cached=todayCache.get(key);
    if(!fresh&&cached?.proofCounts)return cached.proofCounts;
    const value=await require('./business-record-count-proof').readLocalProofCounts({models,scope,agentId,ownerId,day,activity,now});
    const current=todayCache.get(key);if(current)current.proofCounts=value;
    return value;
  }
  // Drop cached counts after a same-day batch is prepared or queued, so the page and the next check see it.
  function forgetToday(){todayCache.clear();}
  // Unfinished operations this agent approved, independently of whether they hold the calendar slot:
  // an approved plan whose queueing failed is not the calendar's current operation but still needs recovery.
  // The owner filter is applied before the limit; renewed grants retain their unfinished work.
  // Each run gets a disposition from saved records only:
  //   active   - executing or queued (poll it)
  //   continue - holds the calendar/writer slot, or is approved/reserved and only needs queueing
  //   stranded - stopped/blocked outside the slot with saved effects: keeps blocking until continued
  //   unsent   - stopped/blocked outside the slot with no receipt or saved effect: retire it (governed)
  const UNFINISHED=['approved','reserved','running','blocked','stopped','awaiting-evidence','committing'];
  async function unfinishedRuns(scope,agentId,grant=null){
    if(!agentId)return [];
    // An activity preview from an earlier business day was never approved and can never run
    // (approval fences the calendar revision it was prepared against): retire it unsent.
    // Current-day prepared plans are returned too: they occupy one of the three operation slots.
    const today=require('./business-activity-preview').businessDate(new Date(now()));
    const query={environment:scope.environment,realmId:scope.realmId,connectionId:scope.connectionId,'agentAuthority.agentId':agentId,$or:[{status:{$in:UNFINISHED}},{status:'previewed','activityBatch.day':{$lte:today}}],...(grant?{'agentAuthority.ownerId':String(grant.ownerId),createdBy:String(grant.ownerId)}:{})};
    const rows=await models.Runs.find(query).select('_id status planHash fromDate throughDate activityBatch.day activityBatch.decisionKey agentAuthority executionRequest.pending executionRequest.requestedAt nextOrdinal deferredSteps').sort({_id:1}).limit(100).maxTimeMS(3000).lean();

    const calendar=models.Calendars?await models.Calendars.findOne(scope).select('currentOperationId').maxTimeMS(3000).lean():null;
    const writer=models.Writers?await models.Writers.findOne({environment:scope.environment,realmId:scope.realmId}).select('operationId').maxTimeMS(3000).lean():null;
    const holders=new Set([calendar?.currentOperationId,writer?.operationId].filter(Boolean).map(String));
    const out=[];
    for(const row of rows){
      const id=String(row._id),pending=row.executionRequest?.pending===true,holds=holders.has(id);
      let disposition=['running','committing'].includes(row.status)||pending?'active':holds||['approved','reserved'].includes(row.status)?'continue':row.status==='previewed'&&row.activityBatch?.day===today?'prepared':null;
      if(!disposition){
        // Same evidence the governed retirement checks: any transport receipt or non-claimed/dispatched step is a saved effect.
        const receipt=models.Receipts?await models.Receipts.exists({environment:scope.environment,realmId:scope.realmId,operationId:row._id}).maxTimeMS(3000):null;
        const effect=receipt||!models.Steps?true:await models.Steps.exists({environment:scope.environment,realmId:scope.realmId,operationId:row._id,$or:[{state:{$ne:'claimed'}},{dispatch:{$ne:null}},{receipt:{$ne:null}},{qboId:{$ne:null}}]}).maxTimeMS(3000);
        disposition=effect?'stranded':'unsent';
      }
      out.push({operationId:id,status:row.status,planHash:row.planHash||null,fromDate:row.fromDate||null,throughDate:row.throughDate||null,day:row.activityBatch?.day||row.throughDate||null,...(row.activityBatch?.decisionKey?{decisionKey:row.activityBatch.decisionKey}:{}),agentAuthority:row.agentAuthority||null,executionPending:pending,...((row.deferredSteps?.length||row.status==='awaiting-evidence')?{recheckAvailable:true,executionRequestedAt:row.executionRequest?.requestedAt||null}:{}),completedRecords:Math.max(0,(row.nextOrdinal||0)-(row.deferredSteps||[]).length),holdsSlot:holds,disposition});
    }
    if(models.GeneralWriteRuns){
      const general=await models.GeneralWriteRuns.find({...scope,contract:'general-write-v1','agentAuthority.agentId':agentId,...(grant?{'agentAuthority.ownerId':String(grant.ownerId),ownerId:String(grant.ownerId)}:{}),status:{$in:['prepared','sending','held','unknown']}}).select('_id status day decisionKey agentAuthority items plan.operations.op plan.operations.ref batches.state batches.transport.receiptId').sort({_id:1}).limit(100).maxTimeMS(3000).lean();
      for(const run of general)out.push({operationId:String(run._id),contract:'general-write-v1',status:run.status,day:run.day,decisionKey:run.decisionKey,createCount:(run.plan?.operations||[]).filter(op=>op.op==='create'&&!['saved','mismatch'].includes(run.items?.[op.ref]?.outcome)).length,admitted:Boolean((run.batches||[]).find(batch=>batch.state!=='answered')?.transport?.receiptId),agentAuthority:run.agentAuthority,executionPending:run.status==='sending'&&Boolean((run.batches||[]).find(batch=>batch.state!=='answered')?.transport?.receiptId),completedRecords:Object.values(run.items||{}).filter(item=>item.outcome==='saved').length,holdsSlot:false,disposition:run.status==='sending'&&(run.batches||[]).find(batch=>batch.state!=='answered')?.transport?.receiptId?'active':run.status==='unknown'?'stranded':'prepared'});
    }
    return out;
  }
  // Due obligations from saved records only (no QuickBooks reads): open invoices and bills from the
  // adopted import history whose due date is today or earlier. Cached briefly; null when unknown.
  async function dueObligations(scope,day){
    const key=hash({scope,day,kind:'due'}),cached=factCache.get(key);
    if(cached&&now()-cached.at<FACT_TTL_MS)return cached.value;
    let value=null;try{const open=await openAdopted(scope,day);value=open?{invoices:open.invoices.count,bills:open.bills.count,count:open.invoices.count+open.bills.count,budgetIdentityHash:open.budgetIdentityHash}:null;}catch{value=null;}
    if(factCache.size>=50)factCache.clear();
    factCache.set(key,{at:now(),value});
    return value;
  }
  async function events(row){const rows=await Events.find({agentId:String(row._id)}).sort({at:-1,_id:-1}).limit(40).maxTimeMS(3000).lean();return rows.map(publicEvent);}
  async function decisions(row){
    const agentId=String(row._id);
    const rows=await Events.aggregate([
      {$match:{agentId,kind:'decision'}},
      {$lookup:{from:Events.collection.name,let:{decisionId:'$_id'},pipeline:[{$match:{agentId,kind:'decision-response',$expr:{$eq:['$data.decisionId','$$decisionId']}}},{$sort:{at:-1,_id:-1}},{$limit:1}],as:'responses'}},
      {$addFields:{answered:{$gt:[{$size:'$responses'},0]}}},{$sort:{answered:1,at:-1,_id:-1}},{$limit:20},
    ]).option({maxTimeMS:3000});
    return rows.map(value=>{const response=value.responses[0];return {...publicEvent(value),status:response?response.data.choice:'pending',response:response?publicEvent(response):null};});
  }
  // Owner questions and the accountant's own management decisions, for this agent only. Any other id
  // gets a refusal that says what it is and which tool reads it.
  const OTHER_IDS=Object.freeze({'daily-plan':'today’s plan; read it with getManagementReview or getBusinessState (management)','capability-request':'a build-list request; read it with getManagementReview','specialist-report':'a specialist report; it is in context.specialistReports','decision-response':'an owner answer; read the decision it answers'});
  async function decision(row,id){
    if(!/^[a-f0-9]{24}$/.test(id||''))fail('Choose a saved business decision.',400);
    const agentId=String(row._id),value=await Events.findOne({_id:id,agentId,kind:{$in:['decision','management-decision']}}).maxTimeMS(3000).lean();
    if(!value){
      const other=await Events.findOne({_id:id,agentId}).select('kind').maxTimeMS(3000).lean();
      if(other)fail('That id is '+(OTHER_IDS[other.kind]||'a recorded activity event ('+String(other.kind).slice(0,40)+'), not a decision; it is summarized in the activity feed')+'.');
      if(models.Runs&&await models.Runs.exists({_id:id,...scopeOf(row)}).maxTimeMS(3000))fail('That id is a saved accounting operation, not a decision; read it with inspectBusinessOperation.');
      fail('No decision with this id belongs to the selected business. Decision ids appear in context.decisions and getBusinessState.');
    }
    // The accountant's own decision has no owner answer: it is recorded, not pending.
    if(value.kind==='management-decision')return {...publicEvent(value),status:'recorded',ownerQuestion:false,response:null};
    const response=await Events.findOne({agentId:String(row._id),kind:'decision-response','data.decisionId':id}).maxTimeMS(3000).lean();
    return {...publicEvent(value),status:response?response.data.choice:'pending',response:response?publicEvent(response):null};
  }
  // The daily management review's records (business-management-review.js): the latest daily plan and the build list.
  async function latestDailyPlan(row){const value=await Events.findOne({agentId:String(row._id),kind:'daily-plan'}).sort({at:-1,_id:-1}).maxTimeMS(3000).lean();return value?publicEvent(value):null;}
  async function capabilityRequests(row){const rows=await Events.find({agentId:String(row._id),kind:{$in:['capability-request','capability-review']}}).sort({at:-1,_id:-1}).limit(2000).maxTimeMS(3000).lean();if(rows.length>=2000)throw new Error('Build-list history exceeds the bounded read; no requests were cleared.');return rows.map(publicEvent);}

  async function writeDecisions(row){
    const agentId=String(row._id),rows=await Events.aggregate([
      {$match:{agentId,kind:'accountant-write-decision',at:{$gte:new Date(now()-2*86400000)}}},// Outcomes are observed for two days; an unchanged outcome adds no new event.
      
      {$lookup:{from:Events.collection.name,let:{decisionId:'$_id'},pipeline:[{$match:{agentId,kind:'accountant-write-outcome-complete',$expr:{$eq:['$data.decisionId','$$decisionId']}}},{$sort:{at:-1,_id:-1}},{$limit:1}],as:'lastOutcome'}},
      {$match:{'lastOutcome.data.status':{$nin:['verified','retired','complete','needs-correction','no-retained-operation','expired-unsent']}}},
      {$addFields:{lastChecked:{$ifNull:[{$arrayElemAt:['$lastOutcome.at',0]},'$at']}}},{$sort:{lastChecked:1,_id:1}},{$limit:20}
    ]).option({maxTimeMS:3000});
    const links=await Events.find({agentId,kind:{$in:['accountant-write-link','accountant-write-key']},'data.decisionId':{$in:rows.map(r=>String(r._id))}}).sort({at:-1}).limit(100).maxTimeMS(3000).lean();
    return rows.map(r=>({...publicEvent(r),decisionKey:links.find(l=>l.kind==='accountant-write-key'&&l.data.decisionId===String(r._id))?.data.decisionKey||r.data?.decisionKey,operationId:links.find(l=>l.kind==='accountant-write-link'&&l.data.decisionId===String(r._id))?.data.operationId||r.data?.operationId||null}));
  }
  async function latestScorecard(row,day=null){const value=await Events.findOne({agentId:String(row._id),kind:'daily-scorecard',...(day?{'data.day':{$lt:day}}:{})}).sort({at:-1,_id:-1}).maxTimeMS(3000).lean();return value?publicEvent(value):null;}
  // The lease is the process heartbeat. Its expiry fences every old worker before
  // recovery; a different live lease (including another backend) is never evicted.
  async function recoverReviews(limit=20) {
    const clock=new Date(now()), cutoff=new Date(now()-120000);
    const stale={$or:[{leaseToken:{$ne:null},leaseExpiresAt:{$lte:clock}},
      {leaseToken:null,status:'reviewing',$or:[{'reviewProgress.startedAt':{$lte:cutoff.toISOString()}},{'reviewProgress.startedAt':null,'activePass.startedAt':{$lte:cutoff.toISOString()}}]}]};
    const rows=await Agents.find({'settings.monitoring':true,...stale}).sort({nextWakeAt:1}).limit(limit).maxTimeMS(3000).lean();
    for(const row of rows){
      const errorDetail=require('./business-error-detail').businessErrorDetail({code:'BUSINESS_REVIEW_INTERRUPTED',message:'The accountant lost its review process. The expired lease was released and another review is due now.',businessDetail:{attemptId:row.reviewProgress?.attemptId||null,passId:row.activePass?.id||null,recoveredAt:clock.toISOString()}});
      const saved=await Agents.findOneAndUpdate({_id:row._id,...scopeOf(row),revision:row.revision,leaseToken:row.leaseToken,leaseExpiresAt:row.leaseExpiresAt,'settings.monitoring':true,...stale},
        {$set:{leaseToken:null,leaseExpiresAt:null,activePass:null,reviewProgress:null,currentWork:'',status:'attention',errorDetail,lastError:errorDetail.message,
          nextWakeAt:clock,nextDecisionAt:clock,cadence:{...(row.cadence||{}),reviewPending:true,reviewSignature:null}}},{new:true}).lean();
      if(saved)await event(saved,'review-interrupted','Interrupted accountant review recovered',errorDetail.message,{attemptId:row.reviewProgress?.attemptId||null,passId:row.activePass?.id||null,errorDetail},null,'interrupted:'+(row.reviewProgress?.attemptId||row.leaseToken||row.updatedAt));
    }
  }
  // A missing wake stamp cannot strand an enabled monitor. An overdue sync
  // also wins over a later review wake, but never over a live owner lease.
  function dueFilter(){
    const clock=new Date(now());
    return {'settings.monitoring':true,$and:[
      {$or:[{nextWakeAt:null},{nextWakeAt:{$lte:clock}},{nextSyncAt:null},{nextSyncAt:{$lte:clock}}]},
      {$or:[{leaseToken:null},{leaseExpiresAt:{$lte:clock}}]},
    ]};
  }
  async function due(limit=20){return Agents.find(dueFilter()).select('_id').sort({nextWakeAt:1,_id:1}).limit(limit).maxTimeMS(3000).lean();}
  async function claim(id,token,leaseMs){return Agents.findOneAndUpdate({_id:id,...dueFilter()},{$set:{leaseToken:token,leaseExpiresAt:new Date(now()+leaseMs),currentWork:'Checking the current business state'}},{new:true}).lean();}
  async function current(row,token){const value=await Agents.findOne({_id:row._id,...scopeOf(row),revision:row.revision,leaseToken:token,'settings.monitoring':true,leaseExpiresAt:{$gt:new Date(now())}}).maxTimeMS(3000).lean();if(!value)fail('The business worker was paused, changed or lost its lease.');return value;}
  async function update(row,token,changes){
    const filter={_id:row._id,...scopeOf(row),revision:row.revision,leaseToken:token,'settings.monitoring':true,leaseExpiresAt:{$gt:new Date(now())}};
    const save=async(session)=>{
      let patch=changes;
      if(changes.activePass?.role==='accountant'||changes.nextDecisionAt){
        const current=await Agents.findOne(filter).session(session).maxTimeMS(3000).lean();
        if(!current)fail('The business worker changed before its review started.');
        patch={...changes,...(changes.activePass?.role==='accountant'?require('./business-review-request').startRequestedReview(current,changes.activePass,changes.reviewProgress?.attemptId):{})};
        if(current.reviewRequest?.state==='queued'&&!patch.reviewRequest&&changes.cadence?.kind!=='ceiling'&&changes.status!=='usage-paused')patch.nextDecisionAt=new Date(Math.min(new Date(changes.nextDecisionAt).getTime(),now()));
      }
      const saved=await Agents.findOneAndUpdate(filter,{$set:patch},{new:true,...(session?{session}:{})}).lean();
      if(!saved)fail('The business worker changed before its progress was saved.');return saved;
    };
    // A request racing review start joins that exact pass, in the same transaction.
    return changes.activePass?.role==='accountant'||changes.nextDecisionAt?transaction(save):save();
  }
  async function release(row,token,changes){return transaction(async session=>{
    const filter={_id:row._id,...scopeOf(row),revision:row.revision,leaseToken:token};
    const current=await Agents.findOne(filter).session(session).maxTimeMS(3000).lean();if(!current)return null;
    const queued=current.reviewRequest?.state==='queued'&&current.settings.autonomous&&current.settings.monitoring&&current.status!=='usage-paused'&&current.cadence?.kind!=='ceiling';
    return Agents.findOneAndUpdate(filter,{$set:{...changes,...(queued?{nextDecisionAt:new Date(now()),nextWakeAt:new Date(now()+1000)}:{}),leaseToken:null,leaseExpiresAt:null,currentWork:''}},{new:true,session}).lean();
  });}
  // Best-effort live review steps: fenced to the live lease and its exact pass, never bumps the owner revision.
  async function progress(row,token,passId,steps){return Agents.updateOne({_id:row._id,...scopeOf(row),leaseToken:token,'reviewProgress.passId':passId,leaseExpiresAt:{$gt:new Date(now())}},{$set:{'reviewProgress.steps':require('./business-agent-progress').cleanSteps(steps)}}).maxTimeMS(2000);}
  // Recent runs, their latest record steps and mirrored names for the live feed (bounded, read-only).
  let liveReader=null;
  async function liveActivity(scope,options){liveReader||=require('./business-agent-live').createLiveActivityReader({models,now});return liveReader(scope,options);}
  async function ownedRuns(scope,agentId){return models.Runs.find({...scope,'agentAuthority.agentId':agentId,status:{$nin:['verified','retired','stopped']}}).select('_id status').limit(100).maxTimeMS(3000).lean();}
  async function run(scope,id){return models.Runs.findOne({_id:id,...scope}).select('_id planHash status createdBy agentAuthority fromDate throughDate recordCount executionRevision activityBatch.day activityBatch.decisionKey activityBatch.activities.type').maxTimeMS(3000).lean();}
  const reviewControlReceipt=(row,key)=>Events.findOne({_id:hash({agentId:String(row._id),kind:'control',key}).slice(0,24),agentId:String(row._id),...scopeOf(row),'data.command':'run-now'}).maxTimeMS(3000).lean();
  const reviewRequestOutcome=(row,request)=>Events.findOne({agentId:String(row._id),...scopeOf(row),'data.passId':request.passId,...(request.attemptId?{'data.attemptId':request.attemptId}:{}),'data.outcome':{$in:require('./business-review-request').TERMINAL}}).sort({at:-1}).maxTimeMS(3000).lean();
  return {models,get,setup,control,reviewControlReceipt,reviewRequestOutcome,business,workFacts,todayActivity,proofCounts,forgetToday,unfinishedRuns,dueObligations,events,decisions,decision,latestDailyPlan,capabilityRequests,writeDecisions,latestScorecard,event,recoverReviews,due,claim,current,update,release,progress,run,ownedRuns,liveActivity,transcripts,scopeOf};
}
module.exports={createBusinessAgentStore,loadModels,scopeOf,publicEvent};
