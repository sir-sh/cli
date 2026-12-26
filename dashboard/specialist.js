// Fixed, trusted tasks. No user programs, tool calls or session state.
(() => {
  const advice = new Map([
    ['storage_unavailable', 'Check profile access and SQLite before trusting the schedule.'],
    ['interrupted', 'Verify the last run before resuming the interrupted check.'],
    ['review_revision', 'Review the revised plan before scheduling it again.'],
    ['project.capacity', 'Verify that the project volume has at least 1 GiB available.'],
    ['project.manifests', 'Validate the root manifests before checking dependencies.'],
    ['project.lockfiles', 'Check that each project manifest has a matching lockfile.'],
    ['execution', 'Inspect the failed workflow before approving a retry.'],
    ['history', 'Compare earlier failed requests with recent results. They may already be resolved.'],
  ]);

  function triage(issues) {
    const totals = new Map();
    for (const { tag, count } of issues) {
      if (!advice.has(tag) || !Number.isSafeInteger(count) || count < 1) throw Error();
      totals.set(tag, (totals.get(tag) || 0) + count);
    }
    const actions = [...advice].filter(([tag]) => totals.has(tag));
    return {
      total: issues.length,
      unavailable: totals.has('storage_unavailable'),
      first: actions[0]?.[1] || '',
      detail: actions.map(([tag, text]) => text + ' (' + totals.get(tag) + (totals.get(tag) === 1 ? ' occurrence)' : ' occurrences)')).join(' ') ||
        'No issues in the current local snapshot.',
    };
  }

  function schedule(rows) {
    if (rows === null) return {paused: null, due: null, detail: 'Schedule storage is unavailable. Check your private profile and SQLite.'};
    const counts = { paused: 0, running: 0, due: 0, waiting: 0 };
    for (const item of rows) {
      const state = item.paused ? 'paused' : item.running ? 'running' : item.due ? 'due' : 'waiting';
      counts[state]++;
    }
    return {
      paused: counts.paused, due: counts.due,
      detail: rows.length ? counts.due + ' due, ' + counts.running + ' running, ' +
        counts.paused + ' paused and ' + counts.waiting + ' waiting for a later tick.' : 'No routines in this snapshot.',
    };
  }

  function approvals({pending, active}) {
    if (![pending, active].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 50)) throw Error();
    return {pending, active, detail:pending + ' awaiting approval and ' + active + ' active in the latest 50 requests.'};
  }

  function review({ issues, timers, queue }) {
    if (queue) {
      const next = issues.first || (queue.pending ? 'Review pending requests before approving any work.' :
        timers.paused ? 'Check why a routine is paused before resuming it.' :
        timers.due ? 'Check the next scheduler tick for due work.' :
        queue.active ? 'Follow the active requests in Runs.' : 'No action needed right now.');
      return {detail:next, target:issues.first ? 'attention' : queue.pending ? 'runs' :
        timers.paused || timers.due ? 'routines' : queue.active ? 'runs' : null};
    }
    const next = issues.first || (timers.paused ? 'Check why a routine is paused before resuming it.' :
      timers.due ? 'Check the next scheduler tick for due work.' : 'No failure or scheduling action indicated.');
    const summary = issues.unavailable ? 'Schedule information is incomplete.' :
      issues.total + (issues.total === 1 ? ' recorded issue and ' : ' recorded issues and ') +
      timers.due + (timers.due === 1 ? ' routine due.' : ' routines due.');
    return { detail: summary + ' ' + next };
  }

  self.onmessage = ({ data }) => {
    const handler = new Map([['triage', triage], ['schedule', schedule], ['approvals', approvals], ['review', review]]).get(data.owner);
    if (!handler) throw Error('Unsupported assignment');
    self.postMessage(handler(data.input));
  };
})();
