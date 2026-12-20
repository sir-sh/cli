// Coordinates are relative to the square, object-fit:contain portrait.
window.sirPresence = (canvas, root, load = () => import('./butler.js')) => {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const tau = 2 * Math.PI;
  const colors = {
    idle:['#327aff','#7dcaff'], listening:['#248fff','#8cfbff'],
    thinking:['#835bff','#e1baff'], speaking:['#00cacf','#adffeb']
  };
  let ringStrength = 0;
  let actor, pending, offerAt = -Infinity;
  let mode = 'idle', frame, last = -Infinity, wordAt = -Infinity;

  function light(x, y, radius, color, alpha) {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
    glow.addColorStop(0, color);
    glow.addColorStop(1, 'transparent');
    ctx.globalAlpha = alpha;
    ctx.fillStyle = glow;
    ctx.fillRect(x-radius, y-radius, radius*2, radius*2);
  }

  // A glass rim behind the portrait. The same word cue drives Sir's mouth
  // and the travelling crests. Voices without boundaries use the wave cadence.
  function voiceRing(s, t, pulse, strength) {
    ctx.save();
    ctx.translate(0, .435*s);
    const radius = s * (.378 + .012*pulse);
    const tilt = .72*t;
    const dx = radius*Math.cos(tilt), dy = radius*Math.sin(tilt);
    const spectrum = ctx.createLinearGradient(-dx, -dy, dx, dy);
    spectrum.addColorStop(0, '#9efff5');
    spectrum.addColorStop(.14, '#12ccff');
    spectrum.addColorStop(.38, '#286aff');
    spectrum.addColorStop(.62, '#87faff');
    spectrum.addColorStop(.85, '#299cff');
    spectrum.addColorStop(1, '#485cff');
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    function trace(edge) {
      ctx.beginPath();
      for (let i = 0; i < 160; i++) {
        const a = i*tau/160;
        const bend = .58*Math.sin(3*a + 2.8*t) + .42*Math.sin(5*a - 2*t);
        const width = .014 + .011*Math.sin(2*a - 3*t);
        // Keep the crown clear of Sir's hair and the top of the canvas.
        const freedom = Math.min(1, .22 + 1.6*(1 + Math.sin(a)));
        const r = radius + s*freedom*((.013 + .028*pulse)*bend + edge*width);
        ctx.lineTo(r*Math.cos(a), r*Math.sin(a));
      }
      ctx.closePath();
    }
    function stroke(width, alpha, color = spectrum) {
      ctx.lineWidth = Math.max(.7, width*s);
      ctx.strokeStyle = color;
      ctx.globalAlpha = alpha*strength;
      ctx.stroke();
    }
    trace(0);
    // Graduated strokes avoid an expensive full-canvas blur at high DPI.
    stroke(.104, .04);
    stroke(.065, .07);
    stroke(.038, .12);
    stroke(.018, .22 + pulse*.14);
    stroke(.008, .85);
    stroke(.0026, .84, '#d6ffff');
    trace(-1);
    stroke(.004, .48);
    trace(1);
    stroke(.003, .63);
    ctx.restore();
  }

  // A pair of mirrored wave fronts. Travel toward Sir for input, away for output.
  function waves(w, s, t, pulse, [blue, ice]) {
    const listening = mode === 'listening';
    const speaking = mode === 'speaking';
    const speed = listening ? 4 : speaking ? -6 : -1;
    const amplitude = s * (speaking ? .055 + .085*pulse : listening ? .085 : .038);
    const step = Math.max(2.6, s/125);
    for (let x = .17*s; x < w/2; x += step) {
      const a = 15*x/s + speed*t;
      const envelope = Math.min(1, (x/s-.17)*9);
      const crest = Math.pow(.5 + .5*Math.cos(a), 4);
      const spread = (.5 + .5*Math.sin(.63*a)) * .009*s;
      for (let band = -6; band <= 6; band++) {
        const y = s*.44 + envelope * (amplitude * (Math.sin(a + band*.12) +
          .32*Math.sin(1.7*a + t + band*.17)) + band*(spread+1.5));
        const size = 1 + crest*1.6;
        ctx.fillStyle = Math.abs(band) < 2 ? ice : blue;
        ctx.globalAlpha = envelope * (.45 + .54*crest) * (1 - Math.abs(band)*.14);
        ctx.fillRect(x, y, size, size);
        ctx.fillRect(-x, y, size, size);
      }
    }
  }

  // Project inclined rings in depth, fading the rear arcs behind the head.
  function orbits(s, t, [blue, ice]) {
    for (let ring = -1; ring <= 1; ring++) {
      const tilt = ring*.55 + .15*Math.sin(t);
      const angle = 1.8*t + ring*tau/3;
      for (let i = 0; i < 240; i++) {
        const a = angle - tau*i/240;
        const z = Math.sin(a);
        const x = .45*Math.cos(a), y = .23*z;
        const u = s*(x*Math.cos(tilt) - y*Math.sin(tilt));
        const v = s*(.36 + x*Math.sin(tilt) + y*Math.cos(tilt));
        if (z < 0 && Math.abs(u) < .22*s) continue;
        const tail = Math.exp(-i/22);
        if (!i) light(u, v, s*.052, blue, .9);
        ctx.fillStyle = i < 16 ? ice : blue;
        ctx.globalAlpha = (.22 + .76*tail)*(.8 + .2*z);
        const size = 1.5 + 2.4*tail;
        ctx.fillRect(u, v, size, size);
      }
    }
  }

  function particles(s, t, pulse, [blue, ice]) {
    // Spiral seed distribution keeps the same stars across frames and resizes.
    const inward = mode === 'listening';
    const outward = mode === 'speaking';
    const heartbeat = .5 + .5*Math.sin(t*1.65);
    const origin = outward ? .66 : .33;
    light(0, origin*s, .48*s, blue, outward ? .13 + .16*pulse : .07 + heartbeat*.07);
    if (outward) light(.075*s, .66*s, .11*s, ice, .18 + .52*pulse);
    for (let i = 0; i < 640; i++) {
      const a = i*2.39996 + t*(mode === 'thinking' ? .55 : .045);
      const age = (i*.314159 + t*(outward ? .58 : inward ? .42 : .12)) % 1;
      const drift = inward ? 1-age : age;
      const radius = .22 + (outward ? .49 : inward ? .38 : .19)*drift;
      const x = Math.cos(a)*radius;
      const y = origin + Math.sin(a)*radius*(outward ? .46 : .97);
      if (y < 0 || y > .93) continue;
      const depth = .5 + .5*Math.sin(i*42 + t);
      const size = .65 + depth*1.7;
      ctx.fillStyle = i%4 ? blue : ice;
      ctx.globalAlpha = Math.sin(age*Math.PI)*(.28 + .7*depth)*Math.min(1, y*12, (.93-y)*9);
      ctx.fillRect(x*s, y*s, size, size);
    }
  }

  function paint(now, redraw = false) {
    if (document.hidden) return;
    if (!reduced.matches) frame = requestAnimationFrame(paint);
    if (!redraw && now-last < 32) return;
    const dt = Number.isFinite(last) ? (now-last)/1000 : 0;
    last = now;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const ratio = Math.min(2, devicePixelRatio);
    const s = Math.min(w,h);
    if (canvas.width !== Math.round(w*ratio) || canvas.height !== Math.round(h*ratio)) {
      canvas.width = Math.round(w*ratio);
      canvas.height = Math.round(h*ratio);
    }
    ctx.setTransform(ratio,0,0,ratio,0,0);
    ctx.clearRect(0,0,w,h);
    ctx.translate(w/2, (h-s)/2);
    const t = reduced.matches ? 0 : now/1000;
    // Some local voices don't report word boundaries. Keep a gentle cadence then.
    const pulse = reduced.matches ? .45 : Math.max(Math.exp(-Math.max(0, now-wordAt)/165),
      .28 + .13*Math.sin(12*t) + .11*Math.sin(19*t));
    if (mode === 'thinking') orbits(s,t,colors[mode]);
    else waves(w,s,t,pulse,colors[mode]);
    particles(s,t,pulse,colors[mode]);
    const target = mode === 'speaking' ? 1 : 0;
    ringStrength = reduced.matches ? target : ringStrength + (target-ringStrength)*Math.min(1, dt*12);
    if (ringStrength > .01) voiceRing(s, t, pulse, ringStrength);
    const hand = actor?.draw(now/1000, reduced.matches, s, ratio);
    const age = (now-offerAt)/1000;
    if (hand && !reduced.matches && mode === 'idle' && age > .28 && age < 1.26) {
      // Keep the stream anchored to the projected palm during the layout transition.
      const palm = Math.min(s, w/1.2);
      const x = hand.x*palm/9, y = s*.5-hand.y*palm/9;
      const strength = Math.sin(Math.PI*(age-.28)/.98);
      for (let i=0; i<124; i++) {
        const u = (age*1.6+i*.618034)%1;
        const px = x+(-w/2-x)*u;
        const py = y-s*(.042+.27*u+.07*Math.sin(u*Math.PI))+.033*s*Math.sin(13*i+age*6)*u;
        ctx.globalAlpha = strength*Math.sin(Math.PI*u);
        ctx.fillStyle = i%3 === 0 ? '#99faff' : '#2c99ff';
        ctx.fillRect(px,py,1+i%3,1+i%3);
      }
    }
  }

  function restart() {
    cancelAnimationFrame(frame);
    // Resize clears the canvas, not the elapsed time since the last frame.
    paint(performance.now(), true);
  }
  reduced.addEventListener('change', () => {
    if (reduced.matches) {
      pending = undefined;
      offerAt = -Infinity;
      for (const animation of root.getAnimations({subtree:true})) animation.cancel();
    }
    restart();
  });
  document.addEventListener('visibilitychange', restart);
  new ResizeObserver(restart).observe(canvas);
  restart();
  // Load entirely from the local CLI. Keep the portrait if WebGL or the module fails.
  if (canvas.parentElement && window.WebGL2RenderingContext) {
    load().then(({createButler}) => {
      actor = createButler(canvas.parentElement);
      const now = performance.now();
      actor?.set(mode, now/1000);
      if (pending && now - pending.at < 1660) actor?.present(pending.layout, pending.at/1000);
      pending = undefined;
      restart();
    }).catch(() => { actor = undefined; });
  }
  return {
    set(phase) {
      const next = phase === 'transcribing' ? 'thinking' : phase === 'connecting' ? 'listening' : phase;
      if (next === mode) return;
      mode = next;
      pending = undefined;
      offerAt = -Infinity;
      actor?.set(mode, performance.now()/1000);
      wordAt = -Infinity;
      restart();
    },
    present(layout) {
      if (reduced.matches || mode !== 'idle') return;
      const now = performance.now();
      offerAt = layout === 'split' ? now : -Infinity;
      if (actor) actor.present(layout, now/1000);
      else pending = layout === 'focus' ? undefined : {layout, at:now};
    },
    word() {
      if (mode !== 'speaking' || reduced.matches) return;
      wordAt = performance.now();
      actor?.word(wordAt/1000);
    }
  };
};
