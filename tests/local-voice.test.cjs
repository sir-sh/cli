const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(__dirname + '/../dashboard/local-voice.js', 'utf8');

function page(support) {
  const button = { dataset: {}, addEventListener(_, fn) { this.click = fn; }, dispatchEvent() {} };
  const input = { value: '', focus() {} };
  const status = {};
  let started;
  class Local {
    static async available(options) { return options.processLocally ? support : 'unavailable'; }
    start() { started = this; }
    abort() {}
  }
  Local.prototype.processLocally = false;
  const elements = {'#sir-message': input, '#sir-voice-status': status, '#sir-voice': button};
  const window = { SpeechRecognition: support ? Local : undefined, addEventListener() {} };
  const document = { querySelector: id => elements[id], addEventListener() {} };
  vm.runInNewContext(source, { window, document, Event, TextEncoder, setTimeout, clearTimeout });
  return { button, input, status, started: () => started };
}

test('absent or missing local support keeps capture off', async () => {
  assert.equal(page().button.hidden, true);
  const p = page('downloadable');
  await p.button.click();
  assert.equal(p.started(), undefined);
  assert.match(p.status.textContent, /unavailable/);
});

test('dictation requires local mode and returns only a reviewable final transcript', async () => {
  const p = page('available');
  await p.button.click();
  assert.equal(p.started().processLocally, true);
  assert.equal(p.button.dataset.capturing, 'true');
  assert.equal(p.button.dataset.phase, undefined);
  p.started().onstart();
  assert.equal(p.button.dataset.phase, 'listening');
  const result = {0: { transcript: 'status' }, isFinal: false};
  p.started().onresult({results: [result], resultIndex: 0});
  assert.equal(p.input.value, '');
  result.isFinal = true;
  p.started().onresult({results: [result], resultIndex: 0});
  assert.equal(p.input.value, 'status');
  assert.equal(p.button.dataset.phase, undefined);
  assert.equal(p.button.dataset.capturing, undefined);
});

test('cancel ignores late transcripts', async () => {
  const p = page('available');
  await p.button.click();
  await p.button.click();
  p.started().onstart();
  assert.equal(p.button.dataset.phase, undefined);
  p.started().onresult({results: [{isFinal:true, 0:{transcript:'run hello'}}], resultIndex:0});
  assert.equal(p.input.value, '');
});

test('sentence punctuation is removed from editable dictation before review', async () => {
  for (const phrase of ['Run hello', 'Find hello']) {
    const p = page('available');
    await p.button.click();
    p.started().onresult({results: [{isFinal:true, 0:{transcript:phrase + '.'}}], resultIndex:0});
    assert.equal(p.input.value, phrase);
  }
});

test('speech boundaries drive dictation feedback only during an active turn', async () => {
  const p = page('available');
  await p.button.click();
  const recognizer = p.started();
  recognizer.onspeechstart();
  assert.equal(p.button.dataset.phase, 'listening');
  recognizer.onspeechend();
  assert.equal(p.button.dataset.phase, 'transcribing');
  await p.button.click();
  recognizer.onspeechstart();
  recognizer.onspeechend();
  assert.equal(p.button.dataset.phase, undefined);
});
