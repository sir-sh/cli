const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(__dirname + '/../dashboard/talk.js','utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));

function microphone(addModule=async()=>{}) {
  const events = [];
  const port = {};
  const button = Object.assign(new EventTarget(), {dataset:{}});
  const status = {textContent:'Ready'};
  const form = Object.assign(new EventTarget(), {
    dataset:{}, elements:{_csrf:{value:'guard'}}, querySelector:()=>({disabled:false}),
    requestSubmit:()=>events.push([input.value,form.dataset.spoken])
  });
  const input = Object.assign(new EventTarget(), {value:'',form});
  const elements = {'#sir-message':input, '#sir-voice':button, '#sir-voice-status':status};
  const document = Object.assign(new EventTarget(), {querySelector:id=>elements[id]});
  class AudioContext {
    audioWorklet = {addModule};
    resume() {}
    async close() {}
    createMediaStreamSource() { return {connect:node=>node}; }
  }
  class AudioWorkletNode {
    port = port;
    connect() {}
    disconnect() {}
  }
  const window = Object.assign(new EventTarget(), {AudioContext,AudioWorkletNode});
  const navigator = {mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop:()=>events.push('released')}]})}};
  const fetch = async (path,options)=>{
    events.push([path,options.headers['X-Sir-CSRF'],options.body.byteLength]);
    return {ok:true, json:async()=>({text:'Hello Sir'})};
  };
  vm.runInNewContext(source,{window,document,navigator,AudioContext,AudioWorkletNode,Event,AbortController,fetch,setTimeout,clearTimeout});
  return {input,button,status,events,port,document,window,click:()=>button.dispatchEvent(new Event('click'))};
}

test('releases the microphone before submitting one spoken turn after a pause',async()=>{
  const m = microphone();
  m.click();
  await settle();
  assert.equal(m.button.dataset.phase,'listening');
  for(let i=0;i<35;i++) m.port.onmessage({data:new Int16Array(512).fill(i<5?900:0)});
  await settle();
  assert.deepEqual(m.events,['released',['transcribe','guard',35840],['Hello Sir','true']]);
  assert.equal(m.button.dataset.capturing,undefined);
});

test('cancellation, visibility and drafts prevent submission',async()=>{
  const m = microphone();
  m.input.value='Draft';
  m.click();
  assert.equal(m.input.value,'Draft');
  assert.equal(m.button.dataset.capturing,undefined);
  m.input.value='';
  m.click();
  await settle();
  m.click();
  m.click();
  await settle();
  m.document.hidden=true;
  m.document.dispatchEvent(new Event('visibilitychange'));
  assert.deepEqual(m.events,['released','released']);
  assert.equal(m.port.onmessage,null);
});

test('the microphone reports bounded levels without exposing samples', async () => {
  const m = microphone();
  const levels = [];
  m.button.addEventListener('voicelevel', event => levels.push(event.level));
  m.click();
  await settle();
  for (const value of [0, -1750, 32000]) m.port.onmessage({data:new Int16Array(512).fill(value)});
  m.click();
  assert.deepEqual(levels, [0, 0.5, 1]);
});

test('sustained speech interrupts playback, preserves the first syllable and releases on hide', async () => {
  const m = microphone();
  m.window.sirConversation = {interrupt:()=>m.events.push('interrupt'),end:()=>m.events.push('end')};
  await m.window.sirMic.begin(true);
  for (let i=0;i<4;i++) m.port.onmessage({data:new Int16Array(512).fill(1000)});
  assert.equal(m.button.dataset.phase,undefined);
  assert.deepEqual(m.events,[]);
  m.port.onmessage({data:new Int16Array(512).fill(1000)});
  assert.equal(m.button.dataset.phase,'listening');
  for(let i=0;i<30;i++) m.port.onmessage({data:new Int16Array(512)});
  await settle();
  assert.deepEqual(m.events,['interrupt','released',['transcribe','guard',35840],['Hello Sir','true']]);
  m.input.value='';
  await m.window.sirMic.begin(true);
  m.document.hidden=true;
  m.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(m.port.onmessage,null);
  assert.deepEqual(m.events.slice(-2), ['released','end']);
});

