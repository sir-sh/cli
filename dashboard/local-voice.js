(() => {
  const button = document.querySelector('#sir-voice');
  const status = document.querySelector('#sir-voice-status');
  const input = document.querySelector('#sir-message');
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const unavailable = 'On-device English dictation is unavailable. Type your message instead.';
  let active;
  let timer;

  function stop(message) {
    const current = active;
    active = null;
    clearTimeout(timer);
    try { current?.abort(); } catch {}
    delete button.dataset.phase;
    delete button.dataset.capturing;
    button.dispatchEvent(new Event('capturechange'));
    button.textContent = 'Dictate on device';
    status.textContent = message;
  }

  if (!Recognition || !('processLocally' in Recognition.prototype) || typeof Recognition.available !== 'function') {
    button.hidden = true;
    status.textContent = unavailable;
    return;
  }

  button.addEventListener('click', async () => {
    if (active) return stop('Dictation cancelled.');
    const command=window.sirHandoffCommand;
    let recognizer;
    try {
      recognizer = new Recognition();
      active = recognizer;
      button.dataset.capturing = 'true';
      button.dispatchEvent(new Event('capturechange'));
      button.textContent = 'Cancel dictation';
      status.textContent = 'Checking on-device support…';
      timer = setTimeout(() => stop('Dictation timed out.'), 30000);
      const lang = 'en-US';
      const support = await Recognition.available({ langs: [lang], processLocally: true });
      if (active !== recognizer) return;
      if (support !== 'available') return stop(unavailable);
      recognizer.lang = lang;
      recognizer.processLocally = true;
      if (recognizer.processLocally !== true) return stop(unavailable);
      recognizer.interimResults = false;
      recognizer.onresult = event => {
        if (active !== recognizer) return;
        const result = event.results[event.resultIndex];
        if (!result?.isFinal) return;
        const text = result[0].transcript.trim().replace(/[.!?]+$/, '');
        if (!text || new TextEncoder().encode(text).length > 240) return stop('Please dictate a shorter message.');
        input.value = text;
        window.sirAssignments?.bindTranscript(input,command);
        stop('Review the transcript before sending.');
        input.focus();
      };
      recognizer.onerror = () => { if (active === recognizer) stop(unavailable); };
      recognizer.onend = () => { if (active === recognizer) stop('No transcript received.'); };
      recognizer.onstart = () => {
        if (active !== recognizer) return;
        button.dataset.phase = 'listening';
        status.textContent = 'Listening on this device…';
      };
      recognizer.onspeechstart = () => {
        if (active !== recognizer) return;
        recognizer.onstart();
        button.dispatchEvent(Object.assign(new Event('voicelevel'), {level:0.65}));
      };
      recognizer.onspeechend = () => {
        if (active !== recognizer) return;
        button.dataset.phase = 'transcribing';
        status.textContent = 'Transcribing on this device…';
      };
      recognizer.start();
    } catch {
      if (active === recognizer || !active) stop(unavailable);
    }
  });
  window.addEventListener('sir-clear-chat', () => { if (button.dataset.capturing) stop('Dictation cancelled.'); });
  window.addEventListener('pagehide', () => stop(''));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && active) stop('Dictation stopped.');
  });
})();
