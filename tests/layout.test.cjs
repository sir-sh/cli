const test = require('node:test');
const assert = require('node:assert/strict');
const {choose, restore, defaults, command, asksForAmounts} = require('../dashboard/layout.js');

test('auto prioritizes content and falls back to one column for constrained windows', () => {
  const view = (items, width = 1280, height = 800) => choose(items, 'auto', width, height);
  assert.equal(view([]), 'focus');
  assert.equal(view(['earnings']), 'shelf');
  assert.equal(view(defaults()[1].items), 'shelf');
  assert.equal(view(defaults()[2].items), 'split');
  assert.equal(view(['clock','earnings','workflows','attention']), 'board');
  assert.equal(view(['clock'], 390), 'stack');
  assert.equal(view(['clock'], 1280, 480), 'stack');
  assert.equal(choose([], 'auto', 1440, 900, true), 'split');
});

test('briefing opens empty Home and respects saved layouts with widgets', () => {
  for (const style of ['shelf','board','split']) {
    assert.equal(choose(['clock'],style,1440,900,false,true),style);
    assert.equal(choose([],style,1440,900,false,true),'split');
    assert.equal(choose([],style,390,780,false,true),'stack');
  }
});

test('overrides do not force widgets onto an empty or narrow screen', () => {
  assert.equal(choose([], 'board', 1200, 740), 'focus');
  assert.equal(choose(['routines'], 'split', 1200, 740), 'split');
  assert.equal(choose(['routines'], 'split', 440, 740), 'stack');
});

test('saved layouts are bounded, deduplicated and restricted to supported widgets', () => {
  assert.deepEqual(restore(null), defaults());
  const saved = defaults();
  saved[0] = {name:'other', items:['clock','clock','constructor','<img>',null],layout:'bogus'};
  saved.push({name:'Film',items:['attention'],layout:'split'}, {name:'film',items:[],layout:'auto'});
  const cleaned = restore(saved);
  assert.equal(cleaned.length, 4);
  assert.deepEqual(cleaned[0], {name:'Home',items:['clock'],layout:'auto'});
  assert.deepEqual(cleaned[3], saved[3]);
});

test('typed and dictated commands can switch dashboards, preview a screen and focus', () => {
  const route = s => command(s, defaults());
  assert.deepEqual(route('Sir, show my Stripe earnings.'), {index:2,finance:true});
  assert.equal(asksForAmounts('Compare this week to last week.'), false);
  assert.equal(asksForAmounts('Compare my earnings'), true);
  assert.deepEqual(route('Compare this week to last week.'), {index:2,finance:true});
  assert.deepEqual(route('Open overview'), {index:1});
  assert.deepEqual(route('Hide widgets'), {focus:true});
  assert.deepEqual(route('Show clock and workflows widgets'), {items:['clock','workflows']});
  assert.deepEqual(route('Build a Founder dashboard with earnings, workflows, routines and clock'), {
    create:'Founder', items:['earnings','workflows','routines','clock'],
  });
  for (const original of ['@catalog find release','@review details','Review my project','run overview',
    'create backup','Show unsafe widget','show '+ 'a'.repeat(240)]) assert.equal(route(original), null);
});

test('named dashboards cannot mask operations, widget or daily earnings intents', () => {
  const saved = defaults().concat(['Routines','My screen','The clock','Bob dashboard','Stripe earnings','clock widget'].map(name => ({name})));
  const route = s => command(s, saved);
  assert.equal(route('Show routines'), null);
  for (const [index, screen] of saved.entries()) assert.deepEqual(route('Open '+screen.name), {index});
  assert.deepEqual(route('Show clock widget'), {items:['clock']});
  assert.deepEqual(route("Show today's earnings widget"), {items:['today']});
  assert.deepEqual(route("Show today's earnings"), {index:2,finance:true,day:true});
  assert.deepEqual(route('Show my daily earnings'), {index:2,finance:true,day:true});
  assert.deepEqual(route('Show Stripe earnings'), {index:2,finance:true});
});

test('names that differ only by trailing sentence punctuation share one command', () => {
  const saved = restore([...defaults(), {name:'Q4!',items:['clock']}, {name:'Q4',items:['requests']}]);
  assert.equal(saved.length, 4);
  assert.equal(saved[3].name, 'Q4');
  assert.deepEqual(command('Open Q4!',saved), {index:3});
});

