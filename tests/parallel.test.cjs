const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(__dirname+'/../dashboard/parallel.js','utf8');

class Element {
  constructor(tag,text = '') {
    this.tag = tag;
    this.textContent = text;
    this.dataset = {};
    this.children = [];
  }
  after() {}
  focus() {}
  append(...items) { this.children.push(...items); }
  prepend(...items) { this.children.unshift(...items); }
  replaceChildren(...items) { this.children = items; }
  setAttribute(name,value) { this[name] = value; }
  removeAttribute(name) { delete this[name]; }
  remove() { this.removed = true; }
  get firstChild() { return this.children[0]; }
  cloneNode() { return new Element(this.tag,this.textContent); }
  all() { return this.removed ? [] : [this,...this.children.flatMap(n=>n.all())]; }
  button(text) { return this.all().find(n=>n.tag === 'button' && n.textContent === text); }
}

function page(send,assignments) {
  const window = new EventTarget();
  window.sirAssignments=assignments;
  const document = {createElement:tag=>new Element(tag)};
  vm.runInNewContext(source,{window,document,fetch:send,AbortController,TextDecoder,URLSearchParams});
  const rows = ['codex','claude'].map((provider,i) => {
    const row = new Element('div');
    const card = new Element('section');
    card.dataset = {provider,specialist:provider,handoff:'ticket-'+i};
    card.querySelector = selector => selector === 'code' ? {parentElement:{textContent:'abc'}} :
      selector === 'strong' ? new Element('strong','@'+provider+' · Test coverage') : new Element('blockquote','Task for '+provider);
    row.querySelector = () => card;
    return row;
  });
  const plan = new Element('div');
  const status = new Element('strong');
  plan.querySelectorAll = () => rows;
  plan.querySelector = selector => selector === '[data-plan-status]' ? status : new Element('p');
  plan.append(...rows);
  const state = {single:[],active:false,roster:[],busy:false};
  window.sirParallel.bind(plan,{
    csrf:'guard',ready:()=>!state.busy,face(){},reveal(){},
    openHandoff(turn,command){state.command=command;return ()=>{state.closed=true;};},
    begin(){ if (state.busy) return false; state.active = true; return true; },
    end(){ state.active = false; }, single:row=>state.single.push(row),
    activity:names=>state.roster.push([...names]),
    follow:job=>{state.owner = job.specialist;},
  });
  return {plan,rows,state,status,window,approve() {
    rows[0].button('Allow edits').onclick();
    rows[1].button('Review only').onclick();
  }};
}

test('two mode selections and a final confirmation are required, separate runs and cancellation send nothing', async () => {
  let sent = 0;
  const {plan,rows,state} = page(()=>sent++);
  assert.equal(rows[0].firstChild.textContent,'codex · @codex · Test coverage');
  const start = plan.button('Run in parallel');
  assert.equal(start.disabled,true);
  rows[0].button('Review only').onclick();
  rows[0].button('Allow edits').onclick();
  assert.equal(start.disabled,true);
  await start.onclick();
  rows[1].button('Review only').onclick();
  assert.equal(start.disabled,false);
  state.busy = true;
  await start.onclick();
  state.busy = false;
  plan.button('Run separately').onclick();
  assert.deepEqual(state.single,rows);
  assert.equal(rows[1].firstChild.dataset.handoff,'ticket-1');
  page(()=>sent++).plan.button('Cancel pair').onclick();
  assert.equal(sent,0);
});

test('one request streams out-of-order results to the right owner and retains failed edits', async () => {
  let calls = 0;
  const {plan,rows,approve,state} = page(async (path,{body}) => {
    calls++;
    assert.equal(path,'delegate-pair');
    assert.deepEqual(body.getAll('tickets[]'),['ticket-0','ticket-1']);
    assert.deepEqual(body.getAll('modes[]'),['edit','review']);
    assert.equal(body.get('_csrf'),'guard');
    const text = [{slot:0,stage:'Working',elapsed:1},{slot:1,result:{text:'Test ✓'}},
      {slot:0,result:{text:null,worktree:'edits'}}].map(e=>JSON.stringify(e)+'\n').join('');
    return new Response(new ReadableStream({start(controller) {
      for (const byte of new TextEncoder().encode(text)) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    }}),{headers:{'Content-Type':'application/x-ndjson'}});
  });
  approve();
  const start = plan.button('Run in parallel');
  await Promise.all([start.onclick(),start.onclick()]);
  assert.equal(calls,1);
  assert.equal(state.active,false);
  assert.equal(rows[0].dataset.state,'failed');
  assert.equal(rows[1].dataset.state,'reported');
  assert.ok(rows[0].all().some(el=>el.textContent.includes('Inspect edits in edits')));
  assert.ok(rows[1].all().some(el=>el.textContent === 'Test ✓'));
  assert.deepEqual(state.roster.slice(0,2),[['codex','claude'],['codex']]);
  rows[1].button('Ask a follow-up').onclick();
  assert.equal(state.owner,'claude');
});

