const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(__dirname + '/../dashboard/session.js','utf8');

function page(store, project = 'local') {
  const thread = {rows:[],before(){},getAttribute(){return 'false'},append(...items){this.rows.push(...items)},replaceChildren(){this.rows=[]}};
  const controls = [];
  const document = {
    querySelector: id => id === '#thread' ? thread : {dataset:{workspace:project}},
    createElement: () => ({append(...items){controls.push(...items)},setAttribute(k,v){this[k]=v}}),
  };
  const window = Object.assign(new EventTarget(),{sirPlans:require('../dashboard/plans.js'),sirLayout:require('../dashboard/layout.js')});
  const localStorage = {getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
  vm.runInNewContext(source,{window,document,Event,localStorage,confirm:()=>true});
  return {session:window.sirSession, thread, remember:controls[0], clear:controls[1], window};
}

test('project memory is optional, bounded and restorable as plain text with repetition hints', () => {
  const store = new Map();
  const a = page(store);
  a.session.record({user:'private',sir:'first'});
  assert.equal(store.size,0);
  a.remember.onclick();
  for(let i=0;i<33;i++) a.session.record({user:'<img>'+i,sir:'turn '+i});
  assert.equal(a.session.repeat('mean-4'),false);
  assert.equal(page(store,'other').session.history.length,0);
  const b = page(store);
  assert.equal(b.thread.rows.length,60);
  assert.equal(b.thread.rows[0].textContent,'<img>3');
  assert.equal(b.session.history.length,5);
  assert.equal(b.session.repeat('mean-4'),true);
  assert.equal(b.session.repeat('mean-4'),false);
  b.clear.onclick();
  assert.equal(page(store).thread.rows.length,0);
  b.remember.onclick();
  assert.equal(store.size,0);
});

test('another tab cannot erase a transcript or detach a running handoff on storage change', () => {
  const store = new Map();
  const a = page(store);
  a.remember.onclick();
  const b = page(store);
  const cancel = {textContent:'Stop agent'};
  b.thread.append(cancel);
  a.session.record({user:'Saved',sir:'Yes'});
  b.window.dispatchEvent(Object.assign(new Event('storage'),{key:'sir.chat.v1.local'}));
  assert.equal(b.remember.disabled,true);
  assert.equal(b.thread.rows[0],cancel);
  b.session.record({user:'Second',sir:'No'});
  assert.equal(page(store).session.history[0].user,'Saved');
});

test('clearing after a quota failure deletes the previous persisted copy', () => {
  const store = new Map();
  const a = page(store);
  a.remember.onclick();
  a.session.record({user:'Saved',sir:'Yes'});
  store.set = () => { throw Error('Quota'); };
  a.session.record({user:'Unsent',sir:'No'});
  a.clear.onclick();
  assert.equal(page(store).session.history.length,0);
  assert.equal(store.size,0);
});

test('opt-in never includes an already submitted question and opt-out is immediate', () => {
  const store = new Map();
  const a = page(store);
  a.thread.getAttribute = ()=>'true';
  a.remember.onclick();
  a.session.record({user:'Earlier',sir:'No'});
  assert.equal(store.size,0);
  a.thread.getAttribute = ()=>'false';
  a.remember.onclick();
  assert.ok(![...store.values()][0].includes('Earlier'));
  a.thread.getAttribute = ()=>'true';
  a.remember.onclick();
  assert.equal(store.size,0);
});

test('only opt-in, validated, repeated checklists survive reload, forget and clear', () => {
  const store = new Map();
  const a = page(store);
  a.session.learn('project+builds',true);
  assert.equal(store.size,0);
  a.remember.onclick();
  assert.equal(a.session.learn('project>mail'),false);
  const b = page(store);
  assert.equal(b.session.learn('project>mail'),true);
  assert.equal(b.session.learn('project>mail'),false);
  assert.equal(page(store).session.learn('project>mail'),false);
  assert.equal(b.session.learn('send personal message',true),false);
  assert.equal(b.session.scripts().join(),'project>mail');
  assert.equal(page(store,'other').session.scripts().length,0);
  b.session.removeScript('project>mail');
  assert.equal(page(store).session.scripts().length,0);
  b.session.learn('earnings',true);
  b.clear.onclick();
  assert.equal(page(store).session.scripts().length,0);
});

test('assignment snapshots are explicit, bounded and isolated from model history and approvals', () => {
  const store = new Map();
  const a = page(store);
  const item = {brief:'Keep API',limit:1,steps:[{type:'edit',state:'done',id:'codex',path:'secret'}],
    ticket:'secret',patch:'secret',report:'secret'};
  assert.match(a.session.saveTimeline(item),/Remember chats/);
  assert.equal(store.size,0);
  a.remember.onclick();
  assert.equal(a.session.timelines().length,0);
  for (let i=0;i<10;i++) a.session.saveTimeline({...item,brief:'Keep API '+i});
  assert.equal(JSON.stringify([...store]).includes('secret'),false);
  assert.equal(page(store,'other').session.timelines().length,0);
  const b = page(store);
  assert.equal(b.session.history.length,0);
  assert.equal(b.session.timelines().length,8);
  assert.equal(b.session.timelines()[0].brief,'Keep API 2');
  assert.match(b.session.saveTimeline({...item,limit:6}),/Cannot/);
  assert.match(b.session.saveTimeline({...item,steps:[{type:'execute'}]}),/Cannot/);
  b.clear.onclick();
  assert.equal(page(store).session.timelines().length,0);
  a.session.saveTimeline(item);
  assert.equal(page(store).session.timelines().length,0);
  b.session.saveTimeline(item);
  b.remember.onclick();
  assert.equal(store.size,0);
});
