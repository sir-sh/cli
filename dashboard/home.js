(() => {
  const thread = document.querySelector('#thread');
  const message = document.querySelector('#sir-message');
  const form = message.form;
  const submit = form.querySelector('[type=submit]');
  const speech = window.speechSynthesis;
  const microphone = document.querySelector('#sir-voice');
  const capturing = () => microphone?.dataset.capturing === 'true';
  const history = [];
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
          if (['GitHub', 'Mail', 'Calendar'].includes(event.integration)) showWork([event.integration], 'connection');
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

  function stopPlayback() {
    if (!activeLine) return;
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
      if (stop) return;
      const text = summary(answer);
      const line = new SpeechSynthesisUtterance(text);
      line.voice = voice;
      activeLine = line;
      line.onstart = () => {
        if (activeLine === line) window.sirWorkspace?.playback(true);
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
      };
      play.textContent = 'Stop speaking';
      play.classList.add('speaking');
      try { speech.speak(line); } catch { line.onerror(); }
    });
    answer.append(play);
    if (auto && !document.hidden) play.click();
  }

  window.addEventListener('pagehide', stopPlayback);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopPlayback(); });
  microphone?.addEventListener('capturechange', () => {
    refreshSend();
    if (capturing()) stopPlayback();
    for (const play of thread.querySelectorAll('[data-playback]')) {
      play.disabled = capturing();
    }
  });
  addSpeaker(document.querySelector('#answer'));
  document.querySelectorAll('[data-prompt]').forEach(button => {
    button.addEventListener('click', () => {
      if (busy) return;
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
  function bindHandoff(reply, spoken) {
    const card = reply.querySelector('[data-handoff]');
    if (!card) return;
    const ticket = card.dataset.handoff;
    const specialist = card.dataset.specialist;
    addFace(card.querySelector('strong'), specialist);
    delete card.dataset.handoff;
    card.addEventListener('click', async event => {
      const mode = event.target.dataset.mode;
      if (!mode || busy || capturing()) return;
      stopPlayback();
      reply.replaceChildren();
      if (mode === 'cancel') {
        reply.textContent = 'Cancelled. Nothing was sent.';
        return;
      }
      busy = submit.disabled = true;
      thread.setAttribute('aria-busy','true');
      showWork([card.dataset.provider || 'Local agent'], 'agent', specialist);
      reply.textContent = 'Waiting for the local agent. Keep this page open for up to two minutes.';
      let preview;
      if (mode === 'edit' && card.hasAttribute('data-image')) {
        try {
          preview = window.sirImagePreview?.(reply, card.dataset.provider, card.querySelector('blockquote').textContent);
          window.sirWorkspace?.reveal(reply);
        } catch { /* Optional decoration must not interrupt a confirmed handoff. */ }
      }
      try {
        const body = new URLSearchParams({_csrf:form.elements._csrf.value, ticket, mode});
        const response = await fetch('delegate',{method:'POST', body, redirect:'error'});
        const data = await response.json();
        if (!response.ok) {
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
        if (data.text) {
          const report = document.createElement('pre');
          report.textContent = data.text;
          result.append(report);
        }
        const changes = document.createElement('p');
        changes.textContent = data.worktree ? 'Inspect the separate worktree at ' + data.worktree : 'No worktree changes retained.';
        result.append(changes);
        reply.append(result);
      } catch {
        preview?.dispose();
        reply.textContent = 'Connection lost. Check your Sir agent worktrees before retrying.';
      } finally {
        showWork();
        busy = submit.disabled = false;
        thread.setAttribute('aria-busy','false');
        addSpeaker(reply, spoken);
        window.sirWorkspace?.reveal(reply);
      }
    });
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const uploads = window.sirAttachments;
    const attached = !!uploads?.count;
    if (busy || (!attached && !message.value.trim())) return;
    if (attached && form.dataset.spoken === 'true') {
      uploads.confirm();
      return;
    }
    stopPlayback();
    busy = submit.disabled = true;
    const spoken = form.dataset.spoken === 'true';
    const params = attached ? null : new URLSearchParams(new FormData(form));
    params?.set('history', JSON.stringify(history));
    const question = document.createElement('p');
    question.className = 'question';
    const draft = message.value;
    question.textContent = draft || 'Inspect attachments';
    const upload = attached ? uploads.send() : null;
    message.value = '';
    refreshSend();
    const reply = document.createElement('article');
    reply.textContent = 'Checking…';
    thread.append(question, reply);
    if (spoken) thread.dataset.spoken = 'true';
    thread.setAttribute('aria-busy','true');
    try {
      if (upload) {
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
      if (window.sirWorkspace?.handle(question.textContent, reply)) return;
      if (window.sirTeam?.recall(question.textContent, reply)) return;
      const page = new DOMParser().parseFromString(await ask(params), 'text/html');
      const answer = page.querySelector('#answer');
      if (!answer?.textContent.trim()) throw new Error();
      const status = page.querySelector('#attention-status');
      if (status?.textContent.includes('·')) document.querySelector('#attention-status').textContent = status.textContent;
      reply.replaceChildren(...answer.childNodes);
      const specialist = reply.querySelector('strong[data-specialist]');
      addFace(specialist, specialist?.dataset.specialist);
      bindHandoff(reply, spoken);
      const review = reply.querySelector('[data-review]');
      if (review && window.sirTeam) await window.sirTeam.assign(review, showWork);
    } catch {
      reply.textContent = 'Unable to reach Sir. Reopen the local dashboard from your terminal.';
    } finally {
      const financial = reply.matches('[data-finance]') || reply.querySelector('[data-finance]');
      const context = financial ? 'Displayed local earnings.' : summary(reply).slice(0, 600);
      if (!attached && !reply.querySelector('.handoff')) history.push({user:question.textContent.slice(0, 500), sir:context});
      if (history.length > 5) history.shift();
      if (spoken) delete thread.dataset.spoken;
      thread.setAttribute('aria-busy','false');
      addSpeaker(reply, spoken);
      busy = submit.disabled = false;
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
