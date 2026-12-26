const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = name => fs.readFileSync(__dirname + '/../dashboard/' + name + '.js', 'utf8');

function player() {
  const events = [];
  const lines = [];
  const microphone = Object.assign(new EventTarget(), {dataset:{}});
  const play = Object.assign(new EventTarget(), {dataset:{}, classList:{add(){}, remove(){}}});
  const answer = {innerText:'Ready', textContent:'Ready', append(){}, cloneNode(){return this}, querySelectorAll:() => []};
  const send = { toggleAttribute(name, state) { this[name] = state; } };
  const form = Object.assign(new EventTarget(), {after(){}, querySelector:() => send});
  const elements = {'#sir-message':{form, value:''}, '#answer':answer, '#sir-voice':microphone,
    '#thread':{querySelectorAll:() => [play]}};
  const window = Object.assign(new EventTarget(), {
    speechSynthesis:{getVoices:() => [{localService:true, lang:'en'}],
      speak:line => lines.push(line), cancel(){}},
    sirWorkspace:{playback:value => events.push(value), word:() => events.push('pulse')}
  });
  const document = Object.assign(new EventTarget(), {querySelector:id => elements[id], querySelectorAll:() => [], createElement:tag => tag === 'div' ? {setAttribute(){}, replaceChildren(){}} : play});
  vm.runInNewContext(source('home'), {window, document, SpeechSynthesisUtterance:class {}});
  return {events, lines, microphone, play, window, send, message:elements['#sir-message'], click:() => play.dispatchEvent(new Event('click'))};
}

test('Send highlights only for text or attachments outside voice capture', () => {
  const {message, microphone, window, send} = player();
  for (const [value, expected] of [['  ', false], ['Hello', true], ['', false]]) {
    message.value = value;
    message.form.dispatchEvent(new Event('input'));
    assert.equal(send['data-ready'], expected);
  }
  window.sirAttachments = {count:1};
  message.form.dispatchEvent(new Event('attachmentschange'));
  assert.equal(send['data-ready'], true);
  microphone.dataset.capturing = 'true';
  microphone.dispatchEvent(new Event('capturechange'));
  assert.equal(send['data-ready'], false);
  delete microphone.dataset.capturing;
  microphone.dispatchEvent(new Event('capturechange'));
  assert.equal(send['data-ready'], true);
  window.sirAttachments.count = 0;
  message.form.dispatchEvent(new Event('attachmentschange'));
  assert.equal(send['data-ready'], false);
});

test('speech starts on playback and ignores callbacks from the cancelled utterance', () => {
  const p = player();
  p.click();
  const first = p.lines[0];
  assert.deepEqual(p.events, []);
  first.onstart();
  first.onboundary();
  p.click();
  p.click();
  const second = p.lines[1];
  second.onstart();
  first.onboundary();
  first.onend();
  assert.equal(p.play.textContent, 'Stop speaking');
  second.onerror();
  assert.equal(p.play.textContent, 'Read aloud');
  assert.deepEqual(p.events, [true,'pulse',false,true,false]);
});

test('dictation and page exit stop playback even when cancel sends no event', () => {
  const p = player();
  p.click();
  p.lines[0].onstart();
  p.microphone.dataset.capturing = 'true';
  p.microphone.dispatchEvent(new Event('capturechange'));
  p.lines[0].onstart();
  assert.equal(p.play.disabled, true);
  delete p.microphone.dataset.capturing;
  p.microphone.dispatchEvent(new Event('capturechange'));
  p.click();
  p.lines[1].onstart();
  p.window.dispatchEvent(new Event('pagehide'));
  assert.deepEqual(p.events, [true,false,true,false]);
});

