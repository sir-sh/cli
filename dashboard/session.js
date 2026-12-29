// Optional, browser-local continuity. Store only bounded text turns, never DOM, tickets or file contents.
(() => {
  const project = document.querySelector('[data-workspace]')?.dataset.workspace ||
    document.querySelector('#workspace')?.dataset.project;
  if (!project) return;
  const key = 'sir.chat.v1.' + project;
  const thread = document.querySelector('#thread');
  const controls = document.createElement('div');
  controls.className = 'continuity';
  const remember = document.createElement('button');
  const clear = document.createElement('button');
  clear.textContent = 'Clear chat';
  const hint = document.createElement('small');
  controls.append(remember, clear, hint);
  thread.before(controls);
  let on = false;
  let revision;
  function detach() {
    on = false;
    remember.disabled = true;
    history.length = 0;
    turns = [];
    counts = {};
    scripts.clear();
    timelines = [];
    window.sirWorkspace?.forget();
    update();
    hint.textContent = 'History changed elsewhere. Reload to reconnect.';
  }
  function unchanged() {
    if (remember.disabled) return false;
    if (localStorage.getItem(key) === revision) return true;
    detach();
    return false;
  }
  // Read-only snapshots never enter conversational context. Rebuild the
  // allowlist on both write and restore so no ticket, output or path survives.
  let timelines = [];
  function snapshot(value) {
    if (typeof value?.brief !== 'string' || !value.brief || value.brief.length > 1000 ||
        !Number.isInteger(value.limit) || value.limit < 0 || value.limit > 5 ||
        !Array.isArray(value.steps) || !value.steps.length || value.steps.length > 12) return;
    const steps = [];
    for (const step of value.steps) {
      if (typeof step?.id !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(step.id) ||
          !['edit','review','fix'].includes(step.type) ||
          !['pending','running','done','changes','approved','limited','failed','skipped','stopped','unchanged'].includes(step.state)) return;
      steps.push({id:step.id,type:step.type,state:step.state});
    }
    return {brief:value.brief,limit:value.limit,steps};
  }
  let turns = [];
  let counts = {};
  let scripts = new Map();
  try {
    revision = localStorage.getItem(key);
    const saved = JSON.parse(revision);
    if (Array.isArray(saved?.turns)) {
      on = true;
      if (Array.isArray(saved.timelines)) timelines = saved.timelines.slice(-8).map(snapshot).filter(Boolean);
      for (const [code,count] of Object.entries(saved.scripts || {}).slice(-12)) {
        if (window.sirPlans?.valid(code) && [1,2].includes(count)) scripts.set(code,count);
      }
      turns = saved.turns.filter(t => typeof t?.user === 'string' && typeof t.sir === 'string' &&
        t.user.length <= 500 && t.sir.length <= 600).slice(-30);
      for (const id of Object.keys(saved.counts || {})) {
        if (!Object.hasOwn(window.sirLayout.names,id) && !window.sirLayout.metric(id)) continue;
        if (saved.counts?.[id] === 1 || saved.counts?.[id] === 2) counts[id] = saved.counts[id];
      }
    }
  } catch {}
  const history = turns.slice(-5);
  for (const turn of turns) {
    const question = document.createElement('p');
    question.className = 'question';
    question.textContent = turn.user;
    const answer = document.createElement('article');
    answer.textContent = turn.sir;
    thread.append(question, answer);
  }
  function update() {
    remember.setAttribute('aria-pressed', on);
    remember.textContent = on ? 'Memory on' : 'Remember chats';
    hint.textContent = on ? 'Up to 30 short exchanges on this browser · Last 5 for context' : 'This tab only';
  }
  function save() {
    if (!on) return;
    try {
      if (!unchanged()) return;
      const next = JSON.stringify({turns, counts, timelines, scripts:Object.fromEntries(scripts)});
      localStorage.setItem(key, next);
      revision = next;
      return true;
    } catch {
      on = !!revision;
      update();
      hint.textContent = on ? 'Could not save. Older history remains. Clear chat to remove it.' : 'Cannot save to this browser.';
    }
  }
  remember.onclick = () => {
    if (!on) {
      if (thread.getAttribute('aria-busy') === 'true') {
        hint.textContent = 'Finish this turn before enabling memory.';
        return;
      }
      if (!confirm('Save future questions, short replies and repeated checklists for this project in this browser? Anyone using this profile can read them. Never enter secrets.')) return;
      on = true;
      counts = {};
      scripts.clear();
      timelines = [];
      update();
      return save();
    } else {
      try { if (!unchanged()) return; localStorage.removeItem(key); revision = null; }
      catch { hint.textContent = 'Could not remove saved history.'; return; }
      turns = [];
      counts = {};
      scripts.clear();
      timelines = [];
      on = false;
    }
    update();
  };
  function reset() {
    turns = [];
    counts = {};
    scripts.clear();
    timelines = [];
    history.length = 0;
    window.dispatchEvent(new Event('sir-clear-chat'));
    window.sirTeam?.forget();
    thread.replaceChildren();
    window.sirWorkspace?.forget();
  }
  clear.onclick = () => {
    if (thread.getAttribute('aria-busy') === 'true') return;
    if (!confirm('Clear chat, saved timelines, checklists, context and widget suggestions for this project? Saved layouts will stay.')) return;
    if (on) {
      try {
        if (!unchanged()) return;
        // Deletion must still work when the browser refuses every new write.
        localStorage.removeItem(key);
        revision = null;
      } catch {
        hint.textContent = 'Could not remove saved history.';
        return;
      }
    }
    reset();
    update();
    save();
  };
  window.addEventListener('storage', event => {
    if (event.key !== key && event.key !== null) return;
    // Do not write a stale transcript back after another tab cleared or changed it.
    // Preserve this tab's visible conversation, including any running agent controls.
    detach();
  });
  update();
  window.sirSession = {
    history,
    timelines:() => timelines.map(snapshot),
    saveTimeline(value) {
      if (!on) return 'Enable Remember chats first to save this snapshot.';
      const item = snapshot(value);
      if (!item) return 'Cannot save this assignment.';
      if (!confirm('Save the original brief, correction limit and current step labels in this browser? Anyone using this profile can read them. Check for sensitive information first.')) return '';
      const previous = timelines;
      timelines = [...timelines,item].slice(-8);
      if (save()) return 'Snapshot saved. Future steps require a new snapshot.';
      if (on) timelines = previous;
      return 'Snapshot unavailable. Check your chat memory settings.';
    },
    scripts:() => [...scripts].filter(([,n]) => n === 2).map(([code]) => code).reverse(),
    removeScript(code) { scripts.delete(code); save(); },
    learn(code, keep = false) {
      if (!window.sirPlans?.valid(code)) return false;
      const prior = scripts.get(code);
      const count = keep || prior ? 2 : 1;
      scripts.delete(code);
      scripts.set(code,count);
      if (scripts.size > 12) scripts.delete(scripts.keys().next().value);
      save();
      return count === 2 && prior !== 2;
    },
    record(turn) {
      history.push(turn);
      if (history.length > 5) history.shift();
      if (on) {
        turns.push(turn);
        turns = turns.slice(-30);
        save();
      }
    },
    repeat(id) {
      if (counts[id] === 2) return false;
      counts[id] = (counts[id] || 0) + 1;
      save();
      return counts[id] === 2;
    }
  };
})();
