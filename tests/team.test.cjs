const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const team = fs.readFileSync(__dirname + '/../dashboard/team.js', 'utf8');
const specialist = fs.readFileSync(__dirname + '/../dashboard/specialist.js', 'utf8');

function fixture(block = false) {
  const dispatched = [], workers = [];
  class Worker {
    constructor(url) {
      if (block) throw Error('Disabled');
      assert.equal(url, 'specialist.js');
      workers.push(this);
    }
    postMessage(data) {
      dispatched.push(data);
      const self = { postMessage: result => { this.result = result; } };
      vm.runInNewContext(specialist, {self});
      self.onmessage({data: structuredClone(data)});
    }
    finish() { this.onmessage({data: this.result}); }
    terminate() { this.stopped = true; }
  }
  const window = {addEventListener(name, fn) { this[name] = fn; }};
  const document = {createElement: () => ({append() {}, prepend(face){ this.face = face; }, style:{}, setAttribute(){}})};
  const view = {
    lines: [],
    append(line) {
      this.lines.push(line);
      this.textContent += line.textContent || '';
    },
    prepend(face){ this.face = face; }, replaceChildren() {}, dataset:{review:JSON.stringify({
    issues:[{tag:'project.lockfiles',count:3}],
    schedules:[{paused:true,running:false,due:true}],
  })}};
  const timers = [];
  vm.runInNewContext(team, {Worker, window, document, setTimeout: fn => timers.push(fn), clearTimeout() {}});
  view.timeout = () => timers.at(-1)();
  window.sirWorkspace = {askFromBriefing(text) { view.prompt = text; }};
  return {team:window.sirTeam, view, workers, dispatched, hide:window.pagehide, window};
}

test('independent dispatch, bounded input and a dependent reviewer', async () => {
  const {team, view, workers, dispatched} = fixture();
  const stages = [];
  const task = team.assign(view, names => stages.push([...names]));
  assert.deepEqual(stages.at(-1), ['triage', 'schedule']);
  assert.deepEqual(dispatched.map(x => x.owner), ['triage','schedule']);
  assert.deepEqual(Object.keys(dispatched[0].input[0]), ['tag','count']);
  assert.deepEqual(Object.keys(dispatched[1].input[0]), ['paused','running','due']);
  workers[1].finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(stages.at(-1), ['triage']);
  assert.equal(workers.length, 2);
  workers[0].finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(stages.at(-1), ['review']);
  assert.equal(dispatched[2].owner, 'review');
  assert.equal(dispatched[2].input.issues.detail, undefined);
  assert.equal(dispatched[2].input.timers.due, 0);
  workers[2].finish();
  await task;
  assert.deepEqual(stages.at(-1), []);
  assert.ok(workers.every(worker => worker.stopped));
  assert.equal(team.recall('@triage details',view),true);
  assert.match(view.textContent,/3 occurrences/);
  assert.equal(view.face.style.backgroundPositionX,team.avatar('triage').style.backgroundPositionX);
  assert.equal(team.recall('@review status',view),true);
  assert.match(view.textContent,/matching lockfile/);
  assert.equal(team.recall('@review run',view),false);
});

test('missing worker support blocks dispatch without a substitute', async () => {
  const {team, view, dispatched} = fixture(true);
  await team.assign(view);
  assert.equal(dispatched.length, 0);
  assert.match(view.textContent,/unavailable/);
  assert.deepEqual(view.lines.map(line => line.face.style.backgroundPositionX),
    ['triage','schedule','review'].map(name => team.avatar(name).style.backgroundPositionX));
  team.recall('@review details',view);
  assert.match(view.textContent,/Cancelled/);
});

test('a failed dependency stops the other worker and prevents review', async () => {
  const {team, view, workers} = fixture();
  const task = team.assign(view);
  workers[0].onerror();
  await task;
  assert.equal(workers.length, 2);
  assert.ok(workers.every(worker => worker.stopped));
  assert.match(view.textContent,/unavailable/);
});

test('earlier failures are historical and absence of failures is scoped', () => {
  function run(owner, input) {
    let output;
    const self = {postMessage: value => { output = value; }};
    vm.runInNewContext(specialist, {self});
    self.onmessage({data: {owner, input}});
    return output;
  }
  const timers = run('schedule', []);
  const history = run('triage', [{tag:'history',count:1}]);
  assert.match(run('review', {issues:history, timers}).detail, /may already be resolved/);
  assert.match(run('review', {issues:run('triage',[]), timers}).detail, /No failure or scheduling action/);
});

test('spoken aliases distinguish unavailable storage from an empty schedule', async () => {
  const {team, workers, view} = fixture();
  view.dataset.review = JSON.stringify({issues:[{tag:'storage_unavailable',count:1}],schedules:[]});
  const task = team.assign(view);
  workers[1].finish();
  workers[0].finish();
  await new Promise(resolve => setImmediate(resolve));
  workers[2].finish();
  await task;
  for (const phrase of ['@schedule details','Sir, schedule details.', 'please at schedule report']) {
    assert.ok(team.recall(phrase, view));
    assert.match(view.textContent, /unavailable/);
  }
  assert.ok(team.recall('at triage details', view));
  assert.match(view.textContent, /SQLite/);
});

test('review timeout preserves completed individual reports', async () => {
  const {team, workers, view} = fixture();
  const task = team.assign(view);
  workers[0].finish();
  workers[1].finish();
  await new Promise(resolve => setImmediate(resolve));
  view.timeout();
  await task;
  assert.match(view.textContent, /incomplete.*review unavailable/);
  assert.ok(team.recall('@triage details', view));
  assert.match(view.textContent, /matching lockfile/);
  assert.ok(team.recall('@schedule details', view));
  assert.match(view.textContent, /1 paused/);
});