test('spoken actions prefill editable fields without guessing ambiguous times', () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(__dirname + '/../dashboard/actions.js','utf8'),{window});
  const {defaults} = window.sirActions;
  const now = new Date(2026,11,31,19);
  const event = defaults('event','called Design review tomorrow at 3 pm for 45 minutes.',now);
  assert.equal(event.title,'Design review');
  assert.equal(event.when,'2027-01-01T15:00');
  assert.equal(event.minutes,'45');
  assert.equal(defaults('event','today at 12 am',now).when,'2026-12-31T00:00');
  assert.equal(defaults('event','today at 12 pm',now).when,'2026-12-31T12:00');
  assert.equal(defaults('event','2035-02-01 at 14:30').when,'2035-02-01T14:30');
  assert.equal(defaults('event','tomorrow at 3',now).when,undefined);
  assert.equal(defaults('event','tomorrow at 13 pm',now).when,undefined);
  const draft = defaults('mail','to alex@example.com about Launch saying The build is ready.');
  assert.equal(draft.to,'alex@example.com');
  assert.equal(draft.title,'Launch');
  assert.equal(draft.body,'The build is ready.');
  assert.equal(defaults('issue','titled Checkout <button>').title,'Checkout <button>');
});

test('editing an expired preview retains the form and pending approval locks the conversation', async () => {
  const window = {}, locks = [], stages = [];
  let complete;
  const document = { createElement(tag) {
    return {tag, children:[], append(...nodes){this.children.push(...nodes)}, setAttribute(){},
      replaceChildren(...nodes){this.children=nodes}, querySelectorAll(){return []},
      requestSubmit(){this.onsubmit({preventDefault(){}})}, scrollIntoView(){}};
  }};
  const card = Object.assign(document.createElement('section'), {
    dataset:{action:'issue',seed:'Example'},isConnected:true,querySelector:()=>document.createElement('h3')
  });
  const fetch = async (_, {body}) => {
    const stage = body.get('stage');
    stages.push(stage);
    if (stage === 'approve') await new Promise(resolve=>complete=resolve);
    const json = async()=>stage === 'review' ? {ticket:'token',details:{Title:'Changed'}} :
      stage === 'cancel' ? {error:'Expired'} : {message:'Created'};
    return {ok:true,json};
  };
  vm.runInNewContext(fs.readFileSync(__dirname + '/../dashboard/actions.js','utf8'),
    {window,document,fetch,URLSearchParams,FormData:class {},setTimeout:fn=>fn()});
  window.sirActions.bind(card,'guard',()=>true,active=>locks.push(active));
  const buttons = name=>card.children.at(-1).children.find(b=>b.textContent===name);
  const title = card.children[2].children[0].children[0];
  title.value = 'Changed';
  buttons('Review').onclick();
  await settle();
  await buttons('Edit').onclick();
  assert.equal(card.children[2].children[0].children[0].value,'Changed');
  buttons('Review').onclick();
  await settle();
  const first = buttons('Create issue').onclick();
  await buttons('Create issue').onclick();
  assert.equal(locks.at(-1),true);
  assert.deepEqual(stages,['review','cancel','review','approve']);
  complete();
  await first;
  assert.equal(locks.at(-1),false);
  assert.equal(card.children.at(-1).textContent,'Created');
});
test('a late transcription stays bound to the turn that opened the microphone',async()=>{
  const m=microphone();
  let called;
  m.window.sirHandoffCommand=text=>{called=text;return true;};
  m.click();
  await settle();
  m.window.sirHandoffCommand=()=>assert.fail('wrong assignment');
  for(let i=0;i<35;i++) m.port.onmessage({data:new Int16Array(512).fill(i<5?900:0)});
  await settle();
  assert.equal(called,'Hello Sir');
  assert.equal(m.events.length,2);
});
test('busy voice loads the capture module before the dashboard worker is occupied',async()=>{
  let requests=0;
  const m=microphone(async()=>{if(++requests>1) throw Error('worker blocked');});
  await m.window.sirMic.prepare();
  assert.equal(m.button.dataset.capturing,undefined);
  m.click();
  await settle();
  assert.equal(m.button.dataset.phase,'listening');
  m.click();
  m.click();
  await settle();
  assert.equal(m.button.dataset.phase,'listening');
  assert.equal(requests,1);
  m.window.sirMic.finish();
  m.window.sirMic.releasePrepared();
});
