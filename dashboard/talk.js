(() => {
  const button = document.querySelector('#sir-voice');
  const status = document.querySelector('#sir-voice-status');
  const input = document.querySelector('#sir-message');
  const form = input.form;
  const idle = status.textContent;
  let active;
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode || !window.AudioContext) {
    button.hidden = true;
    status.textContent = 'Microphone unavailable here. Try a browser with microphone support or type below.';
    return;
  }
  // Prime the installed voice list on load. Never fall back to a network voice.
  window.speechSynthesis?.getVoices();

  function release(turn) {
    clearTimeout(turn.timer);
    turn.stream?.getTracks().forEach(track => track.stop());
    if (turn.node) turn.node.port.onmessage = null;
    turn.node?.disconnect();
    turn.context?.close().catch(() => {});
    turn.context = turn.node = turn.stream = null;
  }

  function stop(reason) {
    if (!active) return;
    const turn = active;
    active = null;
    release(turn);
    turn.abort.abort();
    delete button.dataset.capturing;
    delete button.dataset.phase;
    button.textContent = 'Talk to Sir';
    status.textContent = reason;
    button.dispatchEvent(new Event('capturechange'));
  }
  function phase(name, hint) {
    button.dataset.capturing = 'true';
    button.dataset.phase = name;
    button.textContent = 'Cancel voice';
    status.textContent = hint;
    button.dispatchEvent(new Event('capturechange'));
  }

  async function send(turn) {
    release(turn);
    phase('transcribing', 'Tap to cancel');
    turn.timer = setTimeout(() => stop('Transcription timed out. Try again.'), 45000);
    try {
      const result = await fetch('transcribe', {
        method:'POST', redirect:'error', signal:turn.abort.signal,
        headers:{'Content-Type':'application/octet-stream', 'X-Sir-CSRF':form.elements._csrf.value},
        body:turn.samples.subarray(0, turn.size),
      });
      if (!result.ok) throw Error();
      const {text} = await result.json();
      if (turn !== active || document.hidden) return;
      if (!text) return stop('I didn’t catch that. Tap to try again.');
      if (input.value) return stop('Your draft is still here. Voice cancelled.');
      stop(idle);
      input.value = text;
      form.dataset.spoken = 'true';
      form.requestSubmit();
      delete form.dataset.spoken;
    } catch {
      if (turn === active) stop('I couldn’t transcribe that. Try again or type.');
    }
  }

  function capture(turn, block) {
    if (turn !== active || button.dataset.phase !== 'listening') return;
    const energy = block.reduce((sum, sample) => sum + sample * sample, 0) / block.length;
    const level = Math.min(1, Math.sqrt(energy) / 3500);
    button.dispatchEvent(Object.assign(new Event('voicelevel'), {level}));
    turn.samples.set(block, turn.size);
    turn.size += block.length;
    if (energy > 320 ** 2) {
      turn.voiced += block.length;
      turn.last = turn.size;
    }
    if (turn.voiced >= 2400 && turn.size - turn.last >= 15200) return send(turn);
    if (turn.size === turn.samples.length) stop('Voice limit reached. Try a shorter request.');
    else if (!turn.voiced && turn.size >= 128000) stop('No speech detected. Tap to retry.');
  }

  button.addEventListener('click', async () => {
    if (active) return stop(idle);
    if (input.value) {
      status.textContent = 'Send or clear your draft first.';
      return;
    }
    if (form.querySelector('[type=submit]').disabled) return;
    const turn = active = {abort:new AbortController(), samples:new Int16Array(320000), size:0, voiced:0, last:0};
    phase('connecting', 'Allow microphone access to speak');
    turn.timer = setTimeout(() => stop('Voice timed out. Tap to retry.'), 30000);
    try {
      const context = turn.context = new AudioContext({sampleRate:16000});
      await context.resume();
      if (active !== turn) return;
      await context.audioWorklet.addModule('pcm.js');
      if (active !== turn) return;
      const stream = await navigator.mediaDevices.getUserMedia({audio:{channelCount:1, echoCancellation:true}});
      if (active !== turn) return stream.getTracks().forEach(track => track.stop());
      turn.stream = stream;
      turn.node = new AudioWorkletNode(context, 'sir-pcm');
      turn.node.port.onmessage = event => capture(turn, event.data);
      context.createMediaStreamSource(stream).connect(turn.node).connect(context.destination);
      phase('listening', 'Pause to send · Tap to cancel');
    } catch {
      if (turn === active) stop('Can’t start voice. Check microphone access or type below.');
    }
  });
  form.addEventListener('submit', () => stop(idle));
  input.addEventListener('input', () => {
    stop(idle);
    status.textContent = idle;
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(idle); });
  window.addEventListener('pagehide', () => stop(idle));
})();