test('spoken screen requests compose bounded rolling metrics and read-only connections', () => {
  const {measure,title,share} = require('../dashboard/layout.js');
  const route = s => command(s, defaults());
  assert.deepEqual(route('Could you make a Daily screen with earnings, three day average and inbox?'),
    {create:'Daily', items:['earnings','mean-3','mail']});
  assert.deepEqual(route('Build a widget for my 5-day best day'),{pin:['peak-5']});
  assert.deepEqual(route('Show my change in earnings over the last 7 days widget'),{items:['change-7']});
  assert.deepEqual(route('Create an 8-day average widget'),null);
  assert.equal(route('Show my inbox and calendar'),null);
  assert.equal(route('Show GitHub and mail'),null);
  assert.equal(route('Show me the last 5 days'),null);
  assert.equal(route('Show my calendar, today'),null);
  assert.deepEqual(route('Show my sales'), {index:2,finance:true});
  assert.deepEqual(route('Show my calendar widget, today'), {items:['calendar']});
  assert.deepEqual(route('Show my calendar, today widget'), {items:['calendar']});
  assert.deepEqual(route('Show calendar and comparison widgets'), {items:['calendar','comparison']});
  assert.deepEqual(route('Show calendar and 3-day average widgets'), {items:['calendar','mean-3']});
  assert.deepEqual(route('Show my calendar and earnings widgets'), {items:['calendar','earnings']});
  for (const subject of ['sales','earnings','revenue']) {
    const phrase = 'Show my '+subject+', today';
    assert.deepEqual(route(phrase), {index:2, finance:true, day:true});
    assert.equal(asksForAmounts(phrase), true);
  }
  assert.equal(route('Show me today and last week'),null);
  assert.deepEqual(route('Show today and last week widgets'), {items:['today','comparison']});
  assert.deepEqual(route('Show sales for the last 3 days'), {items:['total-3']});
  assert.deepEqual(route('Show my earnings for the last 5 days'), {items:['total-5']});
  assert.deepEqual(route('Show my inbox and calendar widgets'),{items:['mail','calendar']});
  assert.deepEqual(route('How is my business doing today?'),{business:true});
  const income={week:[5,6,7,8,90,120,90],previous:[1,2,3,4,5,6,7]};
  assert.equal(measure('mean-3',income).value,100);
  assert.equal(measure('peak-7',income).value,120);
  assert.equal(measure('change-3',income).value,279);
  assert.equal(title('total-3'),'Total earnings · 3 days');
  const saved = restore([...defaults(),{name:'Private name',layout:'board',items:['mean-3','peak-8','today','issues'],
    wide:['today','mean-9'],compact:['today','mean-3']}]).at(-1);
  assert.deepEqual(share(saved,'pulse','Sales pulse'), {schema:2,kind:'widget',id:'pulse',title:'Sales pulse',version:1,
    items:['mean-3','today','issues'],layout:'board',wide:['today'],compact:['mean-3']});
  assert.equal(share(saved,'-secret','private'),null);
});

test('day and rolling-week changes use the correct baseline including refunds and zero', () => {
  const {comparison, compareRequest, pinAction} = require('../dashboard/layout.js');
  const income = {week:[0,0,0,0,0,56100,84200], previous:[0,0,0,0,0,0,0]};
  assert.deepEqual(comparison(income,'day'), {current:84200,previous:56100,difference:28100,percent:50.1});
  assert.deepEqual(comparison(income,'week'), {current:140300,previous:0,difference:140300,percent:null});
  income.week[5] = -500;
  assert.equal(comparison(income,'day').percent,null);
  income.week[5] = 100000;
  assert.equal(comparison(income,'day').difference,-15800);
  assert.equal(compareRequest('what’s the difference','day'),'day');
  assert.equal(compareRequest('compare that with yesterday','week'),null);
  for (const topic of ['calendar','finance',null]) assert.equal(compareRequest('how much more',topic),null);
  for (const text of ['yes','pin nothing','never pin to home','pin to home and run tests']) {
    assert.equal(pinAction(text,false),null);
  }
  assert.equal(pinAction('undo pin',false),null);
  assert.equal(pinAction('pin to home',true),null);
});