test('reduced motion redraws static states, hidden tabs suspend, resume has one loop', () => {
  const window = {};
  const document = new EventTarget();
  const media = Object.assign(new EventTarget(), {matches:true});
  const frames = new Set();
  let draws = 0;
  let strokes = 0;
  let now = 0;
  let resize;
  const ctx = {setTransform(){}, clearRect(){ draws++; }, translate(){}, fillRect(){},
    save(){}, restore(){}, beginPath(){}, closePath(){}, lineTo(){}, stroke(){ strokes++; },
    createLinearGradient:() => ({addColorStop(){}}),
    createRadialGradient:() => ({addColorStop(){}})};
  const canvas = {clientWidth:320, clientHeight:225, getContext:() => ctx};
  vm.runInNewContext(source('presence'), {
    window, document, matchMedia:() => media, performance:{now:()=>now}, devicePixelRatio:3,
    ResizeObserver:class {constructor(callback){ resize = callback; } observe(){}},
    requestAnimationFrame:() => { const id = Symbol(); frames.add(id); return id; },
    cancelAnimationFrame:id => frames.delete(id)
  });
  const field = window.sirPresence(canvas, {getAnimations:() => []});
  assert.equal(canvas.width, 640);
  for (const phase of ['listening','transcribing','idle','thinking']) field.set(phase);
  assert.equal(strokes, 0);
  field.set('speaking');
  assert.ok(strokes > 0);
  field.word();
  assert.equal(draws, 6);
  assert.equal(frames.size, 0);
  media.matches = false;
  media.dispatchEvent(new Event('change'));
  field.set('idle');
  function transition() {
    for (let i=0; i<36; i++) {
      now += 1000/60;
      canvas.clientWidth++;
      strokes = 0;
      resize();
    }
  }
  transition();
  assert.equal(strokes, 0);
  field.set('speaking');
  transition();
  assert.ok(strokes > 0);
  field.set('idle');
  transition();
  assert.equal(strokes, 0);
  assert.equal(frames.size, 1);
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  field.set('listening');
  assert.equal(frames.size, 0);
  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(frames.size, 1);
  media.matches = true;
  media.dispatchEvent(new Event('change'));
  assert.equal(frames.size, 0);
});

test('a short wait skips the watch and a longer wait leads into a silent handoff', async () => {
  const {acting} = await import('../tools/butler/acting.mjs');
  const actor = acting();
  const idle = actor.pose(0);
  actor.set('thinking', 1);
  assert.equal(actor.pose(1.2).watch, 0);
  const check = actor.pose(2);
  assert.equal(check.watch, 1);
  assert.ok(check.dy < 0 && check.nod > 0);
  actor.set('idle', 2);
  actor.present('split', 2);
  assert.equal(actor.pose(2).y, check.y);
  const offer = actor.pose(2.7);
  assert.equal(offer.watch, 0);
  assert.ok(offer.x < -3 && offer.y > -2 && offer.dx < 0);
  assert.equal(offer.jaw, 0);
  assert.equal(actor.pose(4).x, idle.x);
  for (const layout of ['shelf','stack','board']) {
    actor.present(layout, 5);
    const glance = actor.pose(5.7);
    assert.equal(glance.dy > 0, layout === 'board');
    assert.equal(glance.jaw, 0);
    actor.pose(7);
  }
});

test('dictation interrupts the speaking gesture and word events do not reopen the mouth', async () => {
  const {acting} = await import('../tools/butler/acting.mjs');
  const actor = acting();
  actor.set('speaking', 0);
  const cadence = actor.pose(2);
  actor.word(2);
  const word = actor.pose(2);
  assert.ok(word.jaw > cadence.jaw && cadence.jaw > 0);
  assert.equal(word.point, 1);
  actor.set('listening', 2);
  actor.word(2.05);
  const stop = actor.pose(2.1);
  assert.equal(stop.jaw, 0);
  assert.equal(stop.y, word.y);
  assert.ok(actor.pose(2.55).point < .1);
  assert.ok(actor.pose(3.3).lean > 0);
  const still = actor.pose(4, true);
  actor.set('speaking', 4);
  actor.word(4.5);
  assert.deepEqual(actor.pose(5, true), still);
});

test('changing dashboards during playback leaves the current gesture intact', async () => {
  const {acting} = await import('../tools/butler/acting.mjs');
  const actor = acting();
  actor.set('speaking', 0);
  const mid = actor.pose(2);
  actor.present('split', 2);
  assert.deepEqual(actor.pose(2), mid);
});

