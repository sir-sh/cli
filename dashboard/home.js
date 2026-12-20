(() => {
  const thread = document.querySelector('#thread');
  const message = document.querySelector('#sir-message');
  const form = message.form;
  const submit = form.querySelector('[type=submit]');
  const speech = window.speechSynthesis;
  const microphone = document.querySelector('#sir-voice');
  const capturing = () => microphone?.dataset.capturing === 'true';
  let busy = false;
  let activeLine;

  function stopPlayback() {
    if (!activeLine) return;
    activeLine.onend();
    speech.cancel();
  }

  function addSpeaker(answer) {
    if (!speech || !answer.textContent.trim()) return;
    const play = document.createElement('button');
    play.type = 'button';
    play.dataset.playback = 'true';
    play.disabled = capturing();
    play.textContent = 'Read aloud';
    play.addEventListener('click', () => {
      if (capturing()) return;
      const voice = speech.getVoices().find(v => v.localService && v.lang.startsWith('en'));
      if (!voice) {
        play.textContent = 'No local English voice available';
        return;
      }
      const stop = play.textContent === 'Stop speaking';
      stopPlayback();
      if (stop) return;
      play.hidden = true;
      const text = answer.innerText;
      play.hidden = false;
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
  }

  window.addEventListener('pagehide', stopPlayback);
  microphone?.addEventListener('capturechange', () => {
    if (capturing()) stopPlayback();
    for (const play of thread.querySelectorAll('[data-playback]')) {
      play.disabled = capturing();
    }
  });
  addSpeaker(document.querySelector('#answer'));
  document.querySelectorAll('[data-prompt]').forEach(button => {
    button.addEventListener('click', () => {
      if (busy) return;
      message.value = button.dataset.prompt;
      form.requestSubmit();
    });
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !message.value.trim()) return;
    stopPlayback();
    busy = submit.disabled = true;
    const params = new URLSearchParams(new FormData(form));
    const question = document.createElement('p');
    question.className = 'question';
    question.textContent = message.value;
    message.value = '';
    const reply = document.createElement('article');
    reply.textContent = 'Checking…';
    thread.append(question, reply);
    thread.setAttribute('aria-busy','true');
    try {
      if (window.sirWorkspace?.handle(question.textContent, reply)) return;
      if (window.sirTeam?.recall(question.textContent, reply)) {
        addSpeaker(reply);
        return;
      }
      const result = await fetch(form.action, {method:'POST', body:params, redirect:'error'});
      if (!result.ok) throw new Error();
      const page = new DOMParser().parseFromString(await result.text(), 'text/html');
      const answer = page.querySelector('#answer');
      if (!answer?.textContent.trim()) throw new Error();
      const status = page.querySelector('#attention-status');
      if (status?.textContent.includes('·')) document.querySelector('#attention-status').textContent = status.textContent;
      reply.replaceChildren(...answer.childNodes);
      const review = reply.querySelector('[data-review]');
      if (review && window.sirTeam) await window.sirTeam.assign(review);
      addSpeaker(reply);
    } catch {
      reply.textContent = 'Unable to reach Sir. Reopen the local dashboard from your terminal.';
    } finally {
      thread.setAttribute('aria-busy','false');
      busy = submit.disabled = false;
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