test('stopping a pair retains an earlier report, releases the lock and never replays', async () => {
  let sent = 0;
  const {plan,rows,approve,state} = page(async (path,{signal}) => {
    sent++;
    return new Response(new ReadableStream({start(controller) {
      controller.enqueue(new TextEncoder().encode('{"slot":1,"result":{"text":"Done"}}\n'));
      signal.addEventListener('abort',()=>controller.error(Error('Stopped')));
    }}),{headers:{'Content-Type':'application/x-ndjson'}});
  });
  approve();
  const task = plan.button('Run in parallel').onclick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(state.active,true);
  plan.button('Stop remaining agent').onclick();
  await task;
  assert.equal(sent,1);
  assert.equal(rows[0].dataset.state,'stopped');
  assert.equal(rows[1].dataset.state,'reported');
  assert.equal(state.active,false);
});

test('a truncated or unexpected stream cannot claim success', async () => {
  for (const text of ['', '{"slot":2,"result":{}}\n', '{"error":"expired"}\n']) {
    const {plan,rows,approve,state} = page(async () => new Response(text,{headers:{'Content-Type':'application/x-ndjson'}}));
    approve();
    await plan.button('Run in parallel').onclick();
    assert.ok(rows.every(row=>row.dataset.state === 'failed'));
    assert.equal(state.active,false);
  }
});

test('reviewing a snapshot requires a separate click, sends only its read-only ticket once and preserves the edit report', async () => {
  const {window,rows} = page();
  const offer = {id:'claude',label:'Claude Code',focus:'General coding',patch:'-old\r\n\n+<strong>data</strong>\n context',base:'abcd',ticket:'signed'};
  const row = rows[0];
  const calls = [];
  let ended = 0;
  let ready = false;
  const controls = {
    face(){},activity(){},reveal(){},ready:()=>true,begin:()=>ready,end(){ended++;},csrf:'guard',
    async delegate(body) {
      calls.push([...body]);
      return {text:'Reviewed'};
    }
  };
  window.sirParallel.offer(row,offer,controls);
  row.button('Preview diff').onclick();
  const lines = row.all().filter(el=>el.tag==='span');
  assert.equal(lines.map(el=>el.textContent).join(''),offer.patch);
  assert.equal(lines[0].className,'removed');
  assert.equal(lines[2].className,'added');
  const send = row.button('Send to Claude Code');
  await send.onclick();
  assert.equal(calls.length,0);
  ready = true;
  await Promise.all([send.onclick(),send.onclick()]);
  assert.deepEqual(calls,[[['_csrf','guard'],['ticket','signed'],['mode','review']]]);
  assert.equal(ended,1);
  assert.ok(row.all().some(el=>el.textContent==='Reviewed'));
  assert.ok(row.all().some(el=>el.textContent==='Task for codex'));
  assert.ok(!row.all().some(el=>lines.includes(el)));
  window.sirParallel.offer(rows[1],offer,controls);
  rows[1].button('Skip review').onclick();
  assert.ok(!rows[1].button('Preview diff'));
  assert.equal(calls.length,1);
});

test('stopping a review releases controls without erasing the preceding report', async () => {
  const {window,rows} = page();
  let ended = false;
  const row = rows[0];
  window.sirParallel.offer(row,{id:'codex',label:'Codex',ticket:'review',patch:'-old\n+new'}, {
    face(){},activity(){},reveal(){},ready:()=>true,begin:()=>true,end(){ended=true;},
    delegate:(_,status,signal)=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('stop'))))
  });
  row.button('Preview diff').onclick();
  const wait = row.button('Send to Codex').onclick();
  row.button('Stop review').onclick();
  await wait;
  assert.ok(ended);
  assert.ok(row.all().some(el=>el.textContent.startsWith('Stop requested')));
  assert.ok(row.all().some(el=>el.textContent==='Task for codex'));
});