test('a late renderer receives only the latest active handoff at its original time', async () => {
  for (const event of ['ready','expired','interrupted','focus','reduce']) {
    let now = 30, resolve;
    const pending = new Promise(done => { resolve = done; });
    const window = {WebGL2RenderingContext:class {}};
    const document = new EventTarget();
    const media = Object.assign(new EventTarget(), {matches:false});
    const ctx = {setTransform(){}, clearRect(){}, translate(){}, fillRect(){},
      createRadialGradient:() => ({addColorStop(){}})};
    const canvas = {clientWidth:320, clientHeight:225, parentElement:{}, getContext:()=>ctx};
    vm.runInNewContext(source('presence'), {
      window, document, matchMedia:()=>media, performance:{now:()=>now}, devicePixelRatio:1,
      ResizeObserver:class {observe(){}}, requestAnimationFrame(){}, cancelAnimationFrame(){}
    });
    const field = window.sirPresence(canvas, {getAnimations:()=>[]}, ()=>pending);
    field.present('board');
    now = 55;
    field.present('split');
    now = event === 'expired' ? 2500 : 80;
    if (event === 'interrupted') { field.set('listening'); field.set('idle'); }
    if (event === 'focus') field.present('focus');
    if (event === 'reduce') { media.matches = true; media.dispatchEvent(new Event('change')); }
    const calls = [];
    resolve({createButler:()=>({set(){}, draw(){}, present:(...args)=>calls.push(args)})});
    await new Promise(done=>setImmediate(done));
    assert.deepEqual(calls, event === 'ready' ? [['split',.055]] : [], event);
  }
});

test('cancelling a split handoff settles the arm before its original hold ends', async () => {
  const {acting} = await import('../tools/butler/acting.mjs');
  const actor = acting();
  const idle = actor.pose(0);
  actor.present('split', 1);
  const extended = actor.pose(1.59);
  actor.present('focus', 1.59);
  assert.equal(actor.pose(1.59).y, extended.y);
  assert.equal(actor.pose(2.04).y, idle.y);
});

test('opening history cancels the previous shelf glance', async () => {
  const {acting} = await import('../tools/butler/acting.mjs');
  const actor = acting();
  const idle = actor.pose(0);
  actor.present('shelf', 1);
  assert.ok(actor.pose(1.6).dy < 0);
  actor.present('focus', 1.6);
  assert.ok(Math.abs(actor.pose(2.05).dy - idle.dy) < 1e-8);
});

test('turning motion back on does not replay a handoff from the previous layout', async () => {
  const {acting} = await import('../tools/butler/acting.mjs');
  const actor = acting();
  const idle = actor.pose(0);
  actor.present('split', 1);
  assert.ok(actor.pose(1.6).x < -3);
  actor.pose(1.61, true);
  assert.equal(actor.pose(1.68).x, idle.x);
});

