(() => {
  // The first eight columns are reserved. Registry aliases get a stable
  // face from their public ID, independent of their task or provider.
  const roster = ['triage', 'schedule', 'review', 'catalog', 'operations', 'codex', 'claude', 'opencode'];
  function avatar(id) {
    let column = roster.indexOf(id);
    if (column < 0) {
      let hash = 0;
      for (const char of id) hash = (Math.imul(31, hash) + char.charCodeAt(0)) >>> 0;
      column = roster.length + hash % 4;
    }
    const face = document.createElement('span');
    face.className = 'agent-avatar';
    face.setAttribute('aria-hidden', 'true');
    face.style.backgroundPositionX = (column * 100 / 11) + '%';
    return face;
  }

  function reportLine(owner, text) {
    const line = document.createElement('p');
    line.textContent = '@' + owner + ' · ' + text;
    line.prepend(avatar(owner));
    return line;
  }

  function briefingState(facts, prefs, now = new Date()) {
    if (!facts || prefs.mode === 'off' || now.getTime() < prefs.until) return null;
    const time = String(now.getHours()).padStart(2,'0') + ':' + String(now.getMinutes()).padStart(2,'0');
    const daily = prefs.mode === 'daily' && time >= prefs.time;
    const {pending, issues, paused, due, routines} = facts;
    const title = routines === null ? 'Schedule storage is offline' :
      issues ? (issues === 1 ? 'One item needs attention' : issues + ' items need attention') :
      pending ? (pending === 1 ? 'A request needs approval' : pending + ' requests need approval') :
      paused ? (paused === 1 ? 'One routine is paused' : paused + ' routines are paused') :
      due ? (due === 1 ? 'One routine is due' : due + ' routines are due') :
      daily ? 'Your project looks clear' : '';
    if (!title) return null;
    return {title, daily};
  }

  let latest;
  let working;
  const running = new Set();
  let generation = 0;

  function dispatch(owner, input) {
    return new Promise((resolve, reject) => {
      const worker = new Worker('specialist.js', { name: 'Sir · ' + owner });
      function finish(result) {
        clearTimeout(deadline);
        running.delete(cancel);
        worker.terminate();
        if (typeof result?.detail === 'string') resolve(result);
        else reject(new Error('Unavailable worker'));
      }
      const cancel = () => finish();
      const deadline = setTimeout(cancel, 5000);
      running.add(cancel);
      worker.onmessage = event => finish(event.data);
      worker.onerror = worker.onmessageerror = cancel;
      try { worker.postMessage({owner, input}); } catch { cancel(); }
    });
  }

  function close() {
    generation++;
    latest = null;
    for (const cancel of running) cancel();
  }

  function briefing(view, reports) {
    const {triage, schedule, approvals, review} = reports;
    const headline = document.createElement('h2');
    headline.textContent = 'Team briefing';
    const advice = document.createElement('p');
    advice.className = 'brief-advice';
    advice.textContent = review.detail;
    const list = document.createElement('div');
    list.className = 'brief-reports';
    const status = {
        triage:triage.total + (triage.total === 1 ? ' item' : ' items'),
        schedule:schedule.due === null ? 'Unavailable' : schedule.due + ' due · ' + schedule.paused + ' paused',
        approvals:approvals.pending + ' pending · ' + approvals.active + ' active',
        review:'Recommendation',
    };
    for (const [owner, label, report] of [['triage','Triage',triage],['schedule','Schedule',schedule],
      ['approvals','Approvals',approvals],['review','Review',review]]) {
      const line = document.createElement('details');
      const heading = document.createElement('summary');
      const detail = document.createElement('p');
      heading.textContent = label + ' · ' + status[owner] + '. ';
      heading.prepend(avatar(owner));
      detail.textContent = report.detail;
      detail.setAttribute('data-private', '');
      line.append(heading, detail);
      list.append(line);
    }
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = 'Local checks at ' + reports.captured + '. No model calls or workflow starts. Expand a report or ask for approval details.';
    note.setAttribute('data-private', '');
    view.replaceChildren(headline, advice, list, note);
    if (review.target) {
      const prompts = {attention:'What needs attention?', runs:'Request summary', routines:'List routines'};
      const prompt = prompts[review.target];
      if (!window.sirWorkspace?.askFromBriefing) {
        const hint = document.createElement('p');
        hint.textContent = 'Ask Sir “' + prompt + '” to follow up.';
        view.append(hint);
        return;
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = prompt;
      button.onclick = () => window.sirWorkspace.askFromBriefing(prompt);
      view.append(button);
    }
  }

  async function assign(view, activity = () => {}) {
    close();
    working = view;
    const current = generation;
    const reports = {};
    const active = new Set();
    async function run(owner, input) {
      active.add(owner);
      activity([...active]);
      try {
        reports[owner] = await dispatch(owner, input);
        return reports[owner];
      } catch {
        reports[owner] = {detail: owner + ' unavailable.'};
        throw new Error(owner);
      } finally {
        active.delete(owner);
        if (current === generation) activity([...active]);
      }
    }
    const captured = new Date().toLocaleTimeString();
    view.textContent = 'Triage and Schedule are working independently. Review is waiting for both.';
    const owners = ['triage','schedule','review'];
    try {
      const {issues, schedules, queue} = JSON.parse(view.dataset.review);
      if (queue) {
        owners.splice(2, 0, 'approvals');
        view.textContent = 'Triage, Schedule and Approvals are checking this project. Review will combine their reports.';
      }
      delete view.dataset.review;
      const [triage, schedule, approvals] = await Promise.all([
        run('triage', issues), run('schedule', issues.some(issue => issue.tag === 'storage_unavailable') ? null : schedules),
        ...(queue ? [run('approvals', queue)] : []),
      ]);
      if (current !== generation) return;
      const review = await run('review', {
        issues: {total: triage.total, unavailable: triage.unavailable, first: triage.first},
        timers: {paused: schedule.paused, due: schedule.due},
        ...(queue ? {queue:{pending:approvals.pending, active:approvals.active}} : {}),
      });
      if (current !== generation) return;
      latest = {captured, triage, schedule, approvals, review};
      if (queue) {
        briefing(view, latest);
        return latest;
      }
      const headline = document.createElement('h2');
      headline.textContent = 'Project review · ' + captured;
      const summary = document.createElement('p');
      summary.textContent = review.detail;
      const scope = document.createElement('p');
      scope.className = 'note';
      scope.textContent = 'Failures and schedules only. Includes earlier failures from the latest 50 receipts within 24 hours. Check Runs for pending approvals.';
      view.replaceChildren(headline, summary, scope);
      const list = document.createElement('details');
      const label = document.createElement('summary');
      label.textContent = 'Three assignments · no model calls';
      label.prepend(avatar('triage'), avatar('schedule'), avatar('review'));
      list.append(label);
      for (const [owner, reason] of [['triage', 'Group reported problems'],
        ['schedule', 'Check due and paused work'], ['review', 'Choose the next check from both reports']]) {
        list.append(reportLine(owner, reason + '. ' + latest[owner].detail));
      }
      const note = document.createElement('p');
      note.className = 'note';
      note.textContent = 'Ask @triage details, @schedule details or @review details for the latest review. No workflows were started.';
      list.append(note);
      view.append(list);
    } catch {
      if (current !== generation) return;
      close();
      const partial = {captured};
      view.textContent = 'Project review incomplete.';
      for (const owner of owners) {
        partial[owner] = reports[owner] || {detail: 'Cancelled because a dependency or another assignment failed.'};
        view.append(reportLine(owner, partial[owner].detail));
      }
      latest = partial;
    } finally {
      if (working === view) {
        working = null;
        activity([]);
      }
    }
  }

  function recall(text, view) {
    const command = text.trim().replace(/^(?:sir[, ]+)?(?:please +)?/i, '');
    const match = /^(?:@|at +)?(triage|schedule|review|approvals?)\s+(details|report|status)[.!?]?$/i.exec(command);
    if (!match) return false;
    const owner = match[1].toLowerCase().replace(/^approval$/, 'approvals');
    if (owner === 'approvals' && /^(?:@|at +)/i.test(command)) return false;
    if (owner === 'approvals' && !latest?.approvals) {
      view.textContent = 'Ask Sir for a team briefing first.';
      return true;
    }
    view.textContent = latest ? '@' + owner + ' · Last review at ' + latest.captured + '. ' + latest[owner].detail :
      'Ask Sir to review this project first.';
    if (latest) view.prepend(avatar(owner));
    return true;
  }

  window.addEventListener('pagehide', event => {
    if (working) working.textContent = 'Review cancelled on navigation. Request another review for current results.';
    if (!event.persisted || working) close();
  });
  window.sirTeam = {cancel(view) { if (working === view) close(); }, assign, recall, avatar, briefingState, forget() { latest = undefined; }};
})();