test('each correction and re-review requires a separate decision and retains earlier reports', async () => {
  const {window,rows:[row]} = page();
  const review = {id:'claude',label:'Claude Code',patch:'+first',ticket:'review'};
  const correction = {id:'codex',label:'Codex',feedback:'Check <price>',patch:'+first',ticket:'fix'};
  const sent = [];
  const controls = {
    face(){},activity(){},reveal(){},ready:()=>true,begin:()=>true,end(){},csrf:'guard',
    async delegate(body) {
      sent.push([body.get('mode'),body.get('ticket')]);
      return sent.length === 1 ? {text:'REQUEST_CHANGES\nFindings',correction} :
        {text:'Corrected',review:{...review,patch:'+revised',ticket:'again'}};
    }
  };
  window.sirParallel.offer(row,review,controls);
  row.button('Preview diff').onclick();
  await row.button('Send to Claude Code').onclick();
  assert.ok(!row.button('Allow fixes by Codex'));
  row.button('Preview corrections').onclick();
  assert.ok(row.all().some(n=>n.textContent === correction.feedback));
  assert.deepEqual(sent,[['review','review']]);
  const approve = row.button('Allow fixes by Codex');
  await Promise.all([approve.onclick(),approve.onclick()]);
  row.button('Preview diff').onclick();
  for (const text of ['Findings','Corrected','+revised']) assert.ok(row.all().some(n=>n.textContent===text));
  row.button('Skip review').onclick();
  assert.deepEqual(sent,[['review','review'],['edit','fix']]);
});

test('skipping and stopping corrections leave the reviewed changes alone', async () => {
  const {window,rows} = page();
  let active = false;
  let runs = 0;
  const controls = {
    face(){},activity(){},reveal(){},ready:()=>true,begin:()=>active=true,end(){active=false;},
    delegate:(_,status,signal)=>new Promise((resolve,reject)=>{
      runs++;
      signal.addEventListener('abort',()=>reject(Error('stop')));
    })
  };
  for (const row of rows) window.sirParallel.offer(row,{id:'codex',label:'Codex',feedback:'Fix',patch:'+one',ticket:'fix'},controls,true);
  rows[0].button('Skip corrections').onclick();
  assert.equal(runs,0);
  rows[1].button('Preview corrections').onclick();
  const running = rows[1].button('Allow fixes by Codex').onclick();
  rows[1].button('Stop correction').onclick();
  await running;
  assert.equal(active,false);
  assert.equal(runs,1);
  assert.ok(!rows[1].button('Preview diff'));
});

test('the first review sends the selected limit and the timeline follows every approval', async () => {
  const {window,rows:[row]} = page();
  const timeline = require('node:fs').readFileSync(__dirname+'/../dashboard/timeline.js','utf8');
  const document = {createElement:tag=>new Element(tag)};
  vm.runInNewContext(timeline,{window,document});
  const chain = window.sirTimeline(row,'codex','Fix checkout');
  chain.state('done');
  const review = {id:'claude',label:'Claude Code',patch:'+first',ticket:'review',
    assignment:{round:0,limit:2,max:5}};
  const correction = {id:'codex',label:'Codex',brief:'Fix checkout',feedback:'Check price',patch:'+first',ticket:'fix'};
  const sent = [];
  const controls = {
    face(){},activity(){},reveal(){},ready:()=>true,begin:()=>true,end(){},csrf:'guard',
    async delegate(body) {
      sent.push(body.get('correctionLimit'));
      return sent.length===1 ? {text:'REQUEST_CHANGES\nCheck price',correction} :
        sent.length===2 ? {text:'Corrected',review:{...review,assignment:{round:1,limit:1}}} :
        {text:'REQUEST_CHANGES\nAnother finding',correction:{reason:'Limit reached',limited:true}};
    }
  };
  window.sirParallel.offer(row,review,controls,false,chain);
  const states = () => chain.box.all().filter(n=>n.tag==='li').map(n=>n.dataset.state);
  assert.deepEqual(states(),['done','pending']);
  row.button('Preview diff').onclick();
  const limit = row.all().find(n=>n.tag==='select');
  assert.equal(limit.value,'2');
  limit.value='1';
  limit.onchange();
  await row.button('Send to Claude Code').onclick();
  row.button('Preview corrections').onclick();
  assert.ok(row.all().some(n=>n.tag==='pre' && n.textContent==='Fix checkout'));
  await row.button('Allow fixes by Codex').onclick();
  assert.deepEqual(states(),['done','changes','done','pending']);
  row.button('Preview diff').onclick();
  assert.ok(!row.all().some(n=>n.tag==='select'));
  await row.button('Send to Claude Code').onclick();
  assert.deepEqual(sent,['1',null,null]);
  assert.deepEqual(states(),['done','changes','done','limited']);
  assert.ok(!row.button('Preview corrections'));
});