async function askFixture(chunks, streaming = true, checkPending, request = {}) {
  const stages = [];
  let send, reply, status, controller;
  const button = {scrollIntoView() {}, toggleAttribute(name, state) { this[name] = state; }};
  const form = {
    dataset:{}, after(node){ status = node; }, querySelector:() => button,
    addEventListener(type, fn) { if (type === 'submit') send = fn; },
  };
  const thread = {append(_, answer) { reply = answer; }, setAttribute() {}};
  const elements = {'#sir-message':{form, value:request.text || 'Check GitHub', focus() {}}, '#thread':thread};
  const document = Object.assign(new EventTarget(), {
    querySelector:id => elements[id],
    // This fixture deliberately runs without team.js.
    querySelectorAll:selector => selector.includes('li[data-specialist]') ? [{dataset:{specialist:'catalog'}}] : [],
    createElement() {
      return {
        setAttribute(){}, scrollIntoView(){}, matches:() => false, cloneNode(){return this;},
        querySelectorAll:() => [], querySelector:selector => request.rejected && selector.includes('[data-no-history]') ? {} : null,
        replaceChildren(...items) {
          if (this === status) {
            this.items = items;
            stages.push(items.map(item => item.textContent));
          }
          else this.textContent = items.join('');
        },
      };
    },
  });
  const fetch = async (_, options) => {
    assert.equal(options.headers.Accept, 'application/x-ndjson');
    return new Response(new ReadableStream({
      start(stream) { controller = stream; },
    }), {headers:{'Content-Type':streaming ? 'application/x-ndjson' : 'text/html'}});
  };
  class DOMParser {
    parseFromString(html) {
      return {querySelector:id => id === '#answer' ? {textContent:html, childNodes:[html]} : null};
    }
  }
  const window = Object.assign(new EventTarget(),{sirSession:{history:[],record:turn=>request.turn=turn}});
  vm.runInNewContext(source('home'), {window, document, fetch, TextDecoderStream,
    DOMParser, URLSearchParams, FormData:class {}});
  assert.equal(button['data-ready'], true);
  const done = send({preventDefault() {}});
  assert.equal(button['data-ready'], false);
  for (const chunk of chunks) {
    if (chunk === null) {
      await new Promise(resolve => setImmediate(resolve));
      checkPending(status);
    } else controller.enqueue(new TextEncoder().encode(chunk));
  }
  controller.close();
  await done;
  assert.equal(button.disabled, false);
  return {stages, text:reply.textContent};
}

test('Ask reads split activity and reply lines and clears the final orb', async () => {
  const result = await askFixture(['{"integra','tion":"GitHub"}\n{"integration":"Mail"}\n{"html":"Re',null, 'ady"}\n'], true, status => {
    assert.equal(status.className, 'sir-activity');
    assert.equal(status.items[0].className, 'sir-work connection');
    assert.equal(status.items[0].textContent, 'Mail');
  });
  assert.deepEqual(result, {stages:[['GitHub'], ['Mail'], []], text:'Ready'});
});

test('a truncated reply clears activity and reports the interruption', async () => {
  const result = await askFixture(['{"integration":"Calendar"}\n{"html":']);
  assert.deepEqual(result.stages, [['Calendar'], []]);
  assert.match(result.text, /Unable to reach/);
});

test('failed and rejected action turns never reach memory or model context', async () => {
  const valid = {};
  await askFixture(['Ready'],false,null,valid);
  assert.equal(valid.turn.sir,'Ready');
  const offline = {text:'Draft an email to offline@example.org'};
  await askFixture(['{"html":'],true,null,offline);
  assert.equal(offline.turn,undefined);
  const oversized = {text:'Draft an email to a@example.org saying '+'界'.repeat(400),rejected:true};
  await askFixture(['Too long'],false,null,oversized);
  assert.equal(oversized.turn,undefined);
});

test('a plain HTML response still reaches the reply without an orb', async () => {
  assert.deepEqual(await askFixture(['Ready'], false), {stages:[], text:'Ready'});
});

test('a reduced-motion image handoff keeps the preview private and clears a missing output', async () => {
  const window = {};
  const elements = [];
  const document = { createElement(tag) {
    const node = {tag, dataset:{}, append(){}, setAttribute(){}, remove(){ this.removed = true; }};
    elements.push(node);
    return node;
  }};
  vm.runInNewContext(source('image-preview'), {
    window, document, matchMedia:() => ({matches:true, removeEventListener(){}}), clearTimeout,
  });
  const result = window.sirImagePreview({append(){}}, 'Studio', 'Draw a bird');
  assert.equal(result.box.dataset.private, 'true');
  await result.revealImage(null);
  assert.equal(elements.find(n => n.tag === 'div').removed, true);
  assert.match(elements.find(n => n.tag === 'figcaption').textContent, /no supported PNG/);
});

test('clear chat stops ordinary playback even outside hands-free mode', () => {
  const p = player();
  p.click();
  p.lines[0].onstart();
  p.window.dispatchEvent(new Event('sir-clear-chat'));
  assert.deepEqual(p.events,[true,false]);
});
