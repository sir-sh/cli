const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(__dirname+'/../dashboard/assignments.js','utf8');

class Element {
  dataset = {};
  isConnected = true;
  replaceWith(value) {this.replacement=value;}
  children = [];
  textContent = '';
  append(...items) {this.children.push(...items);}
  replaceChildren(...items) {this.children=items;}
  setAttribute() {}
  focus() {}
  querySelectorAll(){return [];}
  all(){return [this,...this.children.flatMap(n=>n.all())];}
}
function fixture(items,respond,offline=false) {
  const calls=[];
  let timer;
  const window=new EventTarget();
  const document={querySelectorAll:()=>[],createElement:()=>new Element(),querySelector:()=>({form:{elements:{_csrf:{value:'local'}}}})};
  const fetch=async(path,{body})=>{
    calls.push(Object.fromEntries(body));
    if (offline) return {ok:false,json:async()=>({error:'Private assignment storage unavailable'})};
    return {ok:true,json:async()=>respond && body.get('action')!=='list'?respond(body.get('action')):({items,offer:{}})};
  };
  const parallel=require('node:fs').readFileSync(__dirname+'/../dashboard/parallel.js','utf8');
  vm.runInNewContext(parallel,{window,document,AbortController,URLSearchParams});
  vm.runInNewContext(source,{window,document,AbortController,URLSearchParams,fetch,setTimeout:fn=>{timer=fn;},clearTimeout:()=>{timer=null;}});
  return {tick:()=>timer(),api:window.sirAssignments,calls,reply:new Element()};
}
const local={id:'a',version:4,name:'shop',state:'waiting',brief:'Fix checkout',local:true,steps:[],head:'base',next:'review'};

test('speech punctuation and text open the same fresh preview without dispatch',async()=>{
  for(const prompt of ['Sir, resume checkout.','Resume checkout']){
    const {api,calls,reply}=fixture([local,{name:'Other project',local:false}]);
    assert.ok(await api.handle(prompt,reply,{reveal(){}}));
    assert.deepEqual(calls.map(x=>x.action),['list','preview']);
    assert.equal(calls[1].version,'4');
    assert.equal(calls[1].id,'a');
    assert.equal(reply.children[0].dataset.noHistory,'true');
  }
});
test('ambiguous pause and resume never select an assignment on their own',async()=>{
  for(const prompt of ['Pause after this step!','Resume checkout']){
    const {api,calls,reply}=fixture([local,{...local,id:'b'}]);
    assert.ok(await api.handle(prompt,reply,{}));
    assert.deepEqual(calls.map(x=>x.action),['list']);
    assert.ok(reply.all().some(n=>n.textContent==='Choose an assignment'));
  }
});
test('inbox does not intercept unrelated work or reveal another project brief',async()=>{
  const {api,calls,reply}=fixture([{...local,local:false,brief:'private'}]);
  assert.equal(await api.handle('resume workflow',reply,{}),false);
  assert.equal(calls.length,0);
  assert.ok(await api.handle('What needs me?',reply,{}));
  assert.equal(reply.all().some(n=>n.textContent.includes('private')),false);
});
test('cancellation during an outstanding phone poll survives the pending response',async()=>{
  let respond;
  const waiting=new Promise(resolve=>{respond=resolve;});
  const phone={summary:{provider:'claude',kind:'review'},id:'pending'};
  const {api,calls,reply,tick}=fixture([{...local,phone}],action=>action==='phone-poll'?waiting:{assignment:{...local,state:'paused'}});
  await api.handle('What needs me?',reply,{reveal(){}});
  reply.all().find(n=>n.textContent==='Watch for phone decision').onclick();
  const poll=tick();
  reply.all().find(n=>n.textContent==='Cancel phone decision').onclick();
  respond({pending:true});
  await poll;
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls.map(c=>c.action),['list','phone-poll','phone-cancel']);
});
test('reopening a shared offer reuses its watcher, and spoken pause cancels without collecting',async()=>{
  const phone={summary:{provider:'claude',kind:'review'},id:'pending'};
  const {api,calls,reply}=fixture([{...local,phone}],()=>({assignment:{...local,state:'paused'}}));
  for (const prompt of ['What needs me?','Assignment inbox','Pause after this step.']) {
    await api.handle(prompt,reply,{reveal(){}});
  }
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls.map(c=>c.action),['list','list','list','phone-cancel']);
  const rows=reply.all().filter(n=>n.className==='assignment-row');
  assert.equal(new Set(rows).size,1);
});

test('late dictation lets an edited or unrecognized command through on its first submission',async()=>{
  for(const edited of [true,false]){
    const {api,calls,reply}=fixture([local]);
    const input={value:edited?'Pause after this step':'Resume checkout',addEventListener(_,fn){this.edit=fn;}};
    api.bindTranscript(input, text=>text.startsWith('Pause'));
    if(edited){input.value='Resume checkout';input.edit();}
    if(!api.consumeCommand(input,null)) await api.handle(input.value,reply,{reveal(){}});
    assert.deepEqual(calls.map(x=>x.action),['list','preview']);
  }
});
test('retyping the same pause addresses the current handoff, untouched dictation addresses the original',()=>{
  const {api}=fixture([]);
  const input={value:'Pause after this step',addEventListener(_,fn){this.edit=fn;}};
  const calls=[];
  const old=()=>calls.push('old'),current=()=>calls.push('current');
  api.bindTranscript(input,old);
  assert.ok(api.consumeCommand(input,current));
  api.bindTranscript(input,old);
  input.value='';
  input.edit();
  input.value='Pause after this step';
  assert.ok(api.consumeCommand(input,current));
  assert.deepEqual(calls,['old','current']);
});

