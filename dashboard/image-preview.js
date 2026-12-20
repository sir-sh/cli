// Image bytes come only from the confirmed handoff, never from paths or URLs in a report.
window.sirImagePreview = (reply, provider, task) => {
  const box = document.createElement('figure');
  box.dataset.private = 'true';
  box.className = 'sir-image';
  const frame = document.createElement('div');
  const shader = document.createElement('canvas');
  const overlay = document.createElement('canvas');
  frame.setAttribute('aria-hidden', 'true');
  frame.append(shader, overlay);
  const label = document.createElement('figcaption');
  label.textContent = 'Waiting for an image from ' + provider + '…';
  box.append(frame, label);
  reply.append(box);

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let effect, timer, complete;
  let closed = false;
  function dispose() {
    closed = true;
    clearTimeout(timer);
    reduced.removeEventListener('change', stopMotion);
    effect?.dispose();
    effect = null;
  }
  function stopMotion() {
    if (!reduced.matches) return;
    if (complete) complete();
    else dispose();
  }
  if (!reduced.matches) {
    reduced.addEventListener('change', stopMotion);
    import('./butler.js').then(({createImageEffect}) => {
      if (closed || !box.isConnected) return;
      effect = createImageEffect(shader, overlay);
      timer = setTimeout(effect.pause, 4500);
    }).catch(dispose);
  }

  function unavailable(message) {
    dispose();
    frame.remove();
    label.textContent = message;
  }

  async function revealImage(encoded) {
    if (!encoded) return unavailable('The agent returned no supported PNG preview.');
    try {
      const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], {type:'image/png'}));
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      canvas.setAttribute('role','img');
      canvas.setAttribute('aria-label',provider + ' preview for ' + task);
      complete = () => {
        dispose();
        frame.replaceWith(canvas);
        label.textContent = provider + ' · PNG preview';
      };
      if (!effect || reduced.matches || document.hidden) return complete();
      label.textContent = 'Revealing image…';
      clearTimeout(timer);
      timer = setTimeout(complete, 3800);
      frame.style.aspectRatio = canvas.width + ' / ' + canvas.height;
      effect.reveal(canvas, complete);
    } catch {
      if (complete) complete();
      else unavailable('Could not decode this image. Check the agent report.');
    }
  }
  return {box, revealImage, dispose};
};
