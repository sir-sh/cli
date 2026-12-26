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
    try {
      const {issues, schedules} = JSON.parse(view.dataset.review);
      delete view.dataset.review;
      const [triage, schedule] = await Promise.all([
        run('triage', issues), run('schedule', issues.some(issue => issue.tag === 'storage_unavailable') ? null : schedules),
      ]);
      if (current !== generation) return;
      const review = await run('review', {
        issues: {total: triage.total, unavailable: triage.unavailable, first: triage.first},
        timers: {paused: schedule.paused, due: schedule.due},
      });
      if (current !== generation) return;
      latest = {captured, triage, schedule, review};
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
      for (const owner of ['triage', 'schedule', 'review']) {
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
    const match = /^(?:@|at +)?(triage|schedule|review)\s+(details|report|status)[.!?]?$/i.exec(command);
    if (!match) return false;
    const owner = match[1].toLowerCase();
    view.textContent = latest ? '@' + owner + ' · Last review at ' + latest.captured + '. ' + latest[owner].detail :
      'Ask Sir to review this project first.';
    if (latest) view.prepend(avatar(owner));
    return true;
  }

  window.addEventListener('pagehide', event => {
    if (working) working.textContent = 'Review cancelled on navigation. Request another review for current results.';
    if (!event.persisted || working) close();
  });
  window.sirTeam = {assign, recall, avatar, forget() { latest = undefined; }};
})();
