(() => {
  const $ = selector => document.querySelector(selector);
  const policy = window.sirLayout;
  const intro = $('[data-workspace]');
  if (!policy || !window.sirWidget || !intro || !window.HTMLDialogElement) return;
  const key = 'sir.screens.v1.' + intro.dataset.workspace;
  let screens = policy.defaults();
  let revision = null;
  try {
    revision = localStorage.getItem(key);
    screens = policy.restore(JSON.parse(revision));
  } catch {}
  const thread = $('#thread');
  const message = $('#sir-message');
  const voice = $('#sir-voice');
  const status = $('#sir-voice-status');
  const composer = $('.composer');
  const form = message.form;
  const oldNav = $('body > header');
  const info = $('main > details');
  const menu = document.createElement('dialog');
  const main = $('main');
  const paths = {
    home:'M3 10 12 3 21 10V21H15V14H9V21H3Z',
    chart:'M5 20V14M12 20V8M19 20V3',
    work:'M3 7H21V20H3ZM8 7V4H16V7M3 12Q12 16 21 12M12 13V16',
    add:'M12 4V20M4 12H20',
    edit:'M15 5L19 9M3 21L4 16L17 3Q18 2 19 3L21 5Q22 6 21 7L8 20Z',
    grid:'M3 3H10V10H3ZM14 3H21V10H14ZM3 14H10V21H3ZM14 14H21V21H14Z',
    keyboard:'M2 5H22V19H2ZM6 9H6.1M10 9H10.1M14 9H14.1M18 9H18.1M6 12H6.1M10 12H10.1M14 12H14.1M18 12H18.1M8 15H16',
    mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0ZM5 11v1a7 7 0 0 0 14 0v-1M12 19V22M9 22H15',
    chat:'M21 11A9 8 0 0 1 8 18L3 20L4 15A9 8 0 1 1 21 11Z',
    settings:'M3 6H14M18 6H21M3 18H6M10 18H21M14 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0M6 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
    menu:'M3 6H21M3 12H21M3 18H21',
    close:'M5 5L19 19M5 19L19 5',
    send:'M12 20V4M5 11L12 4L19 11',
  };
  const icon = id => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[id]}"/></svg>`;
  const tool = (id, label, glyph) => `<button type="button" id="${id}" aria-label="${label}" title="${label}">${icon(glyph)}</button>`;
  const root = document.createElement('div');
  root.id = 'workspace';
  root.dataset.project = intro.dataset.workspace;
  root.innerHTML = `<div class="top">
    <div class="brand"><i></i>Sir <small>Local</small></div>
    <div id="tabs" role="group" aria-label="Dashboards"></div>
    <div class="tools"><button id="add">${icon('add')}<span>Add widget</span></button>${tool('edit','Edit layout','edit')}</div>
    </div>
    <aside class="rail" aria-label="Shortcuts">
      ${tool('browse','Project menu','menu')}${tool('start','Home','home')}${tool('money','Finance','chart')}${tool('overview','Overview','work')}
      ${tool('new','New dashboard','add')}${tool('preferences','Layout settings','settings')}
    </aside>
    <div class="stage">
      <section id="assistant" aria-label="Sir">
        <div class="aura"><canvas aria-hidden="true"></canvas><img alt="" src="portrait.webp"></div>
        <h1 aria-live="polite"></h1>
        <p id="subtitle"></p>
        <div class="dock"><span class="voice-light" aria-hidden="true"></span>${tool('keyboard','Type a message','keyboard')}${tool('talk','Voice input','mic')}${tool('history','Conversation and shortcuts','chat')}</div>
        <div id="entry"></div>
      </section>
      <div id="surface"><section id="home-brief" aria-label="Project briefing" hidden></section><div id="suggestion" hidden></div><div id="tiles"></div><div id="reader"></div></div>
    </div>
    <div id="notice" role="status"></div>`;
  menu.id = 'options';
  menu.setAttribute('aria-labelledby', 'option-title');
  menu.innerHTML = `<div class="dialogtitle"><h2 id="option-title"></h2>${tool('dismiss','Close dialog','close')}</div><div id="choices"></div>`;
  document.body.append(menu);
  const shortcuts = $('.shortcuts');
  const note = $('.composer .note');
  const provider = composer.querySelector('p:not([id]):not(.note)');
  root.querySelector('#entry').append(form);
  root.querySelector('#assistant').append(status);
  if (provider) root.querySelector('#assistant').append(provider);
  root.querySelector('#reader').append(shortcuts, thread, note, info);
  voice.classList.add('driver');
  root.append(voice);
  oldNav.hidden = true;
  main.replaceChildren(root);
  document.body.classList.add('adaptive');
  message.placeholder = 'Ask Sir…';
  form.querySelector('button').innerHTML = icon('send');
  form.querySelector('button').setAttribute('aria-label', 'Ask Sir');
  const talk = $('#talk');
  const head = $('#assistant h1');
  const subtitle = $('#subtitle');
  const reader = $('#reader');
  const choices = $('#choices');
  menu.onclose = () => { if (!menu.open) choices.replaceChildren(); };
  let active = 0;
  let temporary = null;
  let reading = Boolean($('#answer').textContent.trim());
  let facts;
  let period = 'week';
  let caption = '';
  let dictated = false;
  let typed = voice.hidden;
  let noticeTimer;
  let lastLayout;
  let lastTopic;
  let comparing = false;
  function clearComparison() {
    if (!comparing) return;
    comparing = false;
    caption = '';
    displayVoice();
  }
  const suggestion = $('#suggestion');
  let offer;
  function dismissOffer() {
    offer = null;
    suggestion.hidden = true;
    suggestion.replaceChildren();
  }
  const clearTopic = () => { clearComparison(); dismissOffer(); lastTopic = null; window.sirConnections?.clear(); tiles(); };
  const current = () => screens[active];
  const visible = () => temporary ?? current().items;

  function notify(text) {
    clearTimeout(noticeTimer);
    $('#notice').textContent = text;
    noticeTimer = setTimeout(() => { $('#notice').textContent = ''; }, 4300);
  }

  function persist(layouts) {
    const next = JSON.stringify(layouts);
    localStorage.setItem(key, next);
    revision = next;
  }

  function save() {
    try {
      persist(screens);
    } catch {
      notify('Browser storage is off. Changes last until you leave.');
    }
  }

  function action(label, callback, title) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    if (title) button.setAttribute('aria-label', title);
    button.onclick = callback;
    return button;
  }

  // Keep the live chart, keyboard and voice session in place while the user decides.
  function showOffer(id, pinned = false, warning = null) {
    offer = {id, pinned};
    const text = document.createElement('span');
    text.setAttribute('role','status');
    const label = policy.title(id);
    const button = action(pinned ? 'Undo pin' : 'Pin to Home', () => {
      if (!offer || offer.id !== id || offer.pinned !== pinned) return;
      caption = applyOffer(pinned ? 'undo' : 'pin');
      displayVoice();
      if (!suggestion.hidden) suggestion.querySelector('button').focus({preventScroll:true});
      else $('#history').focus({preventScroll:true});
    });
    button.dataset.wave = '';
    const close = action('×', () => {
      dismissOffer();
      (typed ? message : talk).focus({preventScroll:true});
    }, 'Dismiss suggestion');
    suggestion.replaceChildren(text, button, close);
    suggestion.hidden = false;
    text.textContent = warning || (pinned ? label + ' pinned to Home' : 'Keep ' + label + ' on Home?');
  }

  function applyOffer(command) {
    const {id} = offer;
    comparing = false;
    dismissOffer();
    if (command === 'dismiss') return 'Suggestion dismissed.';
    const undo = command === 'undo';
    const home = screens[0];
    const label = policy.title(id);
    // Commit the proposed layout first. A failed edit must never leak into a later save.
    const items = undo ? home.items.filter(item => item !== id) : [...new Set([...home.items, id])];
    try {
      if (localStorage.getItem(key) !== revision) {
        const warning = 'Layout changed in another tab. Reload before editing Home.';
        notify(warning);
        return warning;
      }
      persist([{...home, items}, ...screens.slice(1)]);
    } catch {
      const warning = 'Could not save ' + label + '. Home is unchanged. Try again.';
      showOffer(id, undo, warning);
      return warning;
    }
    home.items = items;
    if (active === 0 && !temporary) tiles();
    if (undo) {
      notify('Pin undone.');
      return 'Removed ' + label + ' from Home.';
    }
    showOffer(id, true);
    return 'Pinned ' + label + ' to Home.';
  }

  function nav() {
    const tabs = $('#tabs');
    const restoreFocus = tabs.contains(document.activeElement);
    tabs.replaceChildren(...screens.map((screen, index) => {
      const button = action(screen.name, () => select(index));
      button.setAttribute('aria-pressed', index === active);
      return button;
    }), action('+', create, 'Create dashboard'));
    const selected = tabs.children[active];
    if (restoreFocus) selected.focus({preventScroll:true});
    tabs.scrollLeft = selected.offsetLeft - tabs.clientWidth / 2 + selected.clientWidth / 2;
    ['start','overview','money'].forEach((id, i) => $('#'+id).setAttribute('aria-pressed', i === active));
  }

  // Capture the origin before the action changes the layout or closes a dialog.
  let wave;
  function ripple(event) {
    if (!event.isTrusted || event.button !== 0 || event.ctrlKey || event.metaKey ||
        event.altKey || event.shiftKey || !(event.target instanceof Element)) return;
    const control = event.target.closest([
      '#talk', '#entry button[type=submit]', '#tabs button[aria-pressed=false]',
      '.rail button[aria-pressed=false]', '.shortcuts [data-prompt]', '[data-playback]',
      '.file-toggle[aria-expanded=false]', '[data-mode]:not([data-mode=cancel])', 'button[data-wave]'
    ].join(','));
    if (!control || control.matches(':disabled, [aria-disabled=true]') ||
        typeof control.animate !== 'function' || matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)').matches) return;
    if (control instanceof HTMLButtonElement && control.type === 'submit' && control.form?.matches(':invalid')) return;
    const rect = control.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    // Keyboard activation and implicit form submission have no pointer location.
    const x = event.detail ? event.clientX : cx;
    const y = event.detail ? event.clientY : cy;
    const leanX = Math.max(-28, Math.min(28, x - cx));
    const leanY = Math.max(-20, Math.min(20, y - cy));
    wave?.remove();
    const front = document.createElement('span');
    wave = front;
    front.className = 'sir-action-wave';
    front.setAttribute('aria-hidden', 'true');
    front.style.left = x + 'px';
    front.style.top = y + 'px';
    document.body.append(front);
    const animation = front.animate([
      {transform:'translate(-50%,-50%) scale(.12)', opacity:0},
      {transform:'translate(-50%,-50%) scale(.085)', opacity:.95, offset:.1},
      {transform:'translate(-50%,-50%) scale(.45)', opacity:.67, offset:.36},
      {transform:'translate(-50%,-50%) translate(' + leanX + 'px,' + leanY + 'px) scale(1)', opacity:0}
    ], {duration:680, easing:'cubic-bezier(.32,.48,.41,1)', fill:'forwards'});
    animation.onfinish = animation.oncancel = () => {
      front.remove();
      if (wave === front) wave = undefined;
    };
  }
  document.addEventListener('click', ripple, true);

  const presence = window.sirPresence?.($('.aura canvas'), root);
  let speaking = false;
  let openedWidgets = false;
  const dock = $('.dock');
  voice.addEventListener('voicelevel', event => {
    if (voice.dataset.phase === 'listening') dock.style.setProperty('--voice-level', event.level);
  });
  function displayVoice() {
    const capturing = voice.dataset.capturing === 'true';
    const phase = capturing ? voice.dataset.phase || 'connecting' :
      speaking ? 'speaking' : thread.getAttribute('aria-busy') === 'true' ? 'thinking' : 'idle';
    const labels = {connecting:'Connecting…', listening:'Listening…', transcribing:'Transcribing…',
      thinking:'Thinking…', speaking:'Speaking…'};
    root.dataset.presence = phase;
    if (phase !== 'listening') dock.style.removeProperty('--voice-level');
    if (capturing || (phase === 'thinking' && thread.dataset.spoken === 'true')) {
      dock.dataset.voiceGlow = phase === 'listening' ? 'listening' : 'processing';
    } else delete dock.dataset.voiceGlow;
    presence?.set(phase);
    root.classList.toggle('typing', typed && !capturing);
    const title = labels[phase] || (reading ? 'Conversation' :
      briefState() && !visible().length ? 'Your briefing' :
      !visible().length ? 'How can I help?' : temporary ? 'Your widgets' : current().name);
    if (head.textContent !== title) head.textContent = title;
    const hints = {connecting:'Preparing voice input', listening:'Speak your request',
      transcribing:'Preparing your transcript', thinking:'Waiting for a reply', speaking:'Reading aloud'};
    subtitle.textContent = hints[phase] || caption || (reading ? 'Ask a follow-up or choose a shortcut.' :
      briefState() ? 'Say “Brief me” to hear from the team.' :
      visible().length ? 'What would you like to see?' : 'Ask about your project or open a dashboard.');
    talk.setAttribute('aria-label', voice.hidden ? 'Switch to text' : voice.textContent);
    talk.title = talk.getAttribute('aria-label');
    talk.disabled = voice.disabled || (phase === 'thinking' && !thread.hasAttribute('data-handoff-active'));
    talk.innerHTML = icon(voice.hidden ? 'chat' : capturing ? 'close' : 'mic');
    $('#keyboard').setAttribute('aria-pressed', typed);
    $('#history').setAttribute('aria-pressed', reading);
  }

  const briefKey = 'sir.brief.v1.' + intro.dataset.workspace;
  const panel = $('#home-brief');
  function loadBriefing() {
    try {
      const value = JSON.parse(localStorage.getItem(briefKey));
      if (['alerts','daily','off'].includes(value?.mode) && /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value.time) && Number.isFinite(value.until)) return value;
    } catch {}
    return {mode:'alerts', time:'08:00', until:0};
  }
  let prefs = loadBriefing();
  function setBriefing(next) {
    prefs = next;
    try { localStorage.setItem(briefKey, JSON.stringify(prefs)); }
    catch { notify('Briefing preferences apply to this tab only.'); }
    show();
  }
  function briefSettings() {
    const field = document.createElement('label');
    field.textContent = 'On Home';
    const mode = document.createElement('select');
    for (const [id,label] of [['alerts','When attention is needed'],['daily','Daily and when attention is needed'],['off','Off']]) {
      mode.add(new Option(label, id));
    }
    mode.value = prefs.mode;
    field.append(mode);
    const time = document.createElement('input');
    time.type = 'time';
    time.value = prefs.time;
    const label = document.createElement('label');
    label.append('Daily time on this device',time);
    mode.onchange = () => { label.hidden = mode.value !== 'daily'; };
    mode.onchange();
    const note = document.createElement('p');
    note.textContent = 'Sir checks this project while Home is open. No notifications, model calls or account access. Saving clears any snooze.';
    const choices = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = 'Morning briefing · Review before reading';
    choices.append(legend);
    for (const [id,[title]] of Object.entries(window.sirPlans?.sources || {})) {
      if (id === 'project') continue;
      const row = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = id;
      box.checked = morning().includes(id);
      row.append(box,title);
      choices.append(row);
    }
    open('Briefings', field, label, note, choices, action('Save preferences', () => {
      if (mode.value === 'daily' && !time.value) return time.focus();
      menu.close();
      setBriefing({mode:mode.value, time:time.value || prefs.time, until:0, checks:[...choices.querySelectorAll('input:checked')].map(box => box.value)});
    }));
  }
  function morning() {
    return Array.isArray(prefs.checks) ? prefs.checks : [];
  }
  function briefState() {
    return active === 0 && !temporary && !reading && window.sirTeam?.briefingState?.(facts, prefs);
  }
  function askFromBriefing(prompt) {
    if (message.value || window.sirAttachments?.count || voice.dataset.capturing === 'true' || thread.getAttribute('aria-busy') === 'true' || speaking) {
      return notify('Finish the current turn or clear your draft first.');
    }
    message.value = prompt;
    form.requestSubmit();
  }
  function drawBriefing(state) {
    panel.hidden = !state;
    if (!state) return;
    const restore = panel.contains(document.activeElement) && document.activeElement.textContent;
    panel.className = visible().length ? 'compact-brief' : '';
    const team = document.createElement('div');
    team.className = 'brief-team';
    for (const id of ['triage','schedule','approvals','review']) team.append(window.sirTeam.avatar(id));
    team.append(state.daily ? 'Daily briefing' : 'Project briefing');
    const heading = document.createElement('h2');
    heading.textContent = state.title;
    const stats = document.createElement('div');
    stats.className = 'brief-stats';
    for (const [label,value] of [['Attention',facts.issues],['Approvals',facts.pending],['Due',facts.due],['Paused',facts.paused]]) {
      const cell = document.createElement('span');
      const count = document.createElement('b');
      count.textContent = value ?? '–';
      cell.append(count, label);
      stats.append(cell);
    }
    const actions = document.createElement('div');
    actions.className = 'brief-actions';
    const prompt = state.daily && morning().length ? 'Morning briefing' : 'Brief me';
    const ask = action(prompt, () => askFromBriefing(prompt));
    ask.dataset.wave = '';
    function delay(until) {
      setBriefing({...prefs, until});
      $('#start').focus({preventScroll:true});
    }
    actions.append(ask, action('In 1 hour', () => delay(Date.now()+3600000)),
      action('Hide today', () => delay(new Date().setHours(24,0,0,0))), action('Settings', briefSettings));
    panel.replaceChildren(team, heading, stats, actions);
    if (restore) [...actions.children].find(button => button.textContent === restore)?.focus({preventScroll:true});
  }

  function layout() {
    const screen = current();
    const custom = !temporary && (screen.wide?.length || screen.compact?.length);
    const preference = custom && screen.layout === 'auto' ? 'split' : screen.layout;
    const brief = briefState();
    drawBriefing(brief);
    const size = policy.choose(visible(), preference, innerWidth, innerHeight, reading, !!brief);
    const changed = size !== lastLayout;
    root.dataset.layout = lastLayout = size;
    root.dataset.reading = reading;
    reader.hidden = !reading;
    $('#tiles').hidden = reading || (!!brief && !visible().length);
    displayVoice();
    return changed;
  }

  function tiles() {
    const target = $('#tiles');
    const expanded = ['split','stack'].includes(lastLayout);
    const oldFocus = target.contains(document.activeElement) && document.activeElement.textContent;
    const screen = current();
    target.classList.toggle('sized', !temporary && !!(screen.wide?.length || screen.compact?.length));
    const widgets = visible().map(id => {
      const size = temporary ? 'auto' : screen.wide?.includes(id) ? 'wide' : screen.compact?.includes(id) ? 'compact' : 'auto';
      const card = window.sirWidget(id, facts, period, size === 'wide' || (expanded && size !== 'compact'), mode => {
        if (lastTopic === 'day' || lastTopic === 'week') lastTopic = mode;
        period = mode;
        comparing = false;
        caption = '';
        displayVoice();
        tiles();
      });
      card.dataset.size = size;
      return card;
    });
    target.dataset.count = widgets.length;
    target.replaceChildren(...widgets);
    if (oldFocus) [...target.querySelectorAll('button,a')].find(el => el.textContent === oldFocus)?.focus({preventScroll:true});
  }

  function show() {
    layout();
    nav();
    tiles();
    const surface = $('#surface');
    surface.scrollTop = 0;
    $('.stage').scrollTop = 0;
    for (const animation of surface.getAnimations()) animation.cancel();
    presence?.present(reading ? 'focus' : lastLayout);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches && lastLayout !== 'focus') {
      surface.animate([{opacity:0,transform:'translateY(16px)'},{opacity:1,transform:'none'}],
        {duration:420, easing:'ease-out'});
    }
  }

  function select(index, items = null) {
    comparing = false;
    dismissOffer();
    lastTopic = null;
    active = index;
    temporary = items;
    caption = '';
    reading = false;
    period = 'week';
    show();
  }

  function open(title, ...nodes) {
    dismissOffer();
    lastTopic = null;
    window.sirConversation?.end();
    $('#option-title').textContent = title;
    choices.replaceChildren(...nodes);
    if (!menu.open) menu.showModal();
  }
  $('#dismiss').onclick = () => menu.close();
  $('#browse').onclick = () => {
    const links = oldNav.cloneNode(true);
    links.hidden = false;
    open('Project menu', links, action('Open conversation', () => { menu.close(); conversation(); }));
  };

  function create(proposal) {
    const items = proposal?.items || [];
    if (screens.length >= 10) return notify('Remove a custom dashboard to make room.');
    const input = document.createElement('input');
    input.maxLength = 22;
    input.value = proposal?.create || '';
    input.placeholder = 'Dashboard name';
    input.setAttribute('aria-label', 'Dashboard name');
    const confirm = action('Create dashboard', () => {
      const name = policy.screenName(input.value);
      if (!name || screens.some(s => s.name.toLowerCase() === name.toLowerCase())) {
        input.setCustomValidity('Choose a unique dashboard name.');
        return input.reportValidity();
      }
      screens.push({name, items, layout:proposal.layout || 'auto',
        wide:[...(proposal.wide || [])], compact:[...(proposal.compact || [])]});
      save();
      select(screens.length - 1);
      if (items.length) menu.close();
      else library();
    });
    input.oninput = () => input.setCustomValidity('');
    input.onkeydown = event => { if (event.key === 'Enter') confirm.click(); };
    const summary = document.createElement('p');
    summary.textContent = items.length ? items.map(policy.title).join(' · ') :
      'Choose a name, then add your first widget.';
    open('New dashboard', input, summary, confirm);
    input.focus();
  }

  function library() {
    const entries = Object.entries(policy.names).map(([id, name]) => {
      const present = current().items.includes(id);
      const button = action(name + (present ? '  ✓' : '  +'), () => {
        current().items.push(id);
        save();
        select(active);
        menu.close();
      });
      button.dataset.wave = '';
      button.disabled = present;
      return button;
    });
    for (const preset of JSON.parse(intro.dataset.presets || '[]')) {
      entries.push(action('New dashboard · ' + preset.title, () => create({...preset, create:preset.title, items:[...preset.items]})));
    }
    open('Add to ' + current().name, action('Build a metric…', metricEditor), ...entries);
  }

  function addWidgets(items) {
    const screen = current();
    screen.items = [...new Set([...screen.items, ...items])];
    save();
    select(active);
    if (menu.open) menu.close();
  }

  function propose(items) {
    const preview = window.sirWidget(items[0], facts, 'week', false);
    preview.inert = true;
    const note = document.createElement('p');
    note.textContent = items.map(policy.title).join(' · ');
    open('Add to ' + current().name + '?', note, preview,
      action('Add to dashboard', () => addWidgets(items)), action('New dashboard', () => create({items})));
  }

  function metricEditor() {
    const form = document.createElement('div');
    form.innerHTML = '<label>Stripe earnings <select aria-label="Calculation"><option value="mean">Daily average</option><option value="total">Total</option><option value="change">Change from prior period</option><option value="peak">Best day</option></select></label>' +
      '<label>Period <input aria-label="Days" type="number" min="1" max="7" required value="7"> days</label>';
    const days = form.querySelector('input');
    open('Build a metric', form, action('Preview widget', () => {
      if (days.reportValidity()) propose([form.querySelector('select').value + '-' + Number(days.value)]);
    }));
  }

  function share() {
    const screen = current();
    const form = document.createElement('div');
    form.innerHTML = '<p>Share the layout and widget definitions only. Your figures, chat and project name stay here. Choose a public name.</p>' +
      '<label>Public title <input maxlength="22" placeholder="Morning desk"></label>' +
      '<label>Registry ID <input maxlength="40" placeholder="morning-desk"></label><pre></pre>';
    const [label, id] = form.querySelectorAll('input');
    const preview = form.querySelector('pre');
    const download = document.createElement('a');
    download.textContent = 'Download preset';
    const submit = document.createElement('code');
    function update() {
      const piece = policy.share(screen, id.value, label.value);
      download.hidden = !piece;
      submit.hidden = !piece;
      preview.textContent = piece ? JSON.stringify(piece,null,2) :
        'Use letters, numbers and spaces in the title. Start both fields with a letter. Use lowercase letters, digits and internal hyphens for the ID.';
      if (!piece) return;
      download.download = piece.id + '.json';
      download.href = 'data:application/json;charset=utf-8,' + encodeURIComponent(preview.textContent + '\n');
      submit.textContent = 'sir piece submit widget/' + piece.id + ' --file=' + download.download;
    }
    form.oninput = update;
    update();
    const help = document.createElement('p');
    help.textContent = 'Review the JSON, then run this command from its folder to propose a registry PR. Nothing is published automatically.';
    open('Share via registry', form, download, help, submit);
  }

  function settings() {
    const screen = current();
    const group = document.createElement('div');
    group.className = 'presets';
    for (const mode of policy.presets) {
      const button = action({auto:'Auto', shelf:'Shelf', split:'Split', board:'Grid'}[mode], () => {
        screen.layout = mode;
        save();
        select(active);
        menu.close();
      });
      button.setAttribute('aria-pressed', screen.layout === mode);
      group.append(button);
    }
    const rows = screen.items.map((id, index) => {
      const row = document.createElement('div');
      row.className = 'manage';
      const name = policy.title(id);
      const size = document.createElement('select');
      size.setAttribute('aria-label', name + ' size');
      for (const value of ['Auto','Wide','Compact']) size.add(new Option(value, value.toLowerCase()));
      size.value = screen.wide?.includes(id) ? 'wide' : screen.compact?.includes(id) ? 'compact' : 'auto';
      function resize(value) {
        for (const option of ['wide','compact']) {
          screen[option] = (screen[option] || []).filter(key => key !== id);
          if (option === value) screen[option].push(id);
        }
      }
      size.onchange = () => { resize(size.value); save(); select(active); };
      function change(remove) {
        screen.items.splice(index, 1);
        if (remove) resize('auto');
        if (!remove) screen.items.splice(index - 1, 0, id);
        save();
        select(active);
        settings();
        $('#dismiss').focus();
      }
      const up = action('↑', () => change(false), 'Move '+name+' earlier');
      up.disabled = index === 0;
      row.append(name, size, up, action('Remove', () => change(true), 'Remove '+name));
      return row;
    });
    const help = document.createElement('p');
    help.textContent = 'Auto adapts to your widgets. Narrow windows stack content. Layouts are saved in this browser.';
    open('Layout · ' + screen.name, group, help, ...rows, action('Add widget', library), action('Briefings', briefSettings));
    if (screen.items.length) choices.append(action('Share via registry', share));
    if (active >= 3) choices.append(action('Delete dashboard', () => {
      open('Delete '+screen.name+'?', action('Cancel', settings), action('Delete', () => {
        screens.splice(active, 1);
        save();
        select(0);
        menu.close();
      }));
    }));
  }

  function conversation() {
    comparing = false;
    dismissOffer();
    reading = true;
    caption = '';
    typed = true;
    show();
    message.focus({preventScroll:true});
  }

  function handle(text, reply) {
    clearComparison();
    openedWidgets = false;
    if (dictated) status.textContent = '';
    const phrase = text.trim().toLowerCase().replace(/[.!?]+$/, '');
    const decision = offer && policy.pinAction(phrase.replace(/^please /,''), offer.pinned);
    if (decision) {
      reply.textContent = applyOffer(decision);
      if (dictated) typed = false;
      dictated = false;
      caption = reply.textContent;
      displayVoice();
      return true;
    }
    dismissOffer();
    const compare = policy.compareRequest(phrase, lastTopic);
    let cmd = compare ? {index:2, finance:true, day:compare === 'day'} : policy.command(text, screens);
    if (!cmd && ['finance','day','week'].includes(lastTopic) && /^(?:and |what about |how about )(today|this week|last week|yesterday)$/.test(phrase)) {
      if (phrase.endsWith('yesterday')) {
        lastTopic = null;
        reply.dataset.followup = 'What were my earnings yesterday?';
        conversation();
        return false;
      }
      else if (phrase.endsWith('last week')) cmd = {items:['comparison'], prior:true};
      else cmd = {index:2, finance:true, day:phrase.endsWith('today')};
    }
    if (!cmd && /^(save (?:this|that)(?: as a dashboard)?|pin (?:this|that))$/.test(phrase) && !reading && visible().length) {
      const screen = current();
      const items = [...visible()];
      cmd = phrase.startsWith('pin') ? {pin:items} : {
        create:'', items, layout:screen.layout,
        wide:temporary ? [] : screen.wide,
        compact:temporary ? [] : screen.compact,
      };
    }
    if (!cmd && lastTopic === 'calendar' && /^(?:and |what about |how about )(tomorrow|today)$/.test(phrase)) {
      lastTopic = null;
      reply.dataset.followup = 'Check my calendar ' + phrase.split(' ').pop();
      conversation();
      return false;
    }
    lastTopic = null;
    if (cmd?.business) {
      const urgent = facts?.issues > 0;
      cmd.items = urgent ? ['attention','earnings','requests','mail'] : ['earnings','today','attention','mail'];
    }
    if (cmd?.pin) {
      reply.textContent = 'Review the widget before saving.';
      dictated = false;
      propose(cmd.pin);
      return true;
    }
    if (!cmd) {
      dictated = false;
      conversation();
      return false;
    }
    if (cmd.create !== undefined) {
      reply.textContent = 'Review the proposed screen before saving.';
      dictated = false;
      create(cmd);
      return true;
    }
    if (dictated) {
      typed = false;
    }
    dictated = false;
    const index = cmd.index ?? active;
    const needsChart = cmd.finance && !screens[index].items.includes('earnings');
    select(index, cmd.focus ? [] : needsChart ? policy.defaults()[2].items : cmd.items ?? null);
    if (cmd.day) {
      period = 'day';
      tiles();
    }
    openedWidgets = true;
    caption = text;
    displayVoice();
    reply.textContent = cmd.focus ? 'Widgets hidden.' : cmd.items ? 'Here are your widgets.' : 'Opened ' + current().name + '.';
    if (compare || cmd.prior || cmd.finance && (policy.asksForAmounts(text) || /^(?:(?:and|what about|how about) )?(?:today|this week)$/.test(phrase))) {
      reply.dataset.finance = 'true';
      const income = facts?.earnings;
      if (!facts) reply.textContent = 'The dashboard hasn’t loaded the figures. Please try again in a moment.';
      else if (!income) reply.textContent = 'Connect an earnings export to see the figures.';
      else {
        lastTopic = cmd.prior ? 'finance' : period;
        const usd = cents => (cents / 100).toLocaleString('en-US', {style:'currency', currency:'USD'});
        const {current, previous, difference, percent} = policy.comparison(income, period);
        const sample = income.sample ? 'Sample data. ' : '';
        if (compare) {
          const earlier = cmd.day ? 'yesterday' : 'the prior seven days';
          const rate = percent ? ' (' + percent + '%)' : '';
          reply.textContent = sample + (difference ?
            usd(Math.abs(difference)) + rate + (difference > 0 ? ' more' : ' less') + ' than ' + earlier + '.' :
            'No change from ' + earlier + '.') + ' ' + usd(current) + ' versus ' + usd(previous) + '.';
          comparing = true;
          caption = reply.textContent;
          displayVoice();
        } else {
          reply.textContent = sample + (cmd.prior ?
            'The prior seven days total ' + usd(previous) + '.' : cmd.day ?
            'Today’s earnings are ' + usd(current) + '.' :
            'The last seven days total ' + usd(current) + ', compared with ' + usd(previous) + ' in the prior seven days.');
        }
      }
    }
    if (!cmd.prior && cmd.items?.length && facts?.earnings) {
      const label = cmd.items.map(policy.title).join(', ');
      reply.textContent = 'Showing ' + label + '.';
      if (!cmd.business && cmd.items.some(id => policy.metric(id)) && /\b(?:earnings|revenue|stripe|sales)\b/i.test(text)) {
        lastTopic = 'finance';
        reply.dataset.finance = 'true';
        reply.textContent = (facts.earnings.sample ? 'Sample data. ' : '') +
          cmd.items.filter(id => policy.metric(id)).map(id => policy.title(id) + ' is ' +
            (policy.measure(id, facts.earnings).value / 100).toLocaleString('en-US', {style:'currency', currency:'USD'})).join('. ');
      }
    }
    if (cmd.business) {
      reply.textContent = (facts ? (facts.issues ? facts.issues + ' project items need attention.' : 'No recorded project failures.') : 'I’m checking the project.') +
        (facts?.earnings ? ' I’ve put the sales trend on screen.' : ' Connect an earnings export to see sales.') +
        ' Select Check my inbox for unread mail.';
      caption = reply.textContent;
      displayVoice();
    }
    const id = cmd.finance ? 'earnings' : cmd.items?.length === 1 ? cmd.items[0] : null;
    if (cmd.finance && facts?.earnings && !cmd.day && !cmd.prior && !compare && window.sirSession?.learn?.('earnings')) {
      reply.textContent += ' Your weekly check is in My checklists.';
    }
    if (id && ((!policy.metric(id) && !['earnings','today','comparison'].includes(id)) || facts?.earnings) && !screens[0].items.includes(id)) {
      if (window.sirSession?.repeat(id)) {
        showOffer(id);
        reply.textContent += ' Say “Pin to Home” to keep ' + policy.title(id) + '.';
      }
    }
    return true;
  }

  function type() {
    typed = true;
    dictated = false;
    displayVoice();
    message.focus({preventScroll:true});
  }
  $('#start').onclick = () => select(0);
  $('#money').onclick = () => select(2);
  $('#overview').onclick = () => select(1);
  $('#new').onclick = create;
  $('#add').onclick = library;
  $('#edit').onclick = $('#preferences').onclick = settings;
  $('#history').onclick = () => {
    if (!reading) return conversation();
    reading = false;
    show();
  };
  $('#keyboard').onclick = () => {
    if (!typed || message.value || voice.hidden) return type();
    typed = false;
    displayVoice();
  };
  talk.onclick = () => {
    if (voice.hidden) return type();
    voice.click();
  };
  voice.addEventListener('capturechange', () => {
    if (!voice.dataset.capturing && message.value) typed = dictated = true;
    displayVoice();
  });
  new MutationObserver(displayVoice).observe(thread, {attributeFilter:['aria-busy','data-handoff-active']});
  new MutationObserver(displayVoice).observe(voice, {attributes:true, childList:true});
  window.addEventListener('resize', () => {
    if (!layout()) return;
    tiles();
    // Discard a pending or active gesture aimed at the previous layout.
    presence?.present('focus');
  });
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) dismissOffer();
    if (event.key === briefKey || event.key === null) {
      prefs = loadBriefing();
      if (active === 0 && !reading) show();
    }
  });
  function connected(answer, request = '') {
    const ids = window.sirConnections?.capture(answer) || [];
    if (reading && answer.querySelector('[data-finance]')) {
      // The server can return both day and week totals. Only carry an explicit range forward.
      const day = /\b(?:today|daily)\b/i.test(request);
      const week = /\b(?:this week|weekly|last seven days)\b/i.test(request);
      lastTopic = day === week || /\byesterday\b/i.test(request) ? 'finance' : day ? 'day' : 'week';
    }
    if (reading && answer.querySelector('[data-calendar]') && !answer.querySelector('[data-connection]:not([data-calendar])')) {
      lastTopic = 'calendar';
    }
    // The local server reads the export on every request. Supersede an older
    // periodic fetch before accepting a follow-up to its dated reply.
    if (lastTopic === 'day' || lastTopic === 'week') return refresh(true);
    if (!ids.length) return;
    tiles();
    const card = document.createElement('div');
    card.dataset.private = 'true';
    const keep = ids.length === 1 && window.sirSession?.repeat(ids[0]) && !screens[0].items.includes(ids[0]);
    card.append(action('View widgets', () => select(active,ids)));
    if (keep) card.append(action('Keep on Home', () => { active = 0; addWidgets(ids); }));
    answer.append(card);
  }
  function refreshAccounts(ids) {
    if (!reading && ids.some(id => visible().includes(id))) tiles();
  }
  window.sirWorkspace = {morning, propose, refreshChecks, refreshAccounts, showChecks:ids => select(active,ids), askFromBriefing, connected, forget:clearTopic, resetTopic() { dismissOffer(); lastTopic = null; }, handle, conversation, reviewDraft: type, playback(active) {
    speaking = active;
    displayVoice();
  }, word:() => presence?.word(), reveal:(target = thread.lastElementChild) => {
    displayVoice();
    // A reply may finish after the user has left the conversation.
    if (reading || openedWidgets) presence?.present(lastLayout);
    openedWidgets = false;
    if (reading) {
      $('#surface').scrollTop = Math.max(0, target.offsetTop - 95);
      if (lastLayout === 'stack') target.scrollIntoView({block:'nearest'});
    }
  }};
  show();

  let loading;
  async function refreshChecks(signal) {
    if (signal?.aborted) return;
    const controller = new AbortController();
    const stop = () => controller.abort();
    signal?.addEventListener('abort',stop,{once:true});
    const timer = setTimeout(stop,4000);
    try {
      await refresh(true,controller.signal);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort',stop);
    }
  }
  async function refresh(force = false, signal) {
    if (force !== true && (loading || document.hidden)) return;
    const token = loading = {};
    try {
      const result = await fetch('widgets', {redirect:'error',signal});
      if (!result.ok) throw Error();
      const next = await result.json();
      if (token !== loading) return;
      const changed = !facts || JSON.stringify(next) !== JSON.stringify(facts);
      if (JSON.stringify(facts?.earnings) !== JSON.stringify(next.earnings)) clearComparison();
      facts = next;
      const brief = briefState();
      if (Boolean(brief) === panel.hidden) show();
      else {
        if (brief) drawBriefing(brief);
        if (changed || visible().includes('clock')) tiles();
      }
    } catch {
      if (token !== loading) return;
      clearComparison();
      facts = null;
      if (!panel.hidden) show();
      else tiles();
      notify('Project data unavailable. Retrying in a minute.');
    } finally { if (token === loading) loading = null; }
  }
  refresh();
  setInterval(refresh, 60000);
  document.addEventListener('visibilitychange', refresh);
})();