test('resumed review keeps the report and inspects the new version without reopening the inbox',async()=>{
  const row={...local,digest:'abc'};
  const {api,calls,reply}=fixture([row],action=>action==='preview'?
    {offer:{id:'claude',label:'Claude',patch:'+line',base:'base',ticket:'preview'}}:{patch:'+line',commands:'check'});
  const controls={reveal(){},activity(){},face(){},ready:()=>true,begin:()=>true,end(){},
    delegate:async()=>({assignment:{...row,state:'completed',version:6,next:null,steps:[{verdict:'approved'}]},text:'APPROVE\nVerified'})};
  await api.handle('Assignment inbox',reply,controls);
  const original=reply.all().find(n=>n.dataset.state==='waiting');
  const button=(box,text)=>box.all().find(n=>n.textContent===text);
  await button(original,'Resume · review').onclick();
  button(original,'Preview diff').onclick();
  await button(original,'Send to Claude').onclick();
  const updated=original.replacement;
  assert.equal(updated.dataset.state,'completed');
  assert.ok(button(updated,'Verified'));
  await button(updated,'Inspect revision').onclick();
  assert.ok(button(updated,'Run checks'));
  assert.equal(calls.at(-1).version,'6');
  assert.deepEqual(calls.map(x=>x.action),['list','preview','inspect']);
});

test('conversation follow-ups fall through while explicitly named workflow assignments can resume',async()=>{
  const {api,calls,reply}=fixture([{...local,brief:'Fix workflow scheduling'}]);
  assert.equal(await api.handle('continue explaining the design',reply,{}),false);
  assert.equal(reply.children.length,0);
  assert.ok(await api.handle('Resume assignment workflow scheduling',reply,{reveal(){}}));
  assert.deepEqual(calls.map(x=>x.action),['list','list','preview']);
  assert.ok(await api.handle('Resume assignment missing',reply,{}));
  assert.ok(reply.all().some(n=>n.textContent.startsWith('No matching checkpoints')));
});

test('unavailable storage leaves ordinary chat usable and explicit assignment requests local',async()=>{
  const {api,reply}=fixture([],null,true);
  assert.equal(await api.handle('continue explaining the design',reply,{}),false);
  assert.equal(reply.children.length,0);
  assert.ok(await api.handle('Resume assignment checkout',reply,{}));
  assert.ok(reply.all().some(n=>n.textContent==='Private assignment storage unavailable'));
});

test('late single-agent dictation keeps verdicts and visibly reports a rejected pause once',async()=>{
  for (const [state,status] of [['completed',/No pending step/],['failed',/No confirmed/],[undefined,/No confirmed/],['waiting',/Could not pause/]]) {
    const {api,calls,reply}=fixture([],()=>({error:'Expired'}));
    const report=new Element();
    report.textContent=state==='completed'?'Approved':'Review failed';
    reply.append(report);
    const turn={finished:true,progress:report,assignment:state?{...local,state}:undefined};
    api.latePause(turn,reply);
    api.latePause(turn,reply);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(reply.children[0].textContent,state==='completed'?'Approved':'Review failed');
    assert.match(reply.children[1].textContent,status);
    assert.equal(calls.length,state==='waiting'?1:0);
  }
});

test('a late successful pause retires only its correction and refreshes the version with report intact',async()=>{
  const row={...local,digest:'abc'};
  const waiting={...row,version:6,next:'fix'};
  const paused={...waiting,version:7,state:'paused'};
  const {api,calls,reply}=fixture([row],action=>action==='preview'?
    {offer:{id:'claude',label:'Claude',patch:'+line',base:'base',ticket:'preview'}}:{assignment:paused});
  const controls={reveal(){},activity(){},face(){},ready:()=>true,begin:()=>true,end(){},
    delegate:async()=>({assignment:waiting,text:'REQUEST_CHANGES\nFix totals',correction:{id:'codex',label:'Codex',ticket:'fix',patch:'+line'}})};
  await api.handle('Assignment inbox',reply,controls);
  const original=reply.all().find(n=>n.dataset.state==='waiting');
  const button=(box,text)=>box.all().find(n=>n.textContent===text);
  await button(original,'Resume · review').onclick();
  button(original,'Preview diff').onclick();
  await button(original,'Send to Claude').onclick();
  button(original.replacement,'Preview corrections').onclick();
  api.latePause({assignment:waiting},reply);
  await new Promise(resolve=>setImmediate(resolve));
  const updated=original.replacement.replacement;
  assert.equal(updated.dataset.state,'paused');
  assert.ok(button(updated,'Fix totals'));
  assert.ok(button(updated,'Resume · fix'));
  for(const name of ['Allow fixes by Codex','Skip corrections','Pause assignment']) assert.equal(button(updated,name),undefined);
  assert.equal(calls.at(-1).version,'6');
});
