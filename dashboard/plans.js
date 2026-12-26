// Checklists are declarative programs. Only fixed check IDs cross the wire.
(() => {
  const sources = {
    project: ['Project review','review','attention','Brief me'],
    builds: ['GitHub Actions','github',null,'Check GitHub Actions'],
    releases: ['GitHub releases','github',null,'Check GitHub releases'],
    pulls: ['Pull requests','github','pulls','Check GitHub pull requests'],
    issues: ['GitHub issues','github','issues','Check GitHub issues'],
    calendar: ['Calendar today','schedule','calendar','Check my calendar today'],
    tomorrow: ['Calendar tomorrow','schedule',null,'Check my calendar tomorrow'],
    mail: ['Unread mail','mail','mail','Check my inbox'],
    reminders: ['Open reminders','schedule',null,'Check my reminders'],
    earnings: ['Weekly earnings','finance','earnings','Check my earnings'],
  };
  const names = new Map([
    ['project','project'],['project review','project'],['builds','builds'],['github actions','builds'],
    ['releases','releases'],['github releases','releases'],['pull requests','pulls'],['prs','pulls'],
    ['github pull requests','pulls'],['github prs','pulls'],['github issues','issues'],
    ['github workflow runs','builds'],['workflow runs','builds'],['actions','builds'],['issues','issues'],['calendar','calendar'],
    ['calendar today','calendar'],['calendar tomorrow','tomorrow'],['mail','mail'],['unread mail','mail'],
    ['email','mail'],['inbox','mail'],['reminders','reminders'],['earnings','earnings'],
    ['stripe earnings','earnings'],['sales','earnings'],['weekly earnings','earnings'],
  ]);
  const valid = code => {
    if (typeof code !== 'string' || code.length > 120) return false;
    const ids = code.split(/[+>]/);
    return ids.length === new Set(ids).size && ids.every(id => Object.hasOwn(sources,id));
  };
  const describe = code => code.split('>').map(stage => stage.split('+').map(id => sources[id][0]).join(' + ')).join(' → ');
  function remove(code,id) {
    return code.split('>').map(group => group.split('+').filter(key => key !== id).join('+')).filter(Boolean).join('>');
  }
  const subject = part => names.get(part.replace(/^(?:(?:check|show(?: me)?|give me|list|review|read|summari[sz]e) )?(?:(?:my|our|the) )?/, ''));
  function parse(text, morning = [], previous) {
    let line = text.trim().toLowerCase().replace(/[.!?]+$/, '').replace(/\s+/g,' ')
      .replace(/(?:, *| +)please(?=,| and | then |$)/g,'')
      .replace(/\bgit ?hub,? (?=actions|workflow runs|releases|issues|prs|pull requests)/g,'github ')
      .replace(/^(?:sir[, ]+)?(?:(?:can|could|would|will) you )?(?:please )?(?:ask (?:the|your) team to )?/,'');
    if (/^(?:prepare|plan) (?:my |our |the |a )?(?:product )?launch(?: (?:for )?(?:tomorrow|today))?$/.test(line)) {
      return {title:'Launch preparation',launch:true,code:'project+builds+releases+' + (line.endsWith(' tomorrow') ? 'tomorrow' : 'calendar') + '+earnings'};
    }
    if (/^(?:prepare|check|review) (?:my |our |the )?release(?: readiness)?$/.test(line)) {
      return {title:'Release review',code:'project+builds+pulls+releases'};
    }
    if (/^(?:(?:show|give) me )?(?:my |a )?morning briefing$/.test(line)) {
      return {title:'Morning briefing',morning:true,code:['project',...Object.keys(sources).filter(id => id !== 'project' && morning.includes(id))].join('+')};
    }
    if (/^(?:show )?(?:my |saved )?checklists$/.test(line)) return {library:true};
    const extra = /^add (.+) to (?:that|the|my) plan$/.exec(line);
    if (extra && previous && subject(extra[1])) {
      const code = previous.code + '+' + subject(extra[1]);
      return valid(code) ? {...previous,code} : {error:'That check is already included.'};
    }
    const explicit = /^(?:make a checklist for |team plan[: ]+|checklist(?: for |[: ]+))/.test(line);
    if (!explicit && !/^(?:check|review|list|show|give me|read|summari[sz]e) /.test(line)) return;
    line = line.replace(/^(?:make a checklist for |team plan[: ]+|checklist(?: for |[: ]+))/,'');
    const stages = line.split(/,? (?:and )?then /).map(stage => stage.split(/, (?:and )?| and /).map(subject));
    if (!explicit && (stages.flat().length < 2 || !stages.flat().some(Boolean))) return;
    const code = stages.map(group => group.join('+')).join('>');
    if (!valid(code)) return explicit || stages.length > 1 ? {error:'Use distinct checks, for example “Checklist for project and builds, then calendar”.'} : undefined;
    return {title:'Team checklist',code};
  }

  // A stage depends on every member of its predecessor. Retries reuse completed reads.
  async function execute(code, complete, batch, signal) {
    if (!valid(code)) throw Error('Invalid checklist');
    for (const stage of code.split('>')) {
      const ids = stage.split('+').filter(id => !complete.has(id));
      if (signal.aborted) return false;
      if (ids.length) await batch(ids);
      if (signal.aborted || ids.some(id => !complete.has(id))) return false;
    }
    return true;
  }
  // The single PHP server cannot serve uncached specialist.js during a stream.
  // Keep the snapshot and start its workers only once the socket is free.
  async function collect(read, receive, signal) {
    let snapshot;
    try {
      await read(event => {
        if (event.id === 'project') snapshot = event;
        else receive(event);
      });
    } finally {
      if (snapshot && !signal.aborted) receive(snapshot);
    }
  }
  function standalone(reply) {
    const rows = reply.querySelectorAll('[data-check]');
    if (rows.length === 1 && !reply.querySelector('[data-review]') &&
        reply.querySelectorAll('.connection-report').length === 1) return rows[0].dataset.check;
  }
  if (typeof module !== 'undefined') {
    module.exports = {valid,parse,execute,describe,remove,collect,standalone};
    return;
  }

  const make = (tag, text) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  };
  function button(label, fn) {
    const el = make('button',label);
    el.type = 'button';
    el.onclick = fn;
    return el;
  }
  async function stream(ids, csrf, signal, receive) {
    const body = new URLSearchParams({_csrf:csrf});
    ids.forEach(id => body.append('checks[]',id));
    const response = await fetch('checks',{method:'POST',body,signal,redirect:'error'});
    if (!response.ok) throw Error();
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const {value,done} = await reader.read();
      if (done) return;
      buffer += decoder.decode(value,{stream:true});
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (signal.aborted) return;
        receive(JSON.parse(line));
      }
    }
  }

  let previous, active;
  window.addEventListener('pagehide', () => active?.abort());
  window.addEventListener('sir-clear-chat', () => { previous = undefined; });
  function handle(text, view, controls) {
    const plan = parse(text, window.sirWorkspace?.morning?.(), previous);
    if (!plan) return false;
    view.replaceChildren();
    view.className = 'checklist';
    const privateArea = make('div');
    privateArea.dataset.noHistory = privateArea.dataset.private = '';
    const status = make('p');
    view.append(status,privateArea);
    if (plan.error) {
      status.textContent = plan.error;
      return true;
    }
    if (plan.library) {
      status.textContent = 'My checklists';
      privateArea.append(make('p','Repeated checks become reusable local workflows. Review each run before it starts.'));
      const codes = window.sirSession?.scripts() || [];
      if (!codes.length) privateArea.append(make('p','Try “Check my project and GitHub Actions, then my calendar”.'));
      for (const code of codes) {
        const row = make('div');
        row.append(button(describe(code), () => open({code,title:'Saved checklist'},view,controls)),
          button('Forget', () => { window.sirSession.removeScript(code); row.remove(); }));
        privateArea.append(row);
      }
      return true;
    }
    open(plan,view,controls);
    return true;
  }

  function open(plan,view,controls) {
    const {code,title,launch} = plan;
    previous = plan;
    const rows = new Map();
    const complete = new Map();
    const body = make('div');
    body.dataset.noHistory = body.dataset.private = '';
    const status = make('p');
    status.setAttribute('role','status');
    const actions = make('div');
    actions.className = 'check-actions';
    const stack = make('div');
    const note = make('p','Read only · No model calls. ' + (launch ? 'I can prepare an unsent announcement after the checks.' : 'Expand each result for details.'));
    note.className = 'note';
    body.append(note,actions);
    if (plan.morning) body.append(button('Full project briefing', () => controls.ask('Give me a briefing')));
    body.append(stack);
    view.replaceChildren(make('h2',title),status,body);
    code.split('>').forEach((group,i) => {
      const caption = make('div',i ? 'Step ' + (i+1) + ' · After step ' + i : group.includes('+') ? 'Step 1 · In parallel' : 'Step 1');
      caption.className = 'check-caption';
      stack.append(caption);
      for (const id of group.split('+')) {
        const row = make('details');
        const head = make('summary');
        const state = make('small',i ? 'Waiting' : 'Ready');
        if (code !== id) {
          const omit = button('×', event => {
            event.preventDefault();
            open({...plan, code:remove(code,id)},view,controls);
          });
          omit.setAttribute('aria-label','Remove ' + sources[id][0]);
          omit.className = 'omit';
          state.append(omit);
        }
        const result = make('div');
        head.append(window.sirTeam.avatar(sources[id][1]), make('span',sources[id][0]),state);
        row.append(head,result);
        row.ontoggle = () => { if (!result.childNodes.length) row.open = false; };
        stack.append(row);
        rows.set(id,{row,state,result});
      }
    });
    const final = make('p','Sir · Waiting for all checks');
    final.className = 'check-final';
    stack.append(final);
    function mark(id, phase, label) {
      const {row,state} = rows.get(id);
      row.dataset.phase = phase;
      state.textContent = label;
    }
    function progress() {
      status.textContent = complete.size + ' of ' + rows.size + ' checked';
    }
    function fail(id, reason, preserve = false) {
      mark(id,'failed','Follow up');
      const {result,row} = rows.get(id);
      if (!preserve) result.replaceChildren();
      result.append(make('p',reason));
      row.open = true;
    }
    async function report(packet,signal) {
      const {id} = packet;
      const {result} = rows.get(id);
      let label, advice;
      if (packet.error) return fail(id,'Check the local connection and retry.');
      if (id === 'earnings') {
        const data = packet.earnings;
        if (!data) return fail(id,'Connect a local earnings export in SIR_DASHBOARD_EARNINGS_FILE.');
        const dollars = cents => (cents / 100).toLocaleString('en-US',{style:'currency',currency:'USD'});
        label = (data.sample ? 'Sample · ' : '') + dollars(data.week.reduce((a,b) => a+b,0));
        result.append(make('p','Last 7 days · ' + label + ' · Today ' + dollars(data.week[6])));
      } else {
        const doc = new DOMParser().parseFromString(packet.html,'text/html');
        result.replaceChildren(...doc.body.childNodes);
        if (id === 'project') {
          const review = result.querySelector('[data-review]');
          if (!review) throw Error();
          const cancel = () => window.sirTeam.cancel(review);
          signal.addEventListener('abort',cancel,{once:true});
          const reports = await window.sirTeam.assign(review, names => {
            if (names.length && !signal.aborted) mark(id,'running',names.join(' + '));
          }).finally(() => signal.removeEventListener('abort',cancel));
          if (signal.aborted) return;
          if (!reports) return fail(id,'Project workers unavailable. Check this browser and retry.',true);
          if (reports.triage.unavailable || reports.schedule.due === null) {
            return fail(id,'Schedule unavailable. Check the local profile and SQLite before retrying.',true);
          }
          advice = reports.review.target ? reports.review.detail : '';
          label = advice ? 'Follow up' : 'Clear';
        } else {
          const entry = result.querySelector('[data-connection]');
          if (!entry) return fail(id,result.querySelector('p')?.textContent || 'Check the connection and retry.');
          const count = +entry.dataset.count;
          label = (count === 6 ? '6+' : count) + ' found';
          if (id === 'builds' && /^\d+ failed/.test(result.querySelector('.run-outcome')?.textContent)) {
            label = 'Failed runs';
            advice = 'Inspect the failed GitHub Actions logs before releasing.';
          }
          window.sirWorkspace?.refreshAccounts?.(window.sirConnections?.capture(result) || []);
        }
      }
      const follow = button('Ask about ' + sources[id][0], () => controls.ask(sources[id][3]));
      follow.disabled = true;
      complete.set(id,{advice,label,follow});
      mark(id,advice ? 'alert' : 'done',label);
      result.append(follow);
      progress();
    }
    async function batch(ids,signal) {
      const pending = new Set(ids);
      const jobs = [];
      ids.forEach(id => mark(id,'queued','Queued'));
      try {
        await collect(receive => stream(ids,controls.csrf,signal,receive), event => {
          if (pending.has(event.started)) mark(event.started,'running','Checking…');
          if (!pending.delete(event.id)) return;
          jobs.push(report(event,signal).catch(() => {
            if (!signal.aborted) fail(event.id,'Couldn’t read this report. Retry this check.');
          }));
        },signal);
      } catch { /* Missing results below are retryable. */ }
      await Promise.all(jobs);
      if (!signal.aborted) pending.forEach(id => fail(id,'Connection lost. Reopen Sir if the problem persists.'));
    }
    function finish(cancelled) {
      actions.replaceChildren();
      const missing = [...rows.keys()].filter(id => !complete.has(id));
      const advice = [...complete.values()].map(item => item.advice).filter(Boolean);
      // A stopped run keeps its reports but skips the local widget refresh.
      // Re-enable cached follow-ups only after the user resumes the checks.
      const widgets = [];
      for (const [id,{follow}] of complete) {
        follow.disabled = cancelled && (id === 'earnings' || id === 'project');
        if (!follow.disabled && sources[id][2]) widgets.push(sources[id][2]);
      }
      if (missing.length || cancelled) {
        for (const id of missing) {
          if (rows.get(id).row.dataset.phase !== 'failed') mark(id,'waiting',cancelled ? 'Stopped' : 'Blocked');
        }
        status.textContent = !missing.length ? 'Stopped before finishing the review.' :
          (cancelled ? 'Stopped. ' : 'Some checks need attention. ') + complete.size + ' of ' + rows.size + ' checked.';
        final.textContent = cancelled ? 'Sir · Resume to finish the checks and refresh local widgets.' :
          'Sir · ' + (advice[0] || 'Review incomplete. Expand the flagged checks for next steps.');
        actions.append(button(cancelled ? 'Resume checks' : 'Retry unfinished',run),
          button('Edit checks', () => open(plan,view,controls)));
      } else {
        status.textContent = rows.size === 1 ? 'Check complete.' : 'All ' + rows.size + ' checks returned.';
        final.textContent = 'Sir · ' + (advice.join(' ') || 'No failures flagged in these checks.');
        if (window.sirSession?.learn(code)) {
          note.textContent = 'I made a local workflow for these checks. Find it in My checklists. Each run needs your approval.';
        } else if (window.sirSession?.scripts().includes(code)) {
          note.textContent = 'Saved in My checklists. Each run needs your approval.';
        } else {
          actions.append(button('Save checklist', event => {
            window.sirSession?.learn(code,true);
            event.currentTarget.textContent = 'In My checklists';
            event.currentTarget.disabled = true;
          }));
        }
        if (launch) actions.append(button('Draft announcement', () => controls.draft(advice.length > 0)));
        if (complete.get('builds')?.advice) {
          actions.append(button('Draft follow-up issue', () => controls.ask('Create a GitHub issue titled Investigate recent GitHub Actions failures')));
        }
      }
      if (widgets.length && window.sirWorkspace) {
        actions.append(button('View widgets', () => window.sirWorkspace?.showChecks(widgets)),
          button('Pin widgets…', () => window.sirWorkspace?.propose(widgets)));
      }
      if (!missing.length && !cancelled) actions.append(button('Run again', () => open(plan,view,controls)));
    }
    async function run() {
      if (!view.isConnected || active || !controls.begin()) return;
      previous = plan;
      const controller = active = new AbortController();
      const {signal} = controller;
      actions.replaceChildren(button('Stop checks', () => controller.abort()));
      for (const [id,{row,result}] of rows) {
        if (complete.has(id)) continue;
        row.open = false;
        result.replaceChildren();
        mark(id,'waiting','Waiting');
      }
      progress();
      final.textContent = 'Sir · Waiting for all checks';
      const started = Date.now();
      const timer = setInterval(() => {
        final.textContent = 'Sir · Waiting for all checks · ' + Math.floor((Date.now()-started)/1000) + 's';
      },1000);
      try {
        await execute(code,complete, ids => batch(ids,signal),signal);
        // Supersede an older periodic snapshot before enabling follow-ups.
        if (!signal.aborted && window.sirWorkspace && (complete.has('project') || complete.has('earnings'))) {
          if (complete.size === rows.size) actions.replaceChildren();
          final.textContent = 'Updating local widgets…';
          await window.sirWorkspace.refreshChecks(signal);
        }
      } finally {
        clearInterval(timer);
        active = null;
        controls.end();
        finish(signal.aborted);
      }
    }
    status.textContent = 'Review the sources before I start.';
    actions.append(button('Run checks',run),button('Cancel', () => {
      status.textContent = 'Cancelled. No checks started.';
      body.replaceChildren();
    }));
  }
  function observe(reply,controls) {
    const id = standalone(reply);
    if (!id || !window.sirSession?.learn(id)) return;
    const hint = make('div','I saved this repeated check in My checklists. ');
    hint.dataset.private = '';
    hint.append(button('My checklists', () => controls.ask('My checklists')));
    reply.append(hint);
  }
  window.sirPlans = {handle,valid,sources,observe};
})();
