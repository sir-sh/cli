const test = require('node:test');
const assert = require('node:assert/strict');
const {parse,execute,valid,describe} = require('../dashboard/plans.js');

test('spoken launch, staged plans and follow-ups require complete clauses', () => {
  const launch = parse('Sir, prepare my product launch for tomorrow.');
  assert.equal(launch.code,'project+builds+releases+tomorrow+earnings');
  assert.equal(parse('Add my inbox to the plan',[],launch).code,launch.code + '+mail');
  assert.equal(parse('Can you check my project and GitHub Actions, then check my earnings?').code,'project+builds>earnings');
  assert.equal(parse('Checklist for inbox, reminders and GitHub issues').code,'mail+reminders+issues');
  assert.equal(parse('Morning briefing',['mail','toString','project','mail']).code,'project+mail');
  assert.equal(parse('Prepare my release').code,'project+builds+pulls+releases');
  assert.equal(describe('project+calendar>builds'),'Project review + Calendar today → GitHub Actions');
  for (const text of ['Check my calendar tomorrow','Check mail and do not read earnings','Review the project if my inbox is empty',
    'Check GitHub and email my report','Check my project and calendar unless busy','Draft an email to Alex saying check mail and earnings',
    'Review the code and then document the API', 'Show me how to save, then open a file',
    'Write tests for cart and update docs for cart', 'Prepare my product launch tomorrow without earnings']) {
    assert.equal(parse(text),undefined,text);
  }
  for (const code of ['project>project','constructor','__proto__','mail++project','project>','issue-create','mail\\n','project;pwd',[],null]) {
    assert.equal(valid(code),false);
  }
});

test('a failed dependency blocks downstream work and a retry skips successes', async () => {
  const calls = [], complete = new Map(), controller = new AbortController();
  const run = () => execute('builds+mail>project+earnings>pulls',complete,async ids => {
    calls.push(ids);
    for (const id of ids) if (calls.length > 1 || id !== 'mail') complete.set(id,true);
  },controller.signal);
  assert.equal(await run(),false);
  assert.deepEqual(calls,[['builds','mail']]);
  assert.equal(await run(),true);
  assert.deepEqual(calls,[['builds','mail'],['mail'],['project','earnings'],['pulls']]);
});

test('stopping after a read prevents downstream access even on a late success', async () => {
  const controller = new AbortController(), complete = new Set(), calls = [];
  assert.equal(await execute('calendar>mail',complete,async ids => {
    calls.push(ids);
    controller.abort();
    complete.add('calendar');
  },controller.signal),false);
  assert.deepEqual(calls,[['calendar']]);
});

test('removing an unavailable source collapses empty stages without merging parallel work', () => {
  const {remove} = require('../dashboard/plans.js');
  assert.equal(remove('project+calendar>builds>issues','builds'),'project+calendar>issues');
  assert.equal(remove('project+calendar>builds>issues','calendar'),'project>builds>issues');
});

test('a provider stream releases the server before project workers request their scripts', async () => {
  const {collect} = require('../dashboard/plans.js');
  const controller = new AbortController();
  const events = [];
  const read = async send => {
    send({id:'project'});
    send({id:'mail'});
    events.push('stream closed');
  };
  await collect(read, event => events.push(event.id),controller.signal);
  assert.deepEqual(events,['mail','stream closed','project']);
  await collect(async send => {
    send({id:'project'});
    controller.abort();
  },event => assert.fail(event.id),controller.signal);
});

test('standalone learning is independent of widgets and ignores partial multi-source results', () => {
  const {standalone} = require('../dashboard/plans.js');
  for (const check of ['builds','tomorrow','releases','reminders']) {
    const reply = {querySelector:()=>null, querySelectorAll: selector =>
      selector === '[data-check]' ? [{dataset:{connection:'',check}}] : [{}]};
    assert.equal(standalone(reply),check);
    reply.querySelector = () => ({});
    assert.equal(standalone(reply),undefined);
  }
});

test('polite spoken forms preview the same checks and never ignore conditions', () => {
  for (const prompt of ['Check GitHub Actions and releases, please.', 'Check GitHub Actions and releases please',
    'Could you please check GitHub, Actions and releases?', 'Show me GitHub Actions and releases']) {
    assert.equal(parse(prompt).code,'builds+releases');
  }
  assert.equal(parse('Show me my inbox and calendar').code,'mail+calendar');
  assert.equal(parse('List GitHub issues, pull requests and workflow runs').code,'issues+pulls+builds');
  assert.equal(parse('Show me my inbox and calendar, please, only if free'),undefined);
});
