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
