(() => {
  const thread = document.querySelector('#thread');
  const message = document.querySelector('#sir-message');
  const form = message.form;
  const submit = form.querySelector('[type=submit]');
  const speech = window.speechSynthesis;
  const microphone = document.querySelector('#sir-voice');
  const capturing = () => microphone?.dataset.capturing === 'true';
  const history = window.sirSession?.history || [];
  function summary(answer) {
    const copy = answer.cloneNode(true);
    copy.querySelectorAll('[data-private],button').forEach(element => element.remove());
    copy.querySelectorAll('p,li,h2').forEach(element => element.append(' '));
    return copy.textContent.trim().slice(0, 900);
  }
  const activity = document.createElement('div');
  activity.className = 'sir-activity';
  activity.setAttribute('role', 'status');
  activity.setAttribute('aria-atomic', 'true');
  (document.querySelector('#assistant h1') || form).after(activity);

  function addFace(element, owner) {
    if (element && owner && window.sirTeam?.avatar) element.prepend(window.sirTeam.avatar(owner));
  }

  function showWork(names = [], kind = 'agent', specialist) {
    const starting = names.length && !activity.childElementCount;
    activity.replaceChildren(...names.map(name => {
      const item = document.createElement('span');
      item.className = 'sir-work ' + kind;
      item.textContent = name[0].toUpperCase() + name.slice(1);
      if (kind === 'agent') addFace(item, specialist || name);
      return item;
    }));
    if (starting) activity.scrollIntoView({block:'nearest'});
  }

  async function ask(params) {
    const stream = typeof TextDecoderStream !== 'undefined';
    const result = await fetch(form.action, {method:'POST', body:params, redirect:'error',
      headers: stream ? {Accept:'application/x-ndjson'} : {}});
    if (!result.ok) throw new Error();
    if (!result.headers.get('Content-Type')?.startsWith('application/x-ndjson')) return result.text();
    const reader = result.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    try {
      while (true) {
        const {value, done} = await reader.read();
        if (done) throw new Error('Missing reply');
        buffer += value;
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          const event = JSON.parse(line);
          if (typeof event.html === 'string') return event.html;
          if (['GitHub', 'GitHub Actions', 'GitHub releases', 'Mail', 'Calendar', 'Reminders'].includes(event.integration)) showWork([event.integration], 'connection');
        }
      }
    } finally {
      reader.releaseLock();
      showWork();
    }
  }

  let busy = false;
  function refreshSend() {
    submit.toggleAttribute('data-ready', !capturing() && !!(message.value.trim() || window.sirAttachments?.count));
  }
  form.addEventListener('input', refreshSend);
  form.addEventListener('attachmentschange', refreshSend);
  window.addEventListener('pageshow', refreshSend);
  refreshSend();
  let activeLine;

  // Continuous capture is explicit and applies only to the loopback Whisper driver.
  let continuous = false;
  let resumeTimer;
  let loop;
  function end() {
    if (!continuous) return;
    clearTimeout(resumeTimer);
    continuous = false;
    loop.textContent = 'Hands-free';
    loop.setAttribute('aria-pressed', 'false');
    window.sirMic.finish();
    stopPlayback();
  }
  function resume() {
    if (!continuous) return;
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => {
      if (!continuous || document.hidden || message.value || document.querySelector('dialog[open]')) return end();
      if (!busy && !activeLine) window.sirMic.resume();
    }, 350);
  }
  if (window.sirMic && window.sirWorkspace) {
    loop = document.createElement('button');
    loop.type = 'button';
    loop.id = 'hands-free';
    loop.textContent = 'Hands-free';
    loop.setAttribute('aria-pressed', 'false');
    document.querySelector('#sir-voice-status').before(loop);
    loop.onclick = () => {
      if (continuous) return end();
      if (busy || capturing() || message.value || window.sirAttachments?.count) {
        document.querySelector('#sir-voice-status').textContent = 'Finish your turn or clear the draft first.';
        return;
      }
      if (!confirm('Keep listening between replies and during speech? Use headphones to prevent echo. Stop with End voice or leave this tab.')) return;
      continuous = true;
      loop.textContent = 'End voice';
      loop.setAttribute('aria-pressed', 'true');
      stopPlayback();
      window.sirMic.begin();
    };
    message.addEventListener('input', end);
    form.addEventListener('attachmentschange', end);
    window.addEventListener('pagehide', end);
    document.addEventListener('visibilitychange', () => { if (document.hidden) end(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') end(); });
    window.sirConversation = {end, interrupt: stopPlayback};
  }

  function stopPlayback() {
    if (!activeLine) return;
    activeLine.cancelled = true;
    activeLine.onend();
    speech.cancel();
  }

  function addSpeaker(answer, auto = false) {
    if (!speech || !answer.textContent.trim()) return;
    const play = document.createElement('button');
    play.type = 'button';
    play.dataset.playback = 'true';
    play.disabled = capturing();
    play.textContent = 'Read aloud';
    play.addEventListener('click', () => {
      if (capturing()) return;
      const installed = speech.getVoices().filter(v => v.localService && v.lang.startsWith('en'));
      const voice = installed.find(v => v.lang === 'en-GB' && /Daniel|Oliver|Arthur/.test(v.name)) || installed[0];
      if (!voice) {
        play.textContent = 'No local English voice available';
        return;
      }
      const stop = play.textContent === 'Stop speaking';
      stopPlayback();
      if (stop) return end();
      const text = summary(answer);
      const line = new SpeechSynthesisUtterance(text);
      line.voice = voice;
      activeLine = line;
      line.onstart = () => {
        if (activeLine !== line) return;
        window.sirWorkspace?.playback(true);
        if (continuous) window.sirMic.begin(true);
      };
      line.onboundary = () => {
        if (activeLine === line) window.sirWorkspace?.word();
      };
      line.onend = line.onerror = () => {
        if (activeLine !== line) return;
        activeLine = null;
        window.sirWorkspace?.playback(false);
        play.textContent = 'Read aloud';
        play.classList.remove('speaking');
        if (!line.cancelled) resume();
      };
      play.textContent = 'Stop speaking';
      play.classList.add('speaking');
      try { speech.speak(line); } catch { line.onerror(); }
    });
    answer.append(play);
    if (auto && !document.hidden && !document.querySelector('dialog[open]')) play.click();
  }

  window.addEventListener('sir-clear-chat', () => {
    end();
    stopPlayback();
  });
  window.addEventListener('pagehide', stopPlayback);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopPlayback(); });
  microphone?.addEventListener('capturechange', () => {
    refreshSend();
    if (capturing()) stopPlayback();
    for (const play of thread.querySelectorAll('[data-playback]')) {
      play.disabled = capturing();
    }
  });
  function compose(reply) {
    const card = reply?.querySelector?.('.action-card');
    if (!card) return false;
    end();
    stopPlayback();
    window.sirActions?.bind(card, form.elements._csrf.value, () => {
      if (busy || capturing()) return false;
      end();
      stopPlayback();
      return true;
    }, active => {
      busy = submit.disabled = active;
      thread.setAttribute('aria-busy',String(active));
      refreshSend();
    });
    return true;
  }
  const planner = {
    get csrf() { return form.elements._csrf.value; },
    begin() {
      if (busy || capturing()) return false;
      end();
      stopPlayback();
      busy = submit.disabled = true;
      thread.setAttribute('aria-busy','true');
      return true;
    },
    end() {
      busy = submit.disabled = false;
      thread.setAttribute('aria-busy','false');
      refreshSend();
    },
    ask(prompt) {
      if (window.sirWorkspace) return window.sirWorkspace.askFromBriefing(prompt);
      if (busy || capturing() || message.value || window.sirAttachments?.count) {
        message.focus();
        return;
      }
      message.value = prompt;
      form.requestSubmit();
    },
    draft(attention) {
      if (busy || capturing()) return;
      const reply = document.createElement('article');
      const card = document.createElement('section');
      card.className = 'action-card';
      card.dataset.action = 'mail';
      card.dataset.seed = '';
      const heading = document.createElement('h3');
      heading.textContent = 'Launch announcement · Email draft';
      card.append(heading);
      reply.append(card);
      thread.append(reply);
      compose(reply);
      card.querySelector('[name=title]').value = attention ? 'Launch update' : 'Our upcoming launch';
      card.querySelector('[name=body]').value = attention
        ? 'We’re working through the final checks for our launch. I’ll share the confirmed timing once the open items are resolved.'
        : 'We’re getting ready to launch [product]. Starting [date], you’ll be able to [benefit]. Learn more at [link].';
      window.sirWorkspace?.reveal(reply);
    }
  };
  const initial = document.querySelector('#answer');
  if (!compose(initial)) addSpeaker(initial);
  document.querySelectorAll('[data-prompt]').forEach(button => {
    button.addEventListener('click', () => {
      if (busy) return;
      if (button.hasAttribute('data-compose') && (message.value || capturing())) {
        message.focus();
        return;
      }
      if (window.sirAttachments?.count) {
        window.sirAttachments.confirm();
        return;
      }
      message.value = button.dataset.prompt;
      form.requestSubmit();
    });
  });
  document.querySelectorAll('li[data-specialist], strong[data-specialist]').forEach(item => {
    addFace(item, item.dataset.specialist);
  });
  document.querySelectorAll('[data-agent]').forEach(button => {
    addFace(button, button.dataset.agent);
    button.addEventListener('click', () => {
      if (busy || capturing()) return;
      message.value = '@' + button.dataset.agent + ' ' + message.value.replace(/^@[a-z0-9-]+ /i, '');
      refreshSend();
      message.focus();
    });
  });
  let activeTurn;
  async function openHandoff(turn,command) {
    await window.sirMic?.prepare?.();
    activeTurn=turn;
    window.sirHandoffCommand=command;
    thread.setAttribute('data-handoff-active','true');
    submit.disabled=false;
    return () => {
      activeTurn=null;
      window.sirMic?.releasePrepared?.();
      delete window.sirHandoffCommand;
      thread.removeAttribute('data-handoff-active');
      submit.disabled=busy;
    };
  }
  async function delegate(body,progress,signal) {
    const turn={progress,pause:false};
    // A transcript can arrive after this worker releases the single loopback server.
    // Bind it to this handoff only, never the next item in the inbox.
    const close=await openHandoff(turn,text=>{
      if(!/^(?:sir[, ]+)?(?:please )?pause after this step[.!?]*$/i.test(text.trim())) return false;
      turn.pause=true;
      if(turn.assignment?.state==='waiting') {
        window.sirAssignments.request('pause',turn.assignment).then(({assignment})=>{
          window.sirAssignments.notify(assignment);
          if(!busy) window.sirAssignments.openInbox();
        }).catch(()=>{if(!busy) window.sirAssignments.openInbox();});
      } else progress.textContent='Pausing after this step…';
      return true;
    });
    try {
      const result=await sendHandoff(body,progress,signal);
      turn.assignment=result.assignment;
      if (turn.pause && result.assignment?.state==='waiting') {
        try {
          result.assignment=(await window.sirAssignments.request('pause',result.assignment)).assignment;
          delete result.review;
          delete result.correction;
          result.text+='\nPaused. Say “What needs me?” to open the inbox.';
        } catch { result.text+='\nCould not save pause. Check the inbox before continuing.'; }
      } else if (turn.pause && result.text) {
        result.text+='\nStopped at this step. No more calls will run without your approval.';
      }
      return result;
    } finally {
      close();
    }
  }

  async function sendHandoff(body, progress, signal) {
    const stream = typeof TextDecoderStream !== 'undefined';
    const response = await fetch('delegate',{method:'POST', body, redirect:'error', signal,
      headers:{Accept:'application/x-ndjson'}});
    if (!response.headers.get('Content-Type')?.startsWith('application/x-ndjson')) return response.json();
    if (!stream) return JSON.parse((await response.text()).trim().split('\n').at(-1));
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const {value, done} = await reader.read();
      if (done) return JSON.parse(buffer);
      buffer += value;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const {stage, elapsed} = JSON.parse(line);
        progress.textContent = stage + ' · ' + elapsed + 's';
      }
    }
  }

  function reviewControls() {
    return {
      ...planner,delegate,openHandoff,
      ready:() => !busy && !capturing(),
      face:addFace,activity:showWork,
      reveal:panel => window.sirWorkspace?.reveal(panel)
    };
  }

  function bindHandoff(reply, spoken) {
    const card = reply.querySelector('[data-handoff]');
    if (!card) return;
    const ticket = card.dataset.handoff;
    const checkpoint = !card.hasAttribute('data-image') && window.sirAssignments?.settings(card);
    const plan = reply.closest?.('.team-plan');
    function decision(state) {
      if (!plan) return;
      reply.dataset.state = state;
      const labels = {waiting:'awaiting a decision',running:'running',reported:'reported back',cancelled:'cancelled',stopped:'stop requested',failed:'without a report'};
      const cards = [...plan.querySelectorAll('.assignment')];
      const counts = [];
      for (const [status, description] of Object.entries(labels)) {
        const count = cards.filter(el => (el.dataset.state || 'waiting') === status).length;
        if (count) counts.push(count + ' ' + description);
      }
      plan.querySelector('[data-plan-status]').textContent = counts.join(' · ');
      const waiting = cards.some(el => !el.dataset.state);
      if (!waiting) plan.querySelector(':scope > p')?.remove();
      for (const button of plan.querySelectorAll('[data-mode]')) button.disabled = state === 'running';
    }
    const specialist = card.dataset.specialist;
    addFace(card.querySelector('strong'), specialist);
    delete card.dataset.handoff;
    card.addEventListener('click', async event => {
      const mode = event.target.dataset.mode;
      if (!mode || busy || capturing()) return;
      end();
      window.sirWorkspace?.resetTopic?.();
      stopPlayback();
      reply.replaceChildren();
      if (mode === 'cancel') {
        decision('cancelled');
        reply.textContent = (plan ? '@' + specialist + ' · ' : '') + 'Cancelled. Nothing was sent.';
        return;
      }
      busy = submit.disabled = true;
      thread.setAttribute('aria-busy','true');
      decision('running');
      showWork([card.dataset.provider || 'Local agent'], 'agent', specialist);
      const run = new AbortController();
      const progress = document.createElement('span');
      progress.textContent = 'Starting ' + card.dataset.provider + '…';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.textContent = 'Stop agent';
      cancel.onclick = () => run.abort();
      const chain = mode === 'edit' && !card.hasAttribute('data-image') ? window.sirTimeline?.(
        reply,specialist,card.querySelector('blockquote').textContent) : null;
      reply.append(progress, ' ', cancel);
      window.sirWorkspace?.reveal(reply);
      let preview;
      let outcome = 'failed';
      if (mode === 'edit' && card.hasAttribute('data-image')) {
        try {
          preview = window.sirImagePreview?.(reply, card.dataset.provider, card.querySelector('blockquote').textContent);
          window.sirWorkspace?.reveal(reply);
        } catch { /* Optional decoration must not interrupt a confirmed handoff. */ }
      }
      try {
        const body = new URLSearchParams({_csrf:form.elements._csrf.value, ticket, mode});
        if (checkpoint) checkpoint(body);
        const data = await delegate(body, progress, run.signal);
        window.sirAssignments?.notify(data.assignment);
        if (data.error) {
          preview?.dispose();
          reply.textContent = data.error || 'Could not confirm the handoff.';
          return;
        }
        reply.textContent = data.text ? data.label + ' reported back.' :
          data.label + ' returned no report. Check CLI login, permissions and version, or try a shorter task.';
        addFace(reply, specialist);
        const result = document.createElement('div');
        result.dataset.private = 'true';
        if (preview) {
          result.append(preview.box);
          void preview.revealImage(data.image);
        }
        if (plan) {
          const task = document.createElement('p');
          task.className = 'note';
          task.textContent = card.querySelector('blockquote').textContent;
          result.append(task);
        }
        if (data.text) {
          outcome = 'reported';
          const report = document.createElement('pre');
          report.textContent = data.text;
          chain?.state('done',report);
          result.append(report);
        }
        const changes = document.createElement('p');
        changes.textContent = data.worktree ? 'Inspect the separate worktree at ' + data.worktree : 'No worktree changes retained.';
        result.append(changes);
        const more = document.createElement('button');
        more.type = 'button';
        more.textContent = 'Ask a follow-up';
        more.onclick = () => {
          if (busy || capturing() || message.value) return;
          const task = card.querySelector('blockquote').textContent;
          const prefix = '@' + specialist + ' ';
          message.value = prefix + (card.hasAttribute('data-image')
            ? 'Create an image based on this previous brief: ' + task.slice(0,400) + '. Change: '
            : 'Previous request: ' + task.slice(0,400) + '. In a fresh workspace, ');
          refreshSend();
          window.sirWorkspace?.conversation();
          message.focus();
        };
        result.append(more);
        chain?.move(result);
        if (!run.signal.aborted) window.sirParallel?.offer(result,data.review,reviewControls(),false,chain,data.assignment);
        reply.append(result);
      } catch {
        preview?.dispose();
        reply.textContent = run.signal.aborted ?
          'Stop requested. Changes may remain in the worktree and remote usage may continue.' :
          'Connection lost. Check your Sir agent worktrees before retrying.';
      } finally {
        showWork();
        busy = submit.disabled = false;
        thread.setAttribute('aria-busy','false');
        if (chain && (run.signal.aborted || outcome === 'failed')) {
          chain.move(reply);
          chain.state(run.signal.aborted ? 'stopped' : 'failed');
        }
        decision(run.signal.aborted ? 'stopped' : outcome);
        if (!plan) addSpeaker(reply, spoken);
        window.sirWorkspace?.reveal(reply);
      }
    });
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const uploads = window.sirAttachments;
    const attached = !!uploads?.count;
    if (attached) window.sirAssignments?.bindTranscript(message,null);
    else if (window.sirAssignments?.consumeCommand(message,activeTurn && window.sirHandoffCommand)) {
      message.value='';
      refreshSend();
      return;
    } else if (activeTurn) {
      activeTurn.progress.textContent='Say “pause after this step” or wait until the current step finishes.';
      return;
    }
    if (busy || (!attached && !message.value.trim())) return;
    if (attached && form.dataset.spoken === 'true') {
      uploads.confirm();
      return;
    }
    if (form.dataset.spoken !== 'true') end();
    stopPlayback();
    busy = submit.disabled = true;
    const handsFree = continuous;
    const spoken = form.dataset.spoken === 'true';
    const params = attached ? null : new URLSearchParams(new FormData(form));
    params?.set('history', JSON.stringify(history));
    const question = document.createElement('p');
    question.className = 'question';
    const draft = message.value;
    question.textContent = draft || 'Inspect attachments';
    const upload = attached ? uploads.send() : null;
    let failed = false;
    message.value = '';
    refreshSend();
    const reply = document.createElement('article');
    reply.textContent = 'Checking…';
    thread.append(question, reply);
    if (spoken) thread.dataset.spoken = 'true';
    thread.setAttribute('aria-busy','true');
    try {
      if (upload) {
        window.sirWorkspace?.resetTopic?.();
        window.sirWorkspace?.conversation();
        showWork(['Files'], 'connection');
        reply.className = 'file-reply';
        try {
          reply.textContent = await upload;
        } catch (error) {
          reply.textContent = error instanceof SyntaxError ? 'Upload failed. Please try again.' : error.message;
          if (!message.value) message.value = draft;
        } finally {
          showWork();
        }
        return;
      }
      if (window.sirAssignments && await window.sirAssignments.handle(question.textContent,reply,reviewControls(),r=>bindHandoff(r,false))) return;
      if (window.sirWorkspace?.handle(question.textContent, reply)) return;
      if (window.sirPlans?.handle(question.textContent,reply,planner)) {
        end();
        if (spoken && reply.querySelector('[role=status]')) addSpeaker(reply,true);
        return;
      }
      if (reply.dataset?.followup) params.set("message", reply.dataset.followup);
      if (window.sirTeam?.recall(question.textContent, reply)) return;
      const page = new DOMParser().parseFromString(await ask(params), 'text/html');
      const answer = page.querySelector('#answer');
      if (!answer?.textContent.trim()) throw new Error();
      const status = page.querySelector('#attention-status');
      if (status?.textContent.includes('·')) document.querySelector('#attention-status').textContent = status.textContent;
      reply.replaceChildren(...answer.childNodes);
      if (compose(reply)) return;
      const specialist = reply.querySelector('strong[data-specialist]');
      addFace(specialist, specialist?.dataset.specialist);
      const team = reply.querySelector('.team-plan');
      const assignments = team?.querySelectorAll('.assignment');
      if (team?.hasAttribute('data-parallel') && window.sirParallel) {
        end();
        window.sirParallel.bind(team,{
          ...reviewControls(),
          single:row => bindHandoff(row,false),
          follow({specialist,task}) {
            if (busy || capturing() || message.value || window.sirAttachments?.count) return;
            message.value = '@' + specialist + ' Previous request: ' + task.slice(0,400) + '. In a fresh workspace, ';
            refreshSend();
            window.sirWorkspace?.conversation();
            message.focus();
          }
        });
        return;
      }
      if (assignments?.length) {
        for (const assignment of assignments) bindHandoff(assignment, spoken && !handsFree);
      } else bindHandoff(reply, spoken && !handsFree);
      window.sirPlans?.observe(reply,planner);
      await window.sirWorkspace?.connected?.(reply, params.get('message'));
      const review = reply.querySelector('[data-review]');
      if (review && window.sirTeam) await window.sirTeam.assign(review, showWork);
    } catch {
      failed = true;
      reply.textContent = 'Unable to reach Sir. Reopen the local dashboard from your terminal.';
    } finally {
      const financial = reply.matches('[data-finance]') || reply.querySelector('[data-finance]');
      const context = financial ? 'Displayed local earnings.' : summary(reply).slice(0, 600);
      const action = failed || reply.querySelector('.action-card, [data-no-history]');
      const handoff = reply.querySelector('.handoff, [data-parallel]');
      if (!attached && !action && !handoff && context) {
        const turn = {user:question.textContent.slice(0, 500), sir:context};
        if (window.sirSession) window.sirSession.record(turn);
        else {
          history.push(turn);
          if (history.length > 5) history.shift();
        }
      }
      if (action || handoff || document.querySelector('dialog[open]')) end();
      if (spoken) delete thread.dataset.spoken;
      thread.setAttribute('aria-busy','false');
      busy = submit.disabled = false;
      if (!action) addSpeaker(reply, spoken && (!handsFree || continuous));
      if (spoken && !activeLine) resume();
      refreshSend();
      if (window.sirWorkspace) {
        window.sirWorkspace.reveal();
      } else {
        message.focus({preventScroll:true});
        question.scrollIntoView({block:'nearest'});
        submit.scrollIntoView({block:'nearest'});
      }
    }
  });
})();