test('parallel snapshots capture each editor as soon as its report arrives', async () => {
  const {window,rows,plan,approve} = page(async (_, {signal}) =>
    new Response(new ReadableStream({start(controller) {
      controller.enqueue(new TextEncoder().encode('{"slot":0,"result":{"text":"Done"}}\n'));
      signal.addEventListener('abort',()=>controller.error(Error('Stopped')));
    }}),{headers:{'Content-Type':'application/x-ndjson'}}));
  const saved = [];
  window.sirSession = {timelines:()=>[],saveTimeline:model=>saved.push(model.steps[0].state)};
  const document = {createElement:tag=>new Element(tag)};
  vm.runInNewContext(require('node:fs').readFileSync(__dirname+'/../dashboard/timeline.js','utf8'),{window,document});
  approve();
  rows[1].button('Allow edits').onclick();
  const task = plan.button('Run in parallel').onclick();
  await new Promise(resolve=>setImmediate(resolve));
  rows[0].button('Save snapshot').onclick();
  rows[1].button('Save snapshot').onclick();
  plan.button('Stop remaining agent').onclick();
  await task;
  rows[1].button('Save snapshot').onclick();
  assert.deepEqual(saved,['done','running','stopped']);
});

test('parallel voice and text clarify a pause and affect only selected versions',async()=>{
  for (const name of ['codex','both']) {
    const pauses=[];
    const assignments={
      settings:()=>body=>body.set('checkpoint[calls]',6),
      notify(){},
      request:async(action,row)=>{pauses.push([action,row.id,row.version]);return {assignment:{...row,state:'paused'}};}
    };
    const {plan,rows,state,approve}=page(async()=>{
      assert.match(state.command('Pause after this step.'),/Which branch/);
      assert.equal(state.command('Pause '+name+' after this step!'),true);
      assert.equal(pauses.length,0);
      const data=[1,0].map(slot=>JSON.stringify({slot,result:{text:'Done',assignment:{id:'job-'+slot,version:slot+4,state:'waiting'},
        review:{ticket:'signed',label:'review',patch:'+a'}}})+'\n').join('');
      return new Response(data,{headers:{'Content-Type':'application/x-ndjson'}});
    },assignments);
    approve();
    rows[1].button('Allow edits').onclick();
    await plan.button('Run in parallel').onclick();
    assert.equal(state.closed,true);
    assert.deepEqual(pauses,name==='both'?[['pause','job-0',4],['pause','job-1',5]]:[['pause','job-0',4]]);
    assert.equal(!!rows[1].button('Preview diff'),name!=='both');
    assert.equal(!!rows[0].button('Preview diff'),false);
  }
});
test('pause remains available while inspecting a correction or review',async()=>{
  const {window,rows}=page();
  let called=0;
  window.sirAssignments={request:async()=>{called++;return {assignment:{}};}};
  for (const correction of [true,false]) {
    const row=rows[Number(correction)];
    window.sirParallel.offer(row,{patch:'+line',ticket:'ticket'}, {face(){},ready:()=>true,reveal(){}},correction,null,{id:'id'});
    row.button(correction?'Preview corrections':'Preview diff').onclick();
    await row.button('Pause assignment').onclick();
    assert.ok(row.button('Open inbox'));
  }
  assert.equal(called,2);
});

test('late pair commands clarify or report rejected pauses on the original rows',async()=>{
  const data=[0,1].map(slot=>JSON.stringify({slot,result:{text:'Done',assignment:{id:'job-'+slot,version:4,state:slot?'completed':'waiting'}}})+'\n').join('');
  const {plan,rows,state,approve}=page(async()=>new Response(data,{headers:{'Content-Type':'application/x-ndjson'}}),{
    settings:()=>body=>body.set('checkpoint[calls]',6),notify(){},request:async()=>{throw Error('expired');}
  });
  approve();
  await plan.button('Run in parallel').onclick();
  assert.match(state.command('Pause after this step'),/open the inbox/);
  state.command('Pause both after this step');
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(rows[0].all().some(el=>el.textContent==='Check current status in the inbox'));
  assert.ok(rows[1].all().some(el=>el.textContent==='No pending step'));
});
