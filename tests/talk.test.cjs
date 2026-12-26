const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(__dirname + '/../dashboard/talk.js','utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));

function microphone() {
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
    audioWorklet = {addModule:async()=>{}};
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