test('repeated requests leave voice active and suggestions require a current, explicit decision', async () => {
  const nodes = new Map();
  function node() {
    return Object.assign(new EventTarget(), {
      classList:{add(){},toggle(){}},style:{removeProperty(){}},dataset:{},textContent:'',
      contains:()=>false, setAttribute(){},getAttribute(){return null},focus(){},append(){},
      replaceChildren(...children){this.children=children},getAnimations:()=>[],
      querySelector:find, showModal(){assert.fail('automatic suggestions cannot interrupt voice')},
    });
  }
  function find(key) {
    if (!nodes.has(key)) nodes.set(key,node());
    return nodes.get(key);
  }
  find('#sir-message').form = node();
  const document = Object.assign(new EventTarget(), {body:node(),createElement:node,querySelector:find});
  let saved, stored = null, refresh, count = 0, writable = true, deferred;
  const window = Object.assign(new EventTarget(), {
    HTMLDialogElement:class {},sirLayout:require('../dashboard/layout.js'),sirWidget:node,
    sirSession:{repeat:()=>++count===2},sirConversation:{end(){assert.fail('voice stopped')}},
  });
  const earnings = {week:[0,0,0,0,0,56100,84200],previous:[0,0,0,0,0,0,0]};
  require('node:vm').runInNewContext(require('node:fs').readFileSync(__dirname+'/../dashboard/workspace.js','utf8'),{
    document,window,AbortController,innerWidth:1280,innerHeight:900,matchMedia:()=>({matches:true}),
    MutationObserver:class {observe(){}},setTimeout(){},clearTimeout(){},setInterval(fn){refresh=fn},
    localStorage:{getItem:()=>stored,setItem:(key,value)=>{
      if (!writable) throw new Error('Storage disabled');
      stored=value;
      saved=JSON.parse(value);
    }},
    fetch:async()=>{
      const snapshot = structuredClone(earnings);
      const wait = deferred;
      return {ok:true,json:async()=>{ await wait; return {earnings:snapshot}; }};
    },
  });
  await new Promise(resolve=>setImmediate(resolve));
  function ask(text) {
    const reply = node();
    const handled = window.sirWorkspace.handle(text,reply);
    return {handled, ...reply.dataset, text:reply.textContent};
  }
  assert.match(ask('Show my sales').text,/1,403/);
  assert.match(ask('And today?').text,/842/);
  assert.equal(find('#suggestion').hidden,false);
  assert.equal(saved,undefined);
  assert.equal(ask('Pin it to Home').handled,true);
  assert.deepEqual(saved[0].items,['earnings']);
  assert.equal(ask('Undo pin').handled,true);
  assert.deepEqual(saved[0].items,[]);
  assert.match(ask('How much more?').text,/281.00.*yesterday/);
  earnings.week[6] = 90000;
  await refresh();
  assert.doesNotMatch(find('#subtitle').textContent,/281/);
  assert.equal(ask('And yesterday?').followup,'What were my earnings yesterday?');
  assert.equal(ask('How much more?').handled,false);
  count = 0;
  ask('Show earnings');
  ask('And today?');
  ask('Show the clock widget');
  assert.equal(ask('Pin to Home').handled,false);
  assert.deepEqual(saved[0].items,[]);
  count = 0;
  ask('Show earnings');
  ask('And today?');
  ask('Pin to Home');
  find('#suggestion').children[1].onclick();
  assert.match(find('#subtitle').textContent,/Removed Stripe earnings/);
  count = 0;
  ask('Show earnings');
  ask('And today?');
  ask('Pin to Home');
  writable = false;
  assert.match(ask('Undo pin').text,/Home is unchanged/);
  assert.equal(find('#suggestion').children[1].textContent,'Undo pin');
  count = 0;
  ask('Show clock widget');
  ask('Show clock widget');
  assert.match(ask('Pin to Home').text,/Home is unchanged/);
  assert.match(find('#suggestion').children[0].textContent,/Try again/);
  writable = true;
  count = 0;
  ask('Show workflows widget');
  ask('Show workflows widget');
  assert.match(ask('Pin to Home').text,/Pinned/);
  assert.deepEqual(saved[0].items,['earnings','workflows']);
  earnings.week[6] = 100000;
  const serverReply = {querySelector:selector=>selector === '[data-finance]'};
  for (const [phrase, baseline] of [['What are my earnings today?', /439.00.*yesterday/],
      ['Read my weekly earnings',/prior seven days/]]) {
    assert.equal(ask(phrase).handled,false);
    await window.sirWorkspace.connected(serverReply,phrase);
    assert.match(ask('How much more?').text,baseline);
  }
  for (const phrase of ['What were my earnings yesterday?', 'What are my sales?']) {
    ask(phrase);
    await window.sirWorkspace.connected(serverReply,phrase);
    assert.equal(ask('How much more?').handled,false);
  }
  let release;
  deferred = new Promise(resolve => { release = resolve; });
  const oldPoll = refresh();
  deferred = null;
  earnings.week[6] = 123456;
  await window.sirWorkspace.refreshChecks();
  release();
  await oldPoll;
  assert.match(ask('Check my earnings').text,/1,795.56/);
  stored = JSON.stringify([{name:'Home',items:['clock']}]);
  count = 0;
  ask('Show clock widget');
  ask('Show clock widget');
  assert.match(ask('Pin to Home').text,/another tab/);
  assert.deepEqual(JSON.parse(stored)[0].items,['clock']);
  // User switches to the inbox tile while the request is in flight.
  window.sirWorkspace.conversation();
  window.sirWorkspace.showChecks(['mail']);
  const before = find('#tiles').children;
  window.sirWorkspace.refreshAccounts(['issues']);
  assert.equal(find('#tiles').children,before);
  window.sirWorkspace.refreshAccounts(['mail']);
  assert.notEqual(find('#tiles').children,before);
});