test('cached navigation cancels ongoing work and preserves completed snapshots', async () => {
  const {team, view, workers, hide} = fixture();
  const task = team.assign(view);
  hide({persisted:true});
  await task;
  assert.ok(workers.every(w => w.stopped));
  assert.match(view.textContent, /cancelled on navigation/);
  const completed = fixture();
  const review = completed.team.assign(completed.view);
  completed.workers[0].finish();
  completed.workers[1].finish();
  await new Promise(resolve => setImmediate(resolve));
  completed.workers[2].finish();
  await review;
  completed.team.cancel(completed.view);
  completed.hide({persisted:true});
  completed.team.recall('@triage details',completed.view);
  assert.match(completed.view.textContent,/3 occurrences/);
  completed.team.forget();
  completed.team.recall('@triage details',completed.view);
  assert.match(completed.view.textContent,/review this project first/);
});

test('built-in specialists have distinct faces and registry aliases are stable', () => {
  const {team} = fixture();
  const face = name => team.avatar(name).style.backgroundPositionX;
  const builtins = ['triage','schedule','review','catalog','operations','codex','claude','opencode'];
  assert.equal(new Set(builtins.map(face)).size, builtins.length);
  assert.equal(face('my-writer'), fixture().team.avatar('my-writer').style.backgroundPositionX);
  assert.ok(!builtins.map(face).includes(face('my-writer')));
});

test('briefing runs local checks in parallel, then reviews scoped counters only', async () => {
  const {team, view, workers, dispatched} = fixture();
  view.dataset.review = JSON.stringify({issues:[],schedules:[],queue:{pending:3,active:1}});
  const job = team.assign(view);
  assert.deepEqual(dispatched.map(item=>item.owner),['triage','schedule','approvals']);
  workers[1].finish();
  workers[0].finish();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(workers.length,3);
  workers[2].finish();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(dispatched[3].owner,'review');
  assert.deepEqual(Object.keys(dispatched[3].input.queue),['pending','active']);
  assert.equal(workers[3].result.target,'runs');
  workers[3].finish();
  await job;
  view.lines.at(-1).onclick();
  assert.equal(view.prompt,'Request summary');
  assert.ok(team.recall('Approval details',view));
  assert.match(view.textContent,/3 awaiting approval and 1 active/);
  assert.ok(team.recall('Review details',view));
  assert.match(view.textContent,/Review pending requests/);
  team.forget();
  for (const command of ['@approval status','@approvals report','at approval details']) {
    assert.equal(team.recall(command,view),false);
  }
  team.recall('Approval details',view);
  assert.match(view.textContent,/briefing first/);
});

test('issue and routine advice open in the current conversation', async () => {
  for (const paused of [true,false,null]) {
    const issues = paused === null ? [{tag:'project.lockfiles',count:1}] : [];
    const {team,view,workers} = fixture();
    view.dataset.review = JSON.stringify({issues,schedules:[{paused,due:true,running:false}],queue:{pending:0,active:0}});
    const job = team.assign(view);
    workers.forEach(worker=>worker.finish());
    await new Promise(resolve=>setImmediate(resolve));
    workers[3].finish();
    await job;
    view.lines.at(-1).onclick();
    assert.equal(view.prompt,issues.length ? 'What needs attention?' : 'List routines');
  }
});

test('basic chat offers a follow-up phrase without the adaptive workspace', async () => {
  const {team,view,workers,window} = fixture();
  delete window.sirWorkspace;
  view.dataset.review = JSON.stringify({issues:[],schedules:[],queue:{pending:1,active:0}});
  const job = team.assign(view);
  workers.forEach(worker=>worker.finish());
  await new Promise(resolve=>setImmediate(resolve));
  workers[3].finish();
  await job;
  assert.match(view.lines.at(-1).textContent,/Ask Sir “Request summary”/);
  assert.equal(view.lines.at(-1).onclick,undefined);
});

test('project prompts respect local time, snooze, quiet mode and priority', () => {
  const {team} = fixture();
  const morning = new Date(2026,1,1,8,0);
  const daily = {mode:'daily',time:'08:00',until:0};
  const prefs = {mode:'alerts',time:'08:00',until:0};
  const status=(facts={},options=prefs)=>team.briefingState(facts,options,morning);
  assert.equal(status(),null);
  assert.equal(status(null),null);
  assert.equal(status({},daily).daily,true);
  assert.equal(status({},{...daily,time:'08:01'}),null);
  assert.equal(status({issues:3},{...daily,mode:'off'}),null);
  assert.equal(status({pending:1},{...prefs,until:morning.getTime()+1}),null);
  assert.match(status({pending:1},{...prefs,until:+morning}).title,/approval/);
  assert.match(status({issues:2,pending:1}).title,/attention/);
  assert.match(status({routines:null,issues:1}).title,/offline/);
  assert.match(status({paused:1,due:2}).title,/paused/);
  assert.match(status({due:2}).title,/due/);
});

test('an unavailable approvals worker cannot produce an all-clear report', async () => {
  const {team,view,workers} = fixture();
  view.dataset.review = JSON.stringify({issues:[],schedules:[],queue:{pending:1,active:0}});
  const job = team.assign(view);
  workers[2].onerror();
  await job;
  assert.ok(workers.every(worker=>worker.stopped));
  assert.equal(workers.length,3);
  assert.match(view.textContent,/incomplete/);
  team.recall('approval report',view);
  assert.match(view.textContent,/unavailable/);
});
