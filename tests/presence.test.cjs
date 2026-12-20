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
  const answer = {innerText:'Ready', textContent:'Ready', append(){}};
  const form = Object.assign(new EventTarget(), {querySelector:() => ({})});
  const elements = {'#sir-message':{form}, '#answer':answer, '#sir-voice':microphone,
    '#thread':{querySelectorAll:() => [play]}};
  const window = Object.assign(new EventTarget(), {
    speechSynthesis:{getVoices:() => [{localService:true, lang:'en'}],
      speak:line => lines.push(line), cancel(){}},
    sirWorkspace:{playback:value => events.push(value), word:() => events.push('pulse')}
  });
  const document = {querySelector:id => elements[id], querySelectorAll:() => [], createElement:() => play};
  vm.runInNewContext(source('home'), {window, document, SpeechSynthesisUtterance:class {}});
  return {events, lines, microphone, play, window, click:() => play.dispatchEvent(new Event('click'))};
}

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
  const ctx = {setTransform(){}, clearRect(){ draws++; }, translate(){}, fillRect(){},
    createRadialGradient:() => ({addColorStop(){}})};
  const canvas = {clientWidth:320, clientHeight:225, getContext:() => ctx};
  vm.runInNewContext(source('presence'), {
    window, document, matchMedia:() => media, performance, devicePixelRatio:3,
    ResizeObserver:class {observe(){}},
    requestAnimationFrame:() => { const id = Symbol(); frames.add(id); return id; },
    cancelAnimationFrame:id => frames.delete(id)
  });
  const field = window.sirPresence(canvas, {getAnimations:() => []});
  assert.equal(canvas.width, 640);
  for (const phase of ['listening','transcribing','idle','thinking','speaking']) field.set(phase);
  field.word();
  assert.equal(draws, 6);
  assert.equal(frames.size, 0);
  media.matches = false;
  media.dispatchEvent(new Event('change'));
  field.set('idle');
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
