(() => {
  const button = document.querySelector('#sir-voice');
  const status = document.querySelector('#sir-voice-status');
  const input = document.querySelector('#sir-message');
  const form = input.form;
  const idle = status.textContent;
  let active, prepared;
  // Load before a single-worker loopback server starts a long provider request.
  // This never requests microphone access. Only a user gesture opens the stream.
  async function prepare() {
    let context;
    try {
      context=new AudioContext({sampleRate:16000});
      await context.audioWorklet.addModule('pcm.js');
      prepared=context;
    } catch { context?.close().catch(()=>{}); }
  }
  function releasePrepared() {
    const context=prepared;
    prepared=null;
    if (context && context!==active?.context) context.close().catch(()=>{});
  }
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
    turn.source?.disconnect?.();
    turn.source=null;
    if(turn.context!==prepared) turn.context?.close().catch(() => {});
    turn.context = turn.node = turn.stream = null;
  }

  function stop(reason, submitted = false) {
    if (!active) return;
    const turn = active;
    active = null;
    release(turn);
    turn.abort.abort();
    if (!submitted) window.sirConversation?.end();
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
    turn.timer = setTimeout(() => stop('Transcription timed out. Try again.'), turn.command ? 180000 : 45000);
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
      const response=turn.command?.(text);
      if (response) return stop(typeof response==='string'?response:'Pause requested for that step.', true);
      if (turn.command) {
        input.value=text;
        return stop('Review your draft before sending it.');
      }
      stop(idle, true);
      input.value = text;
      form.dataset.spoken = 'true';
      form.requestSubmit();
      delete form.dataset.spoken;
    } catch {
      if (turn === active) stop('I couldn’t transcribe that. Try again or type.');
    }
  }

  function deadline(turn) {
    clearTimeout(turn.timer);
    turn.timer = setTimeout(() => {
      if (turn === active) stop('Voice timed out. Tap to retry.');
    }, turn.monitoring ? 120000 : 30000);
  }

  function capture(turn, block) {
    if (turn !== active || (!turn.monitoring && button.dataset.phase !== 'listening')) return;
    const energy = block.reduce((sum, sample) => sum + sample * sample, 0) / block.length;
    const level = Math.min(1, Math.sqrt(energy) / 3500);
    button.dispatchEvent(Object.assign(new Event('voicelevel'), {level}));
    if (turn.monitoring) {
      // Only interrupt after sustained sound on the echo-cancelled microphone.
      turn.loud = energy > 750 ** 2 ? turn.loud + 1 : 0;
      turn.lead.push(block);
      if (turn.lead.length > 10) turn.lead.shift();
      if (turn.loud < 5) return;
      turn.monitoring = false;
      deadline(turn);
      // The lead already contains enough voiced samples to qualify as speech.
      turn.voiced = turn.loud * block.length;
      turn.last = turn.lead.length * block.length;
      window.sirConversation.interrupt();
      phase('listening', 'Listening · Pause to send');
      for (const sample of turn.lead) {
        turn.samples.set(sample, turn.size);
        turn.size += sample.length;
      }
      return;
    }
    if (turn.size + block.length > turn.samples.length) return stop('Voice limit reached.');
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

  async function begin(monitoring = false) {
    if (active?.monitoring && !monitoring) {
      active.monitoring = false;
      deadline(active);
      window.sirConversation.interrupt();
      phase('listening', 'Pause to send · Tap to cancel');
      return;
    }
    if (active) return stop(idle);
    if (input.value) {
      window.sirConversation?.end();
      status.textContent = 'Send or clear your draft first.';
      return;
    }
    if (form.querySelector('[type=submit]').disabled) return;
    const turn = active = {command:window.sirHandoffCommand,monitoring, lead:[], loud:0, abort:new AbortController(), samples:new Int16Array(320000), size:0, voiced:0, last:0};
    if (!monitoring) phase('connecting', 'Allow microphone access to speak');
    deadline(turn);
    try {
      const context = turn.context = prepared || new AudioContext({sampleRate:16000});
      turn.preloaded=context===prepared;
      await context.resume();
      if (active !== turn) return;
      if (context!==prepared && !turn.preloaded) await context.audioWorklet.addModule('pcm.js');
      if (active !== turn) return;
      const stream = await navigator.mediaDevices.getUserMedia({audio:{channelCount:1, echoCancellation:true}});
      if (active !== turn) return stream.getTracks().forEach(track => track.stop());
      turn.stream = stream;
      turn.node = new AudioWorkletNode(context, 'sir-pcm');
      turn.node.port.onmessage = event => capture(turn, event.data);
      turn.source=context.createMediaStreamSource(stream);
      turn.source.connect(turn.node).connect(context.destination);
      if (!turn.monitoring) phase('listening', 'Pause to send · Tap to cancel');
    } catch {
      if (turn === active) stop('Can’t start voice. Check microphone access or type below.');
    }
  }
  button.addEventListener('click', () => begin());
  window.sirMic = {
    begin,prepare,releasePrepared,
    finish() { stop(idle); },
    resume() {
      if (!active) return begin();
      if (!active.monitoring) return;
      active.monitoring = false;
      deadline(active);
      phase('listening', 'Listening · Pause to send');
    }
  };
  form.addEventListener('submit', () => stop(idle));
  input.addEventListener('input', () => {
    stop(idle);
    status.textContent = idle;
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(idle); });
  window.addEventListener('sir-clear-chat', () => { if (button.dataset.capturing) stop(idle); });
  window.addEventListener('pagehide', () => stop(idle));
})();
