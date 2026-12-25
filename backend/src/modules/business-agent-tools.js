'use strict';
const { hash, shift, date } = require('./business-calendar');
const { businessDate } = require('./business-activity-preview');
const { fail, ID } = require('./business-agent-policy');
const { ownsAgentWork } = require('./business-agent-authority');
const READ_NAMES = Object.freeze(['lookupCustomer','lookupInvoice','searchEntities','getEntityDetail','getTransactionChain','runReport']);
const SPECIALIST_TYPES = Object.freeze({receivables:['Customer','Invoice','Payment','CreditMemo','Deposit','Estimate'],payables:['Vendor','Bill','BillPayment','VendorCredit','Purchase','PurchaseOrder'],inventory:['Item','PurchaseOrder','Bill','SalesReceipt','Invoice']});
const schema=(properties={},required=[])=>({type:'object',properties,required,additionalProperties:false});
const text={type:'string'}, id={type:'string',pattern:'^[a-f0-9]{24}$'}, digest={type:'string',pattern:'^[a-f0-9]{64}$'};
// The accountant's record lookups answer from the synced copy when it is current (business-local-reads.js);
// reports stay live. The same notes appear in the owner-facing tool list.
const LOCAL_NOTE=' For you this answers from the app’s synced copy (no QuickBooks request) whenever the record type is synchronized and current, and reads QuickBooks live otherwise; result.source says which answered.';
const READ_NOTES=Object.freeze({lookupCustomer:LOCAL_NOTE,lookupInvoice:LOCAL_NOTE,searchEntities:LOCAL_NOTE,getEntityDetail:LOCAL_NOTE,getTransactionChain:LOCAL_NOTE,runReport:' Reports are computed live by QuickBooks and use metered requests: compute totals, aging, sales breakdowns and balances with queryCompanyData first, and run a report only when QuickBooks’ own report figures are needed.'});
function accountantReadDefinitions(native){return native.toolDefinitions.filter(tool=>READ_NAMES.includes(tool.name)).map(tool=>({...tool,description:tool.description+(READ_NOTES[tool.name]||'')}));}
const QUERY_OPS=require('./business-company-query').OPS, QUERY_VALUE={type:['string','number','boolean','null']};
const EXTRA_TOOLS = Object.freeze([
  ...require('./banking-accountant-tools').DEFINITIONS,
  {name:'findBusinessOperation',description:'Find original fixed and general operations by exact decisionKey within your authenticated company and agent ownership, including retired unsent previews. Returns retained choices and effects; never grants execution authority or changes retry identities.',input_schema:schema({decisionKey:text},['decisionKey'])},
  {name:'getCoverageSituations',description:'Read measured current QBO situations from the synchronized company copy. Unknown observations are not gaps. Plan deliberate eligible situations using governed tools.',input_schema:schema({offset:{type:'integer',minimum:0,maximum:2000},limit:{type:'integer',minimum:1,maximum:40}})},
  {name:'getWeeklyCoverage',description:'Read seven-day record, lifecycle, class and location breadth; plan reachable missing situations without padding volume.',input_schema:schema({offset:{type:'integer',minimum:0,maximum:2000},limit:{type:'integer',minimum:1,maximum:40}})},
  {name:'getCloseChecklist',description:'Read monthly close checks, retained evidence and explicit manual status. Calendar verification does not prove reconciliation, tax filing or closing-date protection.',input_schema:schema({period:{type:'string',pattern:'^20[0-9]{2}-(0[1-9]|1[0-2])$'}},['period'])},
  {name:'recordCloseChecklistEvidence',description:'Attach intact retained evidence, review, exception or reopening to a monthly check. Manual owner attestations cannot be made by this tool. Read getCloseChecklist for contextHash and current revision first.',input_schema:schema({period:text,contextHash:digest,accountId:{type:['string','null']},checkKey:text,expectedRevision:{type:'integer',minimum:0,maximum:9999},requestKey:text,note:text,disposition:{type:'string',enum:['evidence','review','exception','reopen']},evidenceReferences:{type:'array',items:schema({kind:{type:'string',enum:['operation-evidence','business-baseline','business-event']},id,hash:digest},['kind','id','hash'])}},['period','contextHash','accountId','checkKey','expectedRevision','requestKey','note','disposition','evidenceReferences'])},
  {name:'reviewCapability',description:'Append a current build-list status: open, in-progress, resolved with evidence, or reopened. Record code availability separately from verified QBO outcomes. Recheck before carrying a blocking belief into later work.',input_schema:schema({key:text,status:{type:'string',enum:['open','in-progress','resolved','reopened']},remainingGap:text,evidence:{type:'array',items:text},availableTools:{type:'array',items:text},outcomeVerified:{type:'boolean'}},['key','status','evidence'])},

  {name:'getBusinessDecision',description:'Read the full retained evidence of one exact decision: an owner question with its answer, or your own recorded management decision. Another id (an operation, plan or build request) is refused with the tool that reads it.',input_schema:schema({decisionId:id},['decisionId'])},
  {name:'getBusinessState',description:'Inspect current synchronization, published policy, retained work, accounting checks, owner decisions and blockers before acting. today shows the day’s activity target (about 220 records a day, every day, spread through the day), what QuickBooks already received, work in progress, how far today is behind schedule, the daily ceiling, the rolling hourly limit and the due batch (dueSlot); calendarClose names the next period to close; unfinishedOperations lists your approved work that must finish first; dueObligations counts adopted invoices and bills now due. The usage field shows token totals, estimated API spend (USD), monthly owner caps and ChatGPT plan-limit/reset status. Usage is read-only; only the owner can change limits.',input_schema:schema()},
  {name:'getBusinessWork',description:'Read the complete business work list: what you (the accountant) own, what is blocked and why, which QuickBooks features still need to be used, and the few items only the owner can do. Treat accountant-owned items as your responsibility.',input_schema:schema()},
  {name:'queryCompanyData',description:'Search and analyse the app\u2019s synced copy of the whole company (every mirrored record type with all fields of the original QuickBooks record) without any QuickBooks request. Use it to find records by any field and for analysis, ahead of runReport: sales by customer or month, margins, receivables and payables aging, items sold and stock, who pays late, which customers, suppliers, classes, locations or features are unused. The record lookups (searchEntities, getEntityDetail, lookupCustomer, lookupInvoice, getTransactionChain) answer from the same copy and read QuickBooks live only for a type whose sync is not current. Fields are QuickBooks JSON paths such as TotalAmt, Balance, TxnDate, DueDate, DocNumber, CustomerRef.value, CustomerRef.name, VendorRef.name, MetaData.CreateTime, Line.Amount, Line.DetailType, Line.SalesItemLineDetail.ItemRef.name, Line.SalesItemLineDetail.Qty, Line.SalesItemLineDetail.ClassRef.name; arrays match element by element. Derived fields: _entity (record type), _ageDays (asOf minus TxnDate), _paidDate, _daysToPay (paid invoices or bills: last payment date minus TxnDate) and _daysLate (days past DueDate when paid, or at asOf while open). where: every condition must match ({field, op, value}; in and nin take values; contains and startsWith ignore case; exists takes true or false; {anyOf:[conditions]} for one level of OR); dates compare as YYYY-MM-DD text. mode find: fields (default a compact summary; ["*"] whole records), sort, limit up to 200; returns total and nextCursor (repeat the same query with cursor for the next page). mode aggregate: groupBy up to three fields, each optionally with period (day, week, month, quarter, year) or bucket aging (days past that date at asOf: current, 1-30, 31-60, 61-90, over-90); metrics count, sum, avg, min, max or countDistinct of a field; unwind "Line" makes each line its own row (quantities and amounts by item or class); sort by a key name such as "TxnDate:month" or a metric name such as "sum:TotalAmt". mode links: follows LinkedTxn both ways (estimate, invoice, payment, deposit; purchase order, bill, bill payment) from ids (one entity type) or where, up to depth 3. Every result states the sync freshness of each record type it read; results are bounded to about 30KB.',input_schema:schema({mode:{type:'string',enum:['find','aggregate','links']},entities:{type:'array',items:{type:'string',enum:[...require('./business-agent-sync').ENTITIES]}},where:{type:'array',items:schema({field:text,op:{type:'string',enum:[...QUERY_OPS]},value:QUERY_VALUE,values:{type:'array',items:QUERY_VALUE},anyOf:{type:'array',items:schema({field:text,op:{type:'string',enum:[...QUERY_OPS]},value:QUERY_VALUE,values:{type:'array',items:QUERY_VALUE}},['field','op'])}})},unwind:text,asOf:{type:'string',pattern:'^\d{4}-\d{2}-\d{2}$'},fields:{type:'array',items:text},sort:{type:'array',items:schema({field:text,direction:{type:'string',enum:['asc','desc']}},['field'])},limit:{type:'integer',minimum:1,maximum:200},cursor:text,groupBy:{type:'array',items:schema({field:text,period:{type:'string',enum:['day','week','month','quarter','year']},bucket:{type:'string',enum:['aging']}},['field'])},metrics:{type:'array',items:schema({op:{type:'string',enum:['count','sum','avg','min','max','countDistinct']},field:text},['op'])},ids:{type:'array',items:text},depth:{type:'integer',minimum:1,maximum:3}},['mode','entities'])},
  {name:'getObligations',description:'Read currently mirrored unpaid invoices or bills with dates and amounts. Results are explicitly provisional when source synchronization is incomplete.',input_schema:schema({area:{type:'string',enum:['receivables','payables']},overdueOnly:{type:'boolean'},limit:{type:'integer',minimum:1,maximum:50}},['area'])},
  {name:'inspectBlocker',description:'Explain why an operation is blocked or needs-check, using only saved evidence: recorded error and diagnostic, stopped/deferred steps, approved reference bindings versus synced definitions and retained live observations, TaxCode/TaxRate field differences, and saved record/version mismatches. Missing approved field values are explicitly unavailable. No QuickBooks requests or writes. Use the exact cause in requestCapability.',input_schema:schema({operationId:id},['operationId'])},
  {name:'inspectBusinessOperation',description:'Read the immutable saved accounting plan and its retained verification/recovery state.',input_schema:schema({operationId:id,offset:{type:'integer',minimum:0,maximum:1000}},['operationId'])},
  {name:'getBusinessActivityChoices',description:'Read receivablePurchaseOrders (wholly unreceived managed or adopted purchase orders, with original line quantities and costs) and currently observed customer, service and non-stock supplier roles available for additional business activity, plus open invoices and bills from the adopted import history (adoptedInvoices, adoptedBills) that collect-adopted-invoice and pay-adopted-bill may settle, ownOpenInvoices and ownOpenBills (your own open invoices and bills on terms from earlier days, with dueDate, termsDays, balanceCents and eligible or a reason), ownOpenEstimates (your own open sent estimates with hours and unitPriceCents), and correctableRecords: your own recent invoices, sales receipts, bills and journal entries, each with eligible true (kind, totalCents, original tax percent) or a reason it cannot be corrected. Use the returned role keys and targets, not guessed names or raw QBO IDs.',input_schema:schema()},
  {name:'prepareBusinessActivity',description:'Prepare additional same-day business activity from explicit choices, independently of the monthly template. For settled-service-sale with an added-item key, incomeRole and unit are REQUIRED: copy both exact values from that item in getBusinessActivityChoices.addedItems. Keep the same decisionKey when correcting missing fields; do not repeat a completed fallback or change the key to bypass retained work. Earlier open days remain unverified and close separately. While a close holds the calendar slot, use manageQboRecord for independent records dated today. add-customer and add-supplier create a new party (name, optional email and phone); add-item creates a service item (name, incomeRole, unit, unitPriceCents). Names must be unused in QuickBooks. Put additions in their own batch containing only add-customer, add-supplier and add-item activities. A new role (added-customer-…, added-supplier-…, added-item-…) is listed by getBusinessActivityChoices and usable only in a LATER batch, after the batch that created it verified: added customers and items in settled-service-sale (an added item sale also gives that item incomeRole and unit), added suppliers in paid-operating-expense. getBusinessActivityChoices also lists unusableAddedRecords with the reason each cannot be used; never retry or reuse their names. Each settled-service-sale is immediately collected/deposited and each paid-operating-expense immediately paid. To run the business over time instead (open receivables and payables, aging, late and partial payments): invoice-on-terms bills a published service and leaves the invoice open (customerKey, itemKey, quantity, unitPriceCents, termsDays 7, 15, 30, 45 or 60; a field-service hour also records its estimate and time); bill-on-terms records an operating bill left open until due (vendorKey, category, amountCents before tax, termsDays). On a later day, collect-own-invoice records a customer payment against one of your own ownOpenInvoices (invoiceId, customerKey, amountCents up to balanceCents; a partial payment leaves the rest open), then deposits it; pay-own-bill pays one of your ownOpenBills from the operating bank (billId, vendorKey, amountCents up to balanceCents). Send only those fields; the server derives the original record. Vary timing realistically: many customers pay near the due date, some early, some late, some in instalments. send-estimate quotes field-service hours to a field customer (customerKey, quantity in hours, unitPriceCents); it stays open until accepted. convert-own-estimate requires estimateConversion.apiWritable from getBusinessActivityChoices; with Progress Invoicing on or unknown, retain the native conversion task and requestCapability with key general-native-estimate-conversion instead of preparing an API attempt. When supported, it turns one of your ownOpenEstimates into today’s time entry and an invoice on terms at the quoted hours and price (estimateId, customerKey, termsDays). order-stock raises a purchase order for one to five workshop stock items from a stock supplier (vendorKey stock-supplier-1 to 3, lines of itemKey workshop-stock-1 to 5, quantity up to 500, unitPriceCents before tax); it posts nothing and from tomorrow can be received with receive-purchase-order. paid-cash-expense records an operating expense paid directly from the operating bank (vendorKey, category, amountCents before tax); supplier-credit records a credit from an operating supplier that reduces what the business owes (vendorKey, category, amountCents before tax), e.g. a credit note for overbilling or a returned service. No money comes back; use it only for a genuine supplier credit note and keep credits proportionate to what that supplier bills. It can also collect an open invoice or pay an open bill from the adopted import history (collect-adopted-invoice with invoiceId, customerKey, amountCents up to the open balance, then deposited; pay-adopted-bill with billId, vendorKey, amountCents from the operating bank), using only obligations listed by getBusinessActivityChoices. customer-credit records an open credit memo for a published service customer (customerKey, itemKey, quantity, unitPriceCents before tax; it is not applied to any invoice); customer-refund pays a published service customer back from the operating bank (same fields). bank-transfer moves amountCents between two published bank roles (fromKey, toKey); getBusinessActivityChoices says when fewer than two exist. journal-entry posts two to four balanced lines (lines: accountKey, postingType Debit or Credit, amountCents) between the published income and operating-expense roles only (no bank line); use it only for genuine reclassifications or corrections. receive-purchase-order creates an unpaid inventory Bill dated today linked to a wholly unreceived PO from receivablePurchaseOrders. Copy purchaseOrderId, vendorKey, source (kind, logicalKey, txnDate), and lines (lineId, itemKey, quantity, unitPriceCents) exactly; omit display fields docNumber and remainingQuantity. Receive the full order only; partial receipts are unavailable. correct-own-record reverses one of YOUR OWN earlier records that correctableRecords lists as eligible: send only type, target (entity, qboId) and purpose (the reason for the correction); the server derives the party, lines, accounts and tax from the original. A wholly unpaid service invoice gets a full credit memo dated today applied to it by a zero-funds payment; a fully collected service sale gets a refund from the operating bank; a wholly unpaid operating bill gets a full supplier credit applied to it by a zero-funds bill payment; a journal entry gets its exact reverse. The original tax rate is repeated (for example 15 percent for a sale before April 2025). Each record can be corrected once and the original is never edited; use it only to undo a genuine mistake, not to make room for new activity. Use only genuine modeled business needs, vary activity thoughtfully, and retain one decisionKey across retries. No QBO record is created during preparation.',input_schema:schema({decisionKey:text,purpose:text,activities:{type:'array',minItems:1,maxItems:12,items:schema({type:{type:'string',enum:['settled-service-sale','paid-operating-expense','paid-cash-expense','supplier-credit','collect-adopted-invoice','pay-adopted-bill','customer-credit','customer-refund','bank-transfer','journal-entry','receive-purchase-order','add-customer','add-supplier','add-item','correct-own-record','invoice-on-terms','collect-own-invoice','bill-on-terms','pay-own-bill','send-estimate','convert-own-estimate','order-stock']},termsDays:{type:'integer',enum:[7,15,30,45,60]},estimateId:{type:'string',pattern:'^[0-9]{1,30}$'},target:schema({entity:{type:'string',enum:['Invoice','SalesReceipt','Bill','JournalEntry']},qboId:{type:'string',pattern:'^[0-9]{1,30}$'}},['entity','qboId']),name:{type:'string',pattern:"^[A-Za-z0-9][A-Za-z0-9 &.,'()-]{1,79}$"},email:{type:'string'},phone:{type:'string'},incomeRole:{type:'string',enum:['serviceIncome','careIncome','supplyIncome'],description:'Required for add-item and for settled-service-sale when itemKey is added-item-…. For an existing added item, copy its exact incomeRole from getBusinessActivityChoices.addedItems; do not choose a new account role.'},unit:{type:'string',enum:['hours','month','each'],description:'Required for add-item and for settled-service-sale when itemKey is added-item-…. For an existing added item, copy its exact unit from getBusinessActivityChoices.addedItems.'},purchaseOrderId:{type:'string',pattern:'^[0-9]{1,30}$'},source:schema({kind:{type:'string',enum:['managed','adopted']},logicalKey:digest,txnDate:text},['kind','logicalKey','txnDate']),fromKey:text,toKey:text,lines:{type:'array',items:schema({lineId:text,itemKey:text,quantity:{type:'integer',minimum:1,maximum:1000000},unitPriceCents:{type:'integer',minimum:1,maximum:100000},accountKey:{type:'string',enum:['serviceIncome','supplyIncome','careIncome','operatingExpense']},postingType:{type:'string',enum:['Debit','Credit']},amountCents:{type:'integer',minimum:1,maximum:1000000}})},invoiceId:{type:'string',pattern:'^[0-9]{1,30}$'},billId:{type:'string',pattern:'^[0-9]{1,30}$'},purpose:text,customerKey:text,itemKey:{type:'string',pattern:'^(field-service-hour|care-plan-[1-3]|added-item-[a-f0-9]{12})$',description:'An added-item key in settled-service-sale also requires incomeRole and unit from that exact getBusinessActivityChoices.addedItems entry.'},quantity:{type:'integer',minimum:1,maximum:8},unitPriceCents:{type:'integer',minimum:1,maximum:100000},vendorKey:text,category:{type:'string',enum:['premises','utilities','software']},amountCents:{type:'integer',minimum:1,maximum:5000000}},['type','purpose'])}},['decisionKey','purpose','activities'])},
  {name:'closeMonth',description:'Close one ended month (monthly close; there is no daily close). Do it once, after the month’s bank reconciliation and HST work, in month order. Open checklist items are recorded as exceptions. Reads one month-end Trial Balance; afterwards records dated in that month cannot be created or changed.',input_schema:schema({month:{type:'string',pattern:'^20[0-9]{2}-(0[1-9]|1[0-2])$'},reason:text},['month','reason'])},
  {name:'reopenMonth',description:'Reopen the latest closed month when a genuine late item dated in it (for example a bank event) must still be recorded. Record why; close it again with closeMonth afterwards.',input_schema:schema({month:{type:'string',pattern:'^20[0-9]{2}-(0[1-9]|1[0-2])$'},reason:text},['month','reason'])},
  {name:'executeBusinessPeriod',description:'Approve and queue the exact retained accounting plan covered by the current standing owner authority. Every write retains its native accounting checks, receipts and current pause gate.',input_schema:schema({operationId:id,planHash:digest,reason:text},['operationId','planHash','reason'])},
  {name:'resumeBusinessOperation',description:'Review and resume the exact stopped operation belonging to this agent grant, preserving original saved records, then queue its continuation under standing authority.',input_schema:schema({operationId:id,planHash:digest,reason:text},['operationId','planHash','reason'])},
  {name:'recordBusinessDecision',description:'Retain a business-management decision and its evidence, or ask the owner for a factual/policy decision that cannot be made under current authority. Never repeatedly ask for an already answered decision.',input_schema:schema({issueKey:{type:'string',pattern:'^[a-z0-9][a-z0-9-]{2,79}$'},title:text,detail:text,requiresOwner:{type:'boolean'},area:{type:'string',enum:['business','accounting','receivables','payables','inventory','troubleshooting']}},['issueKey','title','detail','requiresOwner','area'])},
  {name:'rememberBusinessContext',description:'Save a concise operating handoff for the next pass: decisions, unfinished obligations and the next safe action. It cannot replace original QBO evidence.',input_schema:schema({memory:text},['memory'])},
  {name:'getManagementReview',description:'Read the daily management review at any time: today’s saved plan (todaysPlan), the measures from the local company copy (parties, aging, month-to-date sales and expenses, yesterday’s and today’s volume, stock, support scenarios), coverage gaps, recent problems, owner answers, the responsibility-to-tool map and the open build requests with their keys. Use it before requestCapability so a gap reuses its existing key, and in slices to re-read the plan. Reads no QuickBooks data.',input_schema:schema()},
  {name:'recordDailyPlan',description:'Once per business day, in the management review: record today’s plan. findings: what you found against each requirement (R01 support usefulness and feature coverage, R02 volume and growth, R04 management and advice, R05 tools, R06 owner direction, R11 explanation). changes: what today’s slices will do differently (add customers, suppliers or items, steer the mix toward unused features, schedule a support scenario). ownerNote: a short plain note for the owner. Later reviews today follow context.todaysPlan.',input_schema:schema({findings:{type:'array',items:schema({requirement:{type:'string',enum:['R01','R02','R04','R05','R06','R11']},status:{type:'string',enum:['on-track','attention','gap']},finding:text},['requirement','status','finding'])},changes:{type:'array',items:schema({area:{type:'string',enum:['customers','suppliers','items','sales-mix','scenario','collections','payables','stock','close','other']},change:text,count:{type:'integer',minimum:1,maximum:500}},['area','change'])},ownerNote:text},['findings','changes','ownerNote'])},
  {name:'requestCapability',description:'Add a gap that no supplied tool can close to the build list (never ask the owner). One request per gap: reuse the same key for the same gap (context.management.capabilityRequests lists open ones). missing: the tool or workflow; feature: the QuickBooks feature or report it would cover; why: why it matters to the business or to support use.',input_schema:schema({key:{type:'string',pattern:'^[a-z0-9][a-z0-9-]{2,79}$'},requirement:{type:'string',enum:['R01','R02','R04','R05','R06','R11']},missing:text,feature:text,why:text,priority:{type:'string',enum:['high','medium','low']}},['key','requirement','missing','feature','why','priority'])},
  {name:'repairEstimateConversion',description:'Repair the missing Estimate link on one already-saved, unpaid, single-line CAD Invoice from your original general write. Supply original operationId and ref from inspectBlocker. The server authenticates both creation receipts, reserves the company writer and coordinated native browser, retains one native attempt, verifies reciprocal closure and unchanged accounting, then reconciles the original saved work. Unknown outcomes stay held and are never replayed. No replacement invoice or settings change. New native invoice creation remains unavailable.',input_schema:schema({operationId:id,ref:{type:'string',pattern:'^[a-z][a-z0-9-]{0,39}$'}},['operationId','ref'])},
  {name:'getQboEntitySchema',description:'Read how to write one QuickBooks record type with manageQboRecord: operations allowed, required, optional and read-only fields, line types, link rules, posting notes and Canadian tax rules (TaxExcluded, published tax code ids). No QuickBooks request is made. Read it before composing an unfamiliar payload.',input_schema:schema({entity:{type:'string',pattern:'^[A-Za-z]{2,40}$'}},['entity'])},
  {name:'manageQboRecord',description:'Run the business like a real one by writing QuickBooks records directly (general governed writes): invoices on terms, partial and late payments, estimate conversion only when getQboEntitySchema confirms current API support, bills and bill payments, credits and their applications, refunds, grouped bank deposits of undeposited payments, transfers, journal entries, time entries for billing, customers, suppliers, employees, service and non-inventory items, accounts, classes, locations, terms, payment methods and notes. Send decisionKey (one per decision, reused only for retries of the same content), purpose, and operations: each { ref, op: create|update|void|delete, entity, id (QuickBooks id, for update/void/delete), payload (QuickBooks fields; for update only the fields that change), reason (required when changing a record you did not create) }. Use QuickBooks ids from the synced company copy (queryCompanyData) or { "$ref": "<earlier ref>" } for a record created earlier in the same call. Date new records today. Do not send Id, SyncToken, totals, balances or tax amounts: QuickBooks computes tax from each line TaxCodeRef. Inventory transaction creates are available only when the server enables GENERAL_WRITE_INVENTORY_ENABLED and that entity flag, with accepted FIFO opening and complete current-day stock copy. Invoice, SalesReceipt, Bill and Purchase can move stock; Bill lines can partially receive an exact PurchaseOrder line. CreditMemo/RefundReceipt restore stock and VendorCredit returns stock to suppliers when their inventory flags are enabled; returns require homogeneous accepted cost layers and native return-cost proof. Mixed-cost returns, adjustments, Item stock edits and historical stock changes remain held. Ambiguous costs and negative stock are refused. Accepted general stock lines join the normal period proof and closing FIFO carry; native ledger and stock checks still gate calendar advancement. Every operation is checked before anything is sent; problems come back per ref so you can correct and resend. Changes to verified history are held until downstream accounting and the opening baseline can be re-proved. Use getQboEntitySchema for field rules.',input_schema:schema({decisionKey:{type:'string',pattern:'^[a-zA-Z0-9_-]{8,100}$'},purpose:text,operations:{type:'array',minItems:1,maxItems:60,items:schema({ref:{type:'string',pattern:'^[a-z][a-z0-9-]{0,39}$'},op:{type:'string',enum:['create','update','void','delete']},entity:{type:'string',enum:['Invoice','Estimate','SalesReceipt','CreditMemo','RefundReceipt','Payment','Deposit','Bill','BillPayment','VendorCredit','Purchase','PurchaseOrder','Transfer','JournalEntry','TimeActivity','Customer','Vendor','Employee','Item','Account','Class','Department','Term','PaymentMethod','Attachable','Preferences']},id:{type:'string',pattern:'^[0-9]{1,30}$'},payload:{type:'object',additionalProperties:true},reason:text},['ref','op','entity'])}},['decisionKey','purpose','operations'])},
  {name:'linkReproductionCase',description:'Attach an existing company-scoped troubleshooting case to this business-management activity. Does not start or mutate a case.',input_schema:schema({sessionId:id,reason:text},['sessionId','reason'])},
]);
// The advertised model schema is also enforced here; unknown nested keys fail closed.
function validateArguments(value,definition,path='input') {
  if(definition.enum&&!definition.enum.includes(value))fail(path+' is outside the supported choices.',400);
  // A list of primitive types (queryCompanyData values) validates against the value's own type.
  if(Array.isArray(definition.type)){const kind=value===null?'null':typeof value==='number'?'number':typeof value;if(!definition.type.includes(kind))fail(path+' must be '+definition.type.join(', ')+'.',400);if(kind==='null')return;return validateArguments(value,{...definition,type:kind},path);}
  switch(definition.type){
    case 'object':
      if(!value||Object.getPrototypeOf(value)!==Object.prototype)fail(path+' must be an object.',400);
      // A free-form QuickBooks payload (manageQboRecord): bounded here, checked field by field by its guards.
      if(definition.additionalProperties===true){if(Buffer.byteLength(JSON.stringify(value))>65536)fail(path+' is larger than 64 KiB.',400);break;}
      if(Object.keys(value).some(key=>!Object.hasOwn(definition.properties||{},key)))fail(path+' contains an unsupported field.',400);
      for(const key of definition.required||[])if(!Object.hasOwn(value,key))fail(path+'.'+key+' is required.',400);
      for(const [key,item] of Object.entries(value))validateArguments(item,definition.properties[key],path+'.'+key);break;
    case 'string': if(typeof value!=='string'||value.length>6000||(definition.pattern&&!new RegExp(definition.pattern).test(value)))fail(path+' must be supported bounded text.',400);break;
    case 'integer': if(!Number.isSafeInteger(value))fail(path+' must be a whole number.',400); // falls through
    case 'number': if(typeof value!=='number'||!Number.isFinite(value)||(definition.minimum!==undefined&&value<definition.minimum)||(definition.maximum!==undefined&&value>definition.maximum))fail(path+' is outside the supported numeric range.',400);break;
    case 'boolean':if(typeof value!=='boolean')fail(path+' must be true or false.',400);break;
    case 'array':if(!Array.isArray(value)||value.length>100)fail(path+' must be a bounded list.',400);value.forEach(item=>validateArguments(item,definition.items,path+'[]'));break;
    default:fail(path+' has no supported contract.',400);
  }
}
function operationAllowed(run,row) {return Boolean(run&&String(run.createdBy)===String(row.ownerId)&&ownsAgentWork(run.agentAuthority,row));}
// Same-day activity limits (continuous-business plan v2 §3c). todayFor({fresh}) returns today's counted
// activity (business-agent-cadence.summarizeToday) or {unavailable:true}; without it no limit applies.
// Limits apply only to discretionary slices: obligations (adopted collections and payments,
// receiving, corrections, list additions) and recovery of existing work are never limited.
function todayLimit(today){
  if(today.unavailable)fail('Today’s activity count could not be read, so no same-day batch was started. The next review continues.');
  if(!today.target)fail('No same-day activity is planned for '+today.label+', so no batch was prepared. Standing work continues.');
  if(today.ceilingReached)fail('Today’s activity ceiling of '+today.ceiling+' records is reached ('+today.saved+' in QuickBooks, '+today.reserved+' in progress). Same-day activity resumes tomorrow.');
}
function createBusinessAgentTools({row,role='accountant',passId,attemptId=null,scope,store,access,user,guard,persistMemory,signal,now=()=>Date.now(),governanceFor,execution,readTools,clientFor,linkCase,coverageFor=()=>null,usageFor=async()=>({unavailable:true}),todayFor=null,lease=null,requestsFor=null,managementFor=null}={}) {
  const cadence=require('./business-agent-cadence');
  // Server-issued identities connect decisions to measured review usage; repeated events keep their original link.
  const event=(target,kind,title,detail,data,...rest)=>store.event(target,kind,title,detail,{...data,passId,...(attemptId?{attemptId}:{})},...rest);
  const businessWithErrors=async()=>{const business=await store.business(scope);try{return {...business,errorBlockers:(await require('./business-error-detail').businessBlockersFor({models:store.models,scope,now:now()})).blockers};}catch{return {...business,diagnosticsUnavailable:true};}};
  const native=readTools||require('./ai-tools');
  const forgetToday=()=>{if(typeof store?.forgetToday==='function')store.forgetToday();};
  // Unfinished operations of this accountant and owner, whether or not they hold the calendar slot. While one exists
  // no new period or batch is prepared or approved: it is recovered first, so a calendar close never
  // passes a date an approved plan still targets.
  // lease ({ token, now }) is fenced inside the governed prepare and approval transactions.
  const governed=origin=>governanceFor(origin,origin?lease:null);
  async function unfinished(){
    if(typeof store?.unfinishedRuns!=='function'||!row.grant)return [];
    return (await store.unfinishedRuns(scope,String(row._id),{ownerId:String(row.ownerId)})).filter(run=>ownsAgentWork(run.agentAuthority,row));
  }
  // Only work that can be continued, or that saved records outside the calendar slot, blocks new work.
  // Unsent work outside the slot is retired by the worker through the governed retirement.
  // Enforced daily QuickBooks request budget for new discretionary slices only (read fresh from the meter).
  async function requireRequestBudget(){
    if(typeof requestsFor!=='function')return;
    const budget=cadence.requestBudget(await requestsFor().catch(()=>null));
    if(budget.reached){const reason=cadence.requestBudgetReason(budget);fail(reason.charAt(0).toUpperCase()+reason.slice(1)+'. No new same-day sales or expenses were started.');}
  }
  async function requireNoUnfinished(except=null,{allowGeneral=false}={}){
    const open=(await unfinished()).filter(run=>run.operationId!==except&&run.disposition!=='unsent'&&(!allowGeneral||run.contract!=='general-write-v1'));
    if(open.length)fail(open[0].disposition==='stranded'?'Your operation '+open[0].operationId+' ('+open[0].status+(open[0].day?', '+open[0].day:'')+') stopped outside the calendar after saving records. It must be continued before new periods or batches; that recovery capability is not available yet, so record it and continue independent work.':'Finish your unfinished operation '+open[0].operationId+' ('+open[0].status+(open[0].day?', '+open[0].day:'')+') first with resumeBusinessOperation; new periods and batches wait until it is done.');
  }
  // Calendar periods and specialized batches retain their immutable calendar fence. General
  // batches can prepare independently; the transport checks exact resource conflicts (Job D).
  async function requireActivityCapacity(business,decisionKey=null,except=null){
    const open=(await unfinished()).filter(run=>run.disposition!=='unsent');
    const own=run=>ownsAgentWork(run?.agentAuthority,row);
    const retained=business.currentOperation;
    const scopedHold=(!retained||own(retained))&&(retained||open.length);
    const blocker=(business.blockers||[]).find(item=>!scopedHold||!['current-operation','uncertain-write'].includes(item.code));
    if(blocker)fail(blocker.detail||blocker.title||'Company activity is held.');
    if(retained&&!own(retained))fail('Another authorization owns the current operation.');
    const today=typeof todayFor==='function'?await todayFor({fresh:true}):null;
    if(today?.unavailable)fail('Today’s activity count could not be read, so no new batch was prepared.');
    const reuse=except||(today?.open||[]).find(run=>run.decisionKey===decisionKey)?.operationId;
    const ids=new Set([...open.map(run=>run.operationId),...(today?.open||[]).map(run=>run.operationId),...(retained?[retained.operationId]:[])]);
    if(reuse)ids.delete(reuse);
    if(Math.max(ids.size,(Number(today?.inFlight)||0)-(reuse&&today?.open?.some(run=>run.operationId===reuse)?1:0))>=cadence.MAX_IN_FLIGHT)fail('Three operations are already prepared, queued or executing. Continue an existing operation before preparing another.');
    return today;
  }
  const definitions=[...accountantReadDefinitions(native),...EXTRA_TOOLS.filter(tool=>role==='accountant'||!['publishCurrentBankFeed','publishCumulativeBankFeed','issueDueBankStatements','configureBankOriginPolicy','processBankOriginDue','addBankOriginAdvice','bookBankOriginEvent','repairEstimateConversion','getBusinessActivityChoices','prepareBusinessActivity','prepareBusinessPeriod','closeMonth','reopenMonth','executeBusinessPeriod','resumeBusinessOperation','recordDailyPlan','requestCapability','manageQboRecord','reviewCapability','recordCloseChecklistEvidence','prepareBankingPackage','retryBankInstructions','settleBankInstructions'].includes(tool.name))].map(tool=>({...tool,input_schema:{...tool.input_schema}}));
  for(const tool of definitions)if(require('./business-agent-accountability').WRITE_TOOLS.has(tool.name)){tool.description+=' Include decision.goal and decision.planItem to connect this write to your business objective and exact daily-plan change; use an explicit independent-work item when unplanned.';tool.input_schema={...tool.input_schema,properties:{...tool.input_schema.properties,decision:schema({goal:text,planItem:text},['goal','planItem'])}};}
  const byName=new Map(definitions.map(tool=>[tool.name,tool]));const clients=new Map();let calls=0,readAttempts=0,local=null;
  const localReads=()=>local||(local=require('./business-local-reads').createLocalReads({Records:store.models.Records,scope,freshness:()=>require('./business-agent-service').publicSync(row,now())}));
  async function readClient(reportsOnly=false){
    if(reportsOnly)await access.authorize(scope,'reports.observe',{signal});
    if(clients.has(reportsOnly))return clients.get(reportsOnly);
    const client=await (clientFor?clientFor({reportsOnly}):access.resolveClient(scope,{signal,reportsOnly}));
    const control={signal,beforeAttempt:async()=>{await guard();if(reportsOnly)await access.authorize(scope,'reports.observe',{signal});if(++readAttempts>48)fail('This business review used its read allowance; its next pass will continue.');},onFailure:()=>{}};
    const qbo={query:async query=>{await guard();return client.query(query,control);},read:async(entity,id)=>{await guard();return client.apiCall('GET',entity+'/'+encodeURIComponent(id),undefined,0,0,control);},apiCall:async(method,endpoint)=>{await guard();if(method!=='GET'||typeof endpoint!=='string'||!endpoint.startsWith('reports/'))fail('Only the supported report read is allowed.');return client.apiCall('GET',endpoint,undefined,0,0,control);}};
    clients.set(reportsOnly,qbo);return qbo;
  }
  // Today's plan and the open build-request keys, in every getBusinessState (bounded; a read failure omits them).
  async function managementBrief(){
    const management=require('./business-management-review'),day=cadence.localParts(now()).date;
    try{
      const plan=typeof store?.latestDailyPlan==='function'?await store.latestDailyPlan(row):null,requests=typeof store?.capabilityRequests==='function'?await store.capabilityRequests(row):[];
      return {recentResolutions:management.recentResolutions(requests),todaysPlan:management.planContext(plan,day),openRequests:management.openRequests(requests).slice(0,40).map(item=>({key:item.key,priority:item.priority,requirement:item.requirement,missing:String(item.missing||'').slice(0,120)})),fullReview:'getManagementReview'};
    }catch{return {unavailable:true};}
  }
  async function execute(name,input={}){
    if(++calls>60)fail('This decision pass reached its tool allowance. Saved work continues in the next pass.');
    await guard();const definition=byName.get(name);if(!definition)fail('This role cannot use that business tool.',400);validateArguments(input,definition.input_schema);
    if(role!=='accountant'&&SPECIALIST_TYPES[role]){
      const type=input.type||input.entityType;if(type&&!SPECIALIST_TYPES[role].includes(type))fail('This record type belongs to another specialist responsibility.',403);
      if(name==='getObligations'&&input.area!==role)fail('This obligations queue belongs to another responsibility.',403);
    }
    const bankOnlyPublish=['publishCurrentBankFeed','publishCumulativeBankFeed','issueDueBankStatements'].includes(name);
    let result,writeDecision=null;
    if(require('./business-agent-accountability').WRITE_TOOLS.has(name)){
      await guard(bankOnlyPublish||name==='prepareBusinessActivity'?'authority':true);
      const plan=typeof store.latestDailyPlan==='function'?await store.latestDailyPlan(row):null;
      const operation=input.operationId&&typeof store.run==='function'?await store.run(scope,input.operationId):null;
      const data=require('./business-agent-accountability').decisionData({name,input,plan,operation,day:cadence.localParts(now()).date,passId});
      writeDecision=await event(row,'accountant-write-decision','Accountant write: '+name,data.reason,data,null,hash({passId,name,input}),role);
      input={...input};delete input.decision;
    }
    if(READ_NAMES.includes(name)){
      // Mirrored, current record types answer from the synced copy; otherwise (and for reports) QuickBooks live.
      const answered=name==='runReport'?{live:'reports are computed by QuickBooks'}:store?.models?.Records?await localReads().answer(name,input):{live:'the synced copy is not available in this review'};
      result=answered.result||{...await native.toolHandlers[name](input,{qbo:await readClient(name==='runReport'),userId:String(row.ownerId),realmId:scope.realmId,connection:{_id:scope.connectionId}}),source:{answeredBy:'quickbooks-live',reason:answered.live}};
    }
    else if(name==='findBusinessOperation'){await access.authorize(scope,'operations.read',{signal});result={success:true,data:await require('./business-agent-operation-lookup').findOperations({models:store.models,scope,row,decisionKey:input.decisionKey})};}
    else if(name==='getCoverageSituations'||name==='getWeeklyCoverage'){
      const snapshot=await require('./business-management-review').snapshotFor(scope,{Records:store.models?.Records,nowMs:now(),sources:row.sync?.sources||{}}),value=snapshot?.[name==='getWeeklyCoverage'?'weekly':'situations'],offset=input.offset||0,limit=input.limit||25;
      result=value?{success:true,data:{...value,rows:value.rows.slice(offset,offset+limit),total:value.rows.length,nextOffset:offset+limit<value.rows.length?offset+limit:null}}:{success:false,error:'Current measured coverage is unavailable; do not claim missing or covered situations.'};
    }
    else if(require('./banking-accountant-tools').DEFINITIONS.some(t=>t.name===name)){
      if(['publishCurrentBankFeed','publishCumulativeBankFeed','issueDueBankStatements','configureBankOriginPolicy','processBankOriginDue','addBankOriginAdvice','bookBankOriginEvent','prepareBankingPackage','retryBankInstructions','settleBankInstructions'].includes(name))await guard(bankOnlyPublish?'authority':true);
      const runtime=require('./banking-accountant-tools').createBankingRuntime();
      let context={};if(['publishCurrentBankFeed','publishCumulativeBankFeed','issueDueBankStatements','configureBankOriginPolicy','processBankOriginDue','addBankOriginAdvice','bookBankOriginEvent'].includes(name)){if(role!=='accountant'||!row.grant)fail('Only the authorized head accountant may change bank records or publish current files.');const business=await store.business(scope);context={agentAuthority:{version:1,agentId:String(row._id),grantId:row.grant.id,authorityHash:business.authorityHash,ownerId:String(row.ownerId)}};}result={success:true,data:await runtime.tools.execute(user,name,input,context)};
    }
    else if(name==='getCloseChecklist')result={success:true,data:await governanceFor(null).getCloseChecklist(user,input)};
    else if(name==='recordCloseChecklistEvidence')result={success:true,data:await governanceFor(null).recordCloseChecklistEvidence(user,{...input,attestation:null})};
    else if(name==='reviewCapability'){
      const rows=await store.capabilityRequests(row),helper=require('./business-capability-review'),prior=helper.fold(rows).find(r=>r.key===input.key),value=helper.reviewEvent(input,prior);
      result={success:true,data:await event(row,'capability-review',value.title,value.detail,value.data,null,value.key,role)};
    }
    else if(name==='getBusinessDecision')result={success:true,data:await store.decision(row,input.decisionId)};
    else if(name==='getBusinessWork'){const business=await businessWithErrors();result={success:true,data:require('./business-agent-work').businessWork({usage:await usageFor(),settings:row.settings,agent:{id:String(row._id),ownerId:String(row.ownerId),grant:row.grant||null,lastError:row.lastError||null},business,sync:require('./business-agent-service').publicSync(row,now()),coverage:coverageFor(scope),activityPolicyHash:require('./business-activity-batch').POLICY_HASH})};}
    else if(name==='getBusinessState'){const business=await businessWithErrors();result={success:true,data:{usage:await usageFor(),business,unfinishedOperations:(await unfinished()).filter(run=>run.disposition!=='unsent').map(({agentAuthority,...run})=>run),...(typeof store.dueObligations==='function'?{dueObligations:await store.dueObligations(scope,businessDate(new Date(now())))}:{}),...(typeof todayFor==='function'?{today:await todayFor(),calendarClose:cadence.nextClose(business,businessDate(new Date(now())))}:{}),sync:row.syncView,ownerInstructions:row.settings.instructions,decisions:await store.decisions(row),capabilities:businessAgentCapabilities(),management:await managementBrief()}};}
    else if(name==='getManagementReview'){const value=typeof managementFor==='function'?await managementFor():null;result=value?{success:true,data:value}:{success:false,error:'The management review is unavailable in this review. Use getBusinessState (management) for today’s plan and the open build-request keys.'};}
    else if(name==='queryCompanyData'){
      // The app's synced copy only: no QuickBooks request, company scope applied server side.
      if(!store?.models?.Records)fail('The synced company copy is not available in this review.');
      result=await require('./business-company-query').createCompanyQuery({Records:store.models.Records,scope,now,freshness:()=>require('./business-agent-service').publicSync(row,now()),allowedEntities:SPECIALIST_TYPES[role]||null}).run(input);
    }else if(name==='getObligations'){
      const today=businessDate(new Date(now())),entity=input.area==='receivables'?'Invoice':'Bill';
      const rows=await store.models.Records.find({...scope,entity,deleted:false,'summary.balanceCents':{$gt:0},...(input.overdueOnly?{'summary.dueDate':{$lt:today}}:{})}).select('entity qboId summary lastObservedAt').sort({'summary.dueDate':1,_id:1}).limit(input.limit||20).maxTimeMS(3000).lean();
      const sync=require('./business-agent-service').publicSync(row,now()),source=sync.sources.find(item=>item.entity===entity);
      result={success:true,data:{asOf:source?.lastSuccessAt||null,provisional:sync.status!=='current'||source?.status!=='current',records:rows.map(item=>({entity:item.entity,id:item.qboId,...item.summary,observedAt:item.lastObservedAt})),mayHaveMore:rows.length===(input.limit||20)}};
    }else if(name==='inspectBlocker'){
      await access.authorize(scope,'operations.read',{signal});
      result=await require('./business-blocker-inspection').createBlockerInspection({models:store.models,scope,signal,now})(input.operationId);
    }else if(name==='inspectBusinessOperation'){
      // An identifier that names no saved operation (often a decision or event id) must not
      // read as an unrecoverable plan: say plainly that nothing is waiting under it.
      if(!await store.models.Runs.exists({_id:input.operationId,...scope}).maxTimeMS(3000))result={success:false,notFound:true,error:'No saved accounting operation has this identifier (it may be a decision or event id). Nothing is waiting to be recovered under it. Use getBusinessState: when the calendar has no current operation, continue normally by preparing the next business period.'};
      else result={success:true,data:await governanceFor(null).reviewOperation(user,input.operationId,input.offset||0)};
    }
    else if(name==='getBusinessActivityChoices')result={success:true,data:await governanceFor(null).activityOptions(user,{signal})};
    else if(name==='getQboEntitySchema'){
      const data=require('./qbo-entity-schema').entitySchema(input.entity);
      if(input.entity==='Invoice')data.estimateConversion=await require('./estimate-conversion-policy').readSyncedSupport({Records:store.models?.Records,scope,now:now()});
      result={success:true,data};
    }
    else if(name==='repairEstimateConversion'){
      if(role!=='accountant'||!row.grant)fail('Only the accountant under current standing owner authority can repair saved invoices.');
      await access.authorize(scope,'operations.execute',{signal});
      const business=await store.business(scope),bound={scope,ownerId:String(row.ownerId),actorId:String(user.actorId||user.id),agentAuthority:{version:1,agentId:String(row._id),grantId:row.grant.id,authorityHash:business.authorityHash,ownerId:String(row.ownerId)}};
      const nativeRepair=require('./general-estimate-native').createDefaultGeneralEstimateNative({access,now,guard:()=>guard(true)});
      try{result={success:true,data:{operationId:input.operationId,...await nativeRepair.repair({bound,operationId:input.operationId,ref:input.ref})}};}finally{forgetToday();}
    }
    else if(name==='manageQboRecord'){
      // General governed writes (general-write-v1): guarded and saved as a plan; dispatch is held
      // until the server enables it (general-write-service.js).
      if(role!=='accountant'||!row.grant)fail('Only the accountant, under the owner\u2019s standing grant, can write QuickBooks records.');
      const business=await store.business(scope);
      await access.authorize(scope,'operations.preview',{signal});
      const general=require('./general-write-service').createDefaultGeneralWrite({now,access});
      const bound={scope,ownerId:String(row.ownerId),actorId:String(user.actorId||user.id),agentAuthority:{version:1,agentId:String(row._id),grantId:row.grant.id,authorityHash:business.authorityHash,ownerId:String(row.ownerId)}};
      const capacity=await requireActivityCapacity(business,input.decisionKey);
      // Reserve only work that fits before a NEW general plan is saved. Existing identities retain
      // their original payload and are checked again below unless already admitted by the transport.
      if(capacity&&!(capacity.open||[]).some(run=>run.decisionKey===input.decisionKey)){
        const creates=input.operations.filter(op=>op.op==='create').length;
        if(creates){
          todayLimit(capacity);
          if(capacity.saved+capacity.reserved+creates>capacity.ceiling)fail('Today’s activity ceiling does not have room for these general writes.');
          if(Number.isSafeInteger(capacity.hourCap)&&(Number(capacity.hourUsed)||0)+creates>capacity.hourCap)fail('These general writes would exceed the hourly limit of '+capacity.hourCap+' new records.');
          if(require('./business-request-budget').isDiscretionaryGeneralWrite(input.operations))await requireRequestBudget();
        }
      }
      const prepared=await general.prepare(bound,input);
      // Fresh admission under the worker lease; saved retries reuse their existing slot.
      if(!prepared.admitted)await requireActivityCapacity(await store.business(scope),input.decisionKey,prepared.runId);
      if(prepared.status==='refused'){
        const nativeRequired=prepared.problems.some(problem=>problem.code===require('./estimate-conversion-policy').CODE);
        result={success:false,refused:true,problems:prepared.problems,...(nativeRequired?{nativeWorkflowRequired:true,capabilityKey:'general-native-estimate-conversion'}:{}),error:nativeRequired?require('./estimate-conversion-policy').NATIVE_REASON:'Nothing was sent. Correct the listed operations and send again with the same decisionKey.'};
      }
      else{
        if(general.dispatchEnabled())await access.authorize(scope,'operations.execute',{signal});
        if(typeof todayFor==='function'&&general.dispatchEnabled()&&!prepared.admitted){
          const today=await todayFor({fresh:true}),own=Number(today.reservedByRun?.[prepared.runId])||0;
          todayLimit({...today,reserved:Math.max(0,(today.reserved||0)-own),ceilingReached:(today.saved||0)+(today.reserved||0)-own>=today.ceiling});
          const creates=input.operations.filter(op=>op.op==='create').length;
          if((today.saved||0)+(today.reserved||0)-own+creates>today.ceiling)fail('Today’s activity ceiling does not have room for these general writes.');
          const hourOther=(Number(today.hourUsed)||0)-(Number(today.hourByRun?.[prepared.runId])||0);
          if(Number.isSafeInteger(today.hourCap)&&hourOther+creates>today.hourCap)fail('These general writes would exceed the hourly limit of '+today.hourCap+' new records.');
          if(require('./business-request-budget').isDiscretionaryGeneralWrite(input.operations))await requireRequestBudget();
        }
        try{result={success:true,data:{...prepared,execution:await general.execute(bound,prepared.runId)}};}finally{forgetToday();}
      }
    }
    else if(name==='prepareBusinessActivity'){
      const batch = require('./business-activity-batch'); batch.validateChoices(input);
      const business=await store.business(scope);if(business.blockers.length)fail(business.blockers[0].detail);
      // General plans reserve their exact resources at transport admission; a retained
      // unsent plan does not own the specialized batch's calendar slot.
      await requireNoUnfinished(null,{allowGeneral:true});
      await requireActivityCapacity(business,input.decisionKey);
      if(typeof todayFor==='function'&&cadence.isSlice(input.activities)){
        const today=await todayFor({fresh:true});todayLimit(today);await requireRequestBudget();
        // A scheduled slice takes the server-owned identity of today's due slot, so a repeated
        // review reuses that slot's batch instead of creating duplicate logical work.
        {
          // Multiple prepared plans reserve their counts; capacity admission above allows at most three.
          if(!today.dueSlot)fail('No same-day activity is due now: '+(today.hourResetAt?'the hourly limit of '+today.hourCap+' new records is reached; work continues at '+cadence.localTime(today.hourResetAt)+' (Halifax)':today.nextSlotAt?'today is on schedule; more is due at '+cadence.localTime(today.nextSlotAt)+' (Halifax)':'today’s schedule is complete')+'. Today: '+today.target+' planned, '+today.saved+' in QuickBooks, '+today.reserved+' in progress. Receiving orders, settling adopted obligations, corrections and list additions remain available.');
          input={...input,decisionKey:today.dueSlot.decisionKey};
        }
      }
      if(writeDecision&&writeDecision.decisionKey!==input.decisionKey){await event(row,'accountant-write-key','Effective governed decision identity',writeDecision.reason,{decisionId:writeDecision.id,decisionKey:input.decisionKey},null,hash({decisionId:writeDecision.id,decisionKey:input.decisionKey}),role);writeDecision={...writeDecision,decisionKey:input.decisionKey};}
      const origin={version:1,agentId:String(row._id),grantId:row.grant.id,authorityHash:business.authorityHash,ownerId:String(row.ownerId)},governor=governed(origin);
      if(typeof governor.preflightActivityBatch==='function')await governor.preflightActivityBatch(user,input,{signal});
      await guard(true);
      try{result={success:true,data:await governor.prepareActivityBatch(user,input,{signal})};}finally{forgetToday();}
    }else if(name==='prepareBusinessPeriod'){
      const business=await store.business(scope);if(business.blockers.length)fail(business.blockers[0].detail);
      await requireNoUnfinished();
      const from=business.verifiedThrough?shift(business.verifiedThrough,1):business.openingDate;
      if(!from||input.throughDate<from||input.throughDate>=businessDate(new Date(now()))||date(input.throughDate)-date(from)>30*86400000)fail('Choose the next uninterrupted period through yesterday, at most 31 days; keep today open for same-day activity.');
      // Financial proof covers one calendar month: never prepare across a month-end.
      if(input.throughDate.slice(0,7)!==from.slice(0,7))fail('Close one calendar month at a time: prepare through '+cadence.monthEnd(from)+' first, then continue with the next month.');
      await guard(true);const origin={version:1,agentId:String(row._id),grantId:row.grant.id,authorityHash:business.authorityHash,ownerId:String(row.ownerId)};
      result={success:true,data:await governed(origin).prepare(user,{requestKey:hash({agentId:row._id,grantId:row.grant.id,passId,throughDate:input.throughDate}),throughDate:input.throughDate},{signal})};
    }else if(name==='closeMonth'){
      if(role!=='accountant'||!row.grant)fail('Only the accountant, under the owner’s standing grant, can close a month.');
      await guard('authority');
      let checklist=null;try{checklist=await governanceFor(null).getCloseChecklist(user,{period:input.month});}catch{/* Recorded as unavailable checklist items. */}
      const client=await access.resolveClient(scope,{signal});
      const data=await require('./business-month-close').closeMonth({Calendars:store.models.Calendars,Records:store.models.Records,GeneralWriteRuns:store.models.GeneralWriteRuns||null,scope,month:input.month,reason:input.reason,checklist,client,actor:'accountant:'+String(row._id),now});
      if(!data.reused)await event(row,'month-close','Month closed: '+input.month,data.reason.slice(0,3000),{month:data.month,closedThrough:data.closedThrough,trialBalance:data.trialBalance,exceptions:data.exceptions,qboCalls:data.qboCalls},null,'month-close:'+input.month,role);
      result={success:true,data};
    }else if(name==='reopenMonth'){
      if(role!=='accountant'||!row.grant)fail('Only the accountant, under the owner’s standing grant, can reopen a month.');
      await guard('authority');
      const data=await require('./business-month-close').reopenMonth({Calendars:store.models.Calendars,scope,month:input.month,reason:input.reason,actor:'accountant:'+String(row._id),now});
      await event(row,'month-close','Month reopened: '+input.month,data.reason.slice(0,3000),{month:data.month,closedThrough:data.closedThrough,reopened:true},null,'month-reopen:'+input.month+':'+data.reopenedAt,role);
      result={success:true,data};
    }else if(name==='executeBusinessPeriod'){
      await guard(true);const run=await store.run(scope,input.operationId);if(!operationAllowed(run,row)||run.planHash!==input.planHash)fail('Only retained plans belonging to this accountant and owner can be executed.');
      if(run.status==='previewed'){await requireNoUnfinished(String(run._id),{allowGeneral:Boolean(run.activityBatch)});await requireActivityCapacity(await store.business(scope),null,String(run._id));}
      // Capacity admission for a new same-day slice: fresh counts (no cache), checked immediately
      // before approval. The agent's exclusive lease is the fence: guard(true) re-verifies it before
      // approve, and only the lease holder admits batches for this agent. Obligations and recovery
      // of partially posted work (resumeBusinessOperation) are never limited.
      if(run.activityBatch&&run.status==='previewed'&&typeof todayFor==='function'&&cadence.isSlice(run.activityBatch.activities)){
        const today=await todayFor({fresh:true});
        if(today.unavailable)fail('Today’s activity count could not be read, so this batch was not started. The next review continues.');
        if(run.activityBatch.day===today.day){
          // Native creates come from the saved plan (manifest.createCount), never from the model's estimate.
          const counted=today.reservedByRun?.[String(run._id)],planned=today.plannedByRun?.[String(run._id)]??counted??(Number(run.recordCount)||0),projected=today.saved+today.reserved-(counted||0)+planned;
          // One slice, and all slices in any rolling hour, carry at most today.hourCap new records.
          if(Number.isSafeInteger(today.sliceCap)&&planned>today.sliceCap)fail('This batch plans '+planned+' new records, more than the limit of '+today.sliceCap+' for one batch. It was not approved. Prepare a smaller batch (fewer activities).');
          const hourOther=(Number(today.hourUsed)||0)-(Number(today.hourByRun?.[String(run._id)])||0);
          if(Number.isSafeInteger(today.hourCap)&&hourOther+planned>today.hourCap)fail('This batch would bring the last hour to '+(hourOther+planned)+' new records, over the hourly limit of '+today.hourCap+'. It was not approved. Prepare a smaller batch, or continue once the hour frees up.');
          if(projected>today.ceiling)fail('This batch would take today to '+projected+' records, over its ceiling of '+today.ceiling+'. Prepare a smaller batch.');
          await requireRequestBudget();
        }
      }
      const origin=run.agentAuthority;await event(row,'plan-decision','Main accountant approved business activity',input.reason.slice(0,3000),{operationId:input.operationId,planHash:input.planHash,grantId:row.grant.id,authorityHash:row.grant.authorityHash,approvalSource:'standing-owner-grant'},null,hash({passId,operationId:input.operationId,phase:'approve'}),role);
      await guard(true);await governed(origin).approve(user,input.operationId,{planHash:input.planHash,...(scope.environment==='production'?{confirmProduction:true}:{})});
      await guard(true);try{result={success:true,data:await execution.request(user,input.operationId,{planHash:input.planHash,requestKey:hash({passId,operationId:input.operationId,phase:'execute'})})};}finally{forgetToday();}
    }else if(name==='resumeBusinessOperation'){
      await guard(true);const run=await store.run(scope,input.operationId);if(!operationAllowed(run,row)||run.planHash!==input.planHash)fail('Only the retained operation belonging to this accountant and owner can resume.');
      if(input.reason.trim().length<20||input.reason.length>2000)fail('Record the exact recovery reason in 20–2000 characters.',400);
      const governor=governed(run.agentAuthority);
      // An uncertain create is resolved automatically first (attributed, or proved not created).
      let recovery=null;
      if(typeof governor.resolveUnknownAutomatically==='function'){
        try{recovery=await governor.resolveUnknownAutomatically(user,input.operationId,{planHash:input.planHash},{signal});}catch(error){recovery={state:'ambiguous',message:error.message};}
        await guard(true);
      }
      if(recovery&&['waiting','ambiguous'].includes(recovery.state))result={success:false,held:true,recovery,error:recovery.message};
      else{
      if(run.status==='stopped'){const reviewed=await governor.reviewResume(user,input.operationId,{planHash:input.planHash});await guard(true);await governor.resume(user,input.operationId,{planHash:input.planHash,reviewHash:reviewed.reviewHash,reason:input.reason.trim()});}
      else if(!['approved','reserved','running','blocked','awaiting-evidence'].includes(run.status))fail('This operation is not awaiting a supported continuation.');
      await guard(true);await event(row,'plan-decision','Main accountant continued retained business work',input.reason,{operationId:input.operationId,planHash:input.planHash,grantId:row.grant.id,approvalSource:'standing-owner-grant'},null,hash({passId,operationId:input.operationId,phase:'resume',revision:run.executionRevision||0}),role);
      await guard(true);result={success:true,data:{...await execution.request(user,input.operationId,{planHash:input.planHash,requestKey:hash({passId,operationId:input.operationId,phase:'resume-execute',revision:run.executionRevision||0})}),...(recovery&&recovery.state!=='none'?{recovery}:{})}};
      }
    }else if(name==='recordBusinessDecision'){
      if(input.title.length>160||input.detail.length>5000)fail('Keep the decision title and evidence concise.',400);
      const kind=input.requiresOwner?'decision':role==='accountant'?'management-decision':'specialist-report';
      result={success:true,data:await event(row,kind,input.title,input.detail,{area:input.area,issueKey:input.issueKey,...(role==='accountant'?{}:{reportsTo:'accountant'})},null,hash({grantId:row.grant?.id||null,issueKey:input.issueKey,kind}),role)};
    }else if(name==='recordDailyPlan'){
      // One plan per Halifax business day; a repeat returns the saved plan unchanged.
      const management=require('./business-management-review'),day=cadence.localParts(now()).date,value=management.dailyPlanEvent(input,day);
      const saved=typeof store.latestDailyPlan==='function'?await store.latestDailyPlan(row):null;
      result=saved&&saved.day===day?{success:true,data:{alreadyRecorded:true,plan:saved}}:{success:true,data:await event(row,'daily-plan',value.title,value.detail,value.data,null,'daily-plan:'+day,role)};
    }else if(name==='requestCapability'){
      // Deduplicated by key: the same gap stays one build-list entry.
      const value=require('./business-management-review').capabilityRequestEvent(input);
      const prior=typeof store.capabilityRequests==='function'?require('./business-capability-review').fold(await store.capabilityRequests(row)).find(item=>item.key===value.data.key):null;
      result=prior?{success:true,data:{duplicate:true,request:prior}}:{success:true,data:await event(row,'capability-request',value.title,value.detail,value.data,null,'capability:'+value.data.key,role)};
    }else if(name==='rememberBusinessContext'){
      if(input.memory.length>4000)fail('Keep the operating handoff within 4000 characters.',400);await persistMemory(input.memory);result={success:true,data:{saved:true}};
    }else if(name==='linkReproductionCase'){
      const session=linkCase?await linkCase(input.sessionId):await require('../models/AISession').findOne({_id:input.sessionId,userId:row.ownerId,realmId:scope.realmId,mode:'reproduce'}).select('_id').maxTimeMS(3000).lean();
      if(!session||!ID.test(String(session._id)))fail('This troubleshooting case does not belong to the selected company.');
      result={success:true,data:await event(row,'case-linked','Troubleshooting case linked',input.reason.slice(0,3000),{sessionId:input.sessionId,href:'/cases/'+input.sessionId},null,hash({passId,sessionId:input.sessionId}),role)};
    }
    if(writeDecision){
      const operationId=result?.data?.operationId||result?.data?.runId||input.operationId||null;
      if(operationId){await event(row,'accountant-write-link','Retained accountant operation',writeDecision.reason,{decisionId:writeDecision.id,operationId},null,hash({decisionId:writeDecision.id,operationId}),role);writeDecision={...writeDecision,operationId};}
      try{await require('./business-agent-accountability').retainOutcome({store,row,scope,decision:writeDecision,result});}catch{result={...result,decisionEvidencePending:true};}
    }
    await guard();if(name==='runReport')await access.authorize(scope,'reports.observe',{signal});const bytes=Buffer.byteLength(JSON.stringify(result));if(bytes>100000)return {success:false,error:'This result is too large for one review. Use smaller record/report pages; no complete observation is claimed.',truncated:true};return result;
  }
  return {definitions,execute,stats:()=>({calls,readAttempts})};
}
function businessAgentCapabilities(){return {estimateConversion:require('./estimate-conversion-policy').SUPPORT,reads:['search and analysis of the synced copy of every company record (queryCompanyData, no QuickBooks requests)','company records','linked transaction chains','financial reports','receivables and payables obligations'],activityPolicy:require('./business-activity-batch').POLICY,activityPolicyHash:require('./business-activity-batch').POLICY_HASH,actions:['run sales and purchases over time: invoice published services and record operating bills on payment terms (left open), then collect or pay its own open terms invoices and bills in full or in part on later days; send field-service estimates and convert them through the API only when current company settings support it; retain native conversion tasks otherwise; raise stock purchase orders that are received later','correct its own earlier records by reversing them today (never editing or voiding the original): a full credit applied to a wholly unpaid service invoice, a refund of a fully collected service sale, a full supplier credit applied to a wholly unpaid operating bill, or the exact reverse of its journal entry, each at the original tax rate and at most once per record','add new customers, suppliers and service items (names unused in QuickBooks, no opening balances); each is usable in a later batch after it verified: added customers and items in service sales, added suppliers in paid bills','receive wholly unreceived managed or adopted purchase orders in full into unpaid inventory bills today, at original PO cost with purchase tax and exact FIFO stock evidence (partial receipts unavailable)','prepare and execute additional same-day settled service sales and paid non-stock overhead','record operating expenses paid directly from the operating bank and supplier credits that reduce accounts payable (operating-expense account with purchase tax, up to $10,000 before tax each)','record open customer credit memos and customer refunds paid from the operating bank for published services (sales tax; up to 8 units at $1,000 each)','transfer between two published bank accounts (up to $50,000; unavailable while only one bank account is published)','post balanced journal entries of two to four lines on published income and operating-expense accounts with no bank line (up to $10,000 per line; never receivables, payables, undeposited funds or stock)','collect open invoices and pay open bills from the adopted import history: customer payments deposited to the operating bank, and supplier payments from the operating bank (up to $50,000 each and $120,000 per batch, never more than the open balance)','prepare and execute exact published-policy business periods','retain decisions and operating memory','link existing troubleshooting cases'],specialists:['receivables','payables','inventory'],boundaries:[require('./estimate-conversion-policy').NATIVE_REASON,'New native estimate conversion is not installed. Repair eligible already-saved Invoice links with repairEstimateConversion; keep general-native-estimate-conversion for the remaining creation gap and continue independent work.','Calendar activity uses saved dated rules. Additional activity uses a separately granted policy and leaves verified history unchanged; no lifetime activity quota applies.','Settlements apply only to invoices and bills saved and verified by the adopted import, re-read from QuickBooks before saving; records entered outside the app are never paid or collected.','Protected dates, original-record ownership and uncertain-write recovery remain enforced.','Troubleshooting cases are distinct scoped workflows; linking a case does not run it.']};}
module.exports={createBusinessAgentTools,businessAgentCapabilities,validateArguments,operationAllowed,accountantReadDefinitions,READ_NAMES,EXTRA_TOOLS};
