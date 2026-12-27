const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = name => fs.readFileSync(__dirname + '/../dashboard/' + name + '.js','utf8');

// Basic chat, no adaptive workspace. Execute the actual worker handlers in isolated contexts.
async function run({offline = false, failReview = false, prompt = 'Check my project then my inbox', workspace} = {}) {
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.dataset = {};
      this.style = {};
      this.isConnected = true;
    }
    append(...nodes) { this.children.push(...nodes); }
    prepend(node) { this.children.unshift(node); }
    replaceChildren(...nodes) { this.children = nodes; this.textContent = ''; }
    setAttribute() {}
    all() { return [this,...this.children.flatMap(n => n.all?.() || [])]; }
    querySelector(selector) {
      if (selector === '[data-review]') return this.all().find(n => n.dataset.review);
      if (selector === '[data-connection]') return this.all().find(n => n.dataset.connection);
    }
    button(label) { return this.all().find(n => n.tag === 'button' && n.textContent === label); }
  }
  class Worker {
    terminate() {}
    postMessage(data) {
      queueMicrotask(() => {
        if (failReview && data.owner === 'review') return this.onerror();
        const self = {postMessage:result => this.onmessage({data:result})};
        vm.runInNewContext(source('specialist'),{self});
        self.onmessage({data});
      });
    }
  }
  class DOMParser {
    parseFromString(html) {
      const row = new Element('div');
      if (html === 'project') row.dataset.review = JSON.stringify({
        issues:[{tag:offline ? 'storage_unavailable' : 'history',count:1}],
        schedules:[],queue:{pending:1,active:0},
      });
      else Object.assign(row.dataset,{connection:'mail',count:'1'});
      return {body:{childNodes:[row]}};
    }
  }
  const reads = [], followups = [];
  const window = new EventTarget();
  window.sirWorkspace = workspace;
  const context = {
    window,document:{createElement:tag => new Element(tag)},Worker,DOMParser,
    AbortController,URLSearchParams,TextDecoder,setTimeout,clearTimeout,setInterval,clearInterval,
    fetch:async (path,{body}) => {
      const [id] = body.getAll('checks[]');
      reads.push(id);
      if (id === 'earnings') {
        const line = JSON.stringify({id,earnings:{week:[0,0,0,0,0,0,12000]}})+'\n';
        if (workspace?.stopBeforeClose) {
          return new Response(new ReadableStream({start(controller) {
            controller.enqueue(new TextEncoder().encode(line));
            setImmediate(() => {
              view.button('Stop checks').onclick();
              controller.close();
            });
          }}));
        }
        return new Response(line);
      }
      if (id === 'mail' && workspace?.stopOnMail) {
        workspace.stopOnMail = false;
        view.button('Stop checks').onclick();
        throw Error('Stopped');
      }
      return new Response(JSON.stringify({id,html:id})+'\n');
    },
  };
  for (const script of ['team','plans']) vm.runInNewContext(source(script),context);
  const view = new Element('article');
  window.sirPlans.handle(prompt,view,{
    begin:()=>true,end(){},ask:prompt => followups.push(prompt),
  });
  const task = view.button('Run checks').onclick();
  if (workspace) workspace.view = view;
  await task;
  return {view,reads,followups,text:view.all().map(el => el.textContent).join(' ')};
}

test('storage unavailable blocks the next account while preserving a retry', async () => {
  const {view,reads,text} = await run({offline:true});
  assert.deepEqual(reads,['project']);
  assert.ok(view.button('Retry unfinished'));
  assert.match(text,/Schedule unavailable/);
  assert.match(text,/Blocked/);
});

test('failed reviewer keeps partial specialist reports', async () => {
  const {view,reads,text} = await run({failReview:true});
  assert.deepEqual(reads,['project']);
  assert.ok(view.button('Retry unfinished'));
  assert.match(text,/1 awaiting approval/);
  assert.match(text,/Project workers unavailable/);
});

test('historical alerts allow follow-ups in basic chat without inert widget controls', async () => {
  const {view,reads,followups} = await run();
  assert.deepEqual(reads,['project','mail']);
  assert.equal(view.button('View widgets'),undefined);
  view.button('Ask about Unread mail').onclick();
  view.button('Ask about Project review').onclick();
  assert.deepEqual(followups,['Check my inbox','Brief me']);
});

test('personalized morning preview still links to the full project report', async () => {
  const {view,followups} = await run({prompt:'Morning briefing'});
  view.button('Full project briefing').onclick();
  assert.deepEqual(followups,['Give me a briefing']);
});

test('finishing a complete run removes Stop before refreshing widgets', async () => {
  let refreshed = false;
  const workspace = {refreshChecks(signal) {
    refreshed = true;
    assert.equal(signal.aborted,false);
    assert.equal(this.view.button('Stop checks'),undefined);
  }};
  const {view} = await run({workspace});
  assert.equal(refreshed,true);
  assert.equal(view.button('Resume checks'),undefined);
});

test('editing a blocked run reopens its preview without starting a read', async () => {
  const {view,reads} = await run({offline:true});
  view.button('Edit checks').onclick();
  assert.ok(view.button('Run checks'));
  view.button('×').onclick({preventDefault(){}});
  assert.equal(view.button('×'),undefined);
  assert.deepEqual(reads,['project']);
});

test('stopped plans retain new earnings but defer stale widget follow-ups until resume', async () => {
  const workspace = {stopOnMail:true,amount:50,refreshChecks() { this.amount = 120; }};
  const {view,reads,text} = await run({workspace,prompt:'Checklist for earnings then inbox'});
  assert.match(text,/\$120\.00/);
  assert.equal(workspace.amount,50);
  assert.equal(view.button('View widgets'),undefined);
  assert.equal(view.button('Ask about Weekly earnings').disabled,true);
  await view.button('Resume checks').onclick();
  assert.equal(workspace.amount,120);
  assert.equal(view.button('Ask about Weekly earnings').disabled,false);
  assert.ok(view.button('View widgets'));
  assert.deepEqual(reads,['earnings','mail','mail']);
});

test('Stop after the final packet defers completion until resume without another read', async () => {
  const workspace = {stopBeforeClose:true,amount:50,refreshChecks() { this.amount = 120; }};
  const {view,reads,text} = await run({workspace,prompt:'Checklist for earnings'});
  assert.match(text,/Stopped before finishing/);
  assert.equal(workspace.amount,50);
  assert.equal(view.button('Save checklist'),undefined);
  assert.equal(view.button('View widgets'),undefined);
  assert.equal(view.button('Ask about Weekly earnings').disabled,true);
  await view.button('Resume checks').onclick();
  assert.equal(workspace.amount,120);
  assert.ok(view.button('View widgets'));
  assert.deepEqual(reads,['earnings']);
});
