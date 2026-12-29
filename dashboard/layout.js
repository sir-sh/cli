// Pure policy shared by dictation, keyboard commands and direct manipulation.
(() => {
  const names = {
    earnings: 'Stripe earnings', today: 'Today’s earnings', comparison: 'Previous week',
    workflows: 'Workflows', routines: 'Routines', attention: 'Needs attention',
    pulls: 'Pull requests', issues:'GitHub issues', mail:'Unread mail', calendar:'Calendar today',
    assignments:'Assignment inbox', requests: 'Run requests', clock: 'Local time',
  };
  // A widget is a bounded operation over the local 14-day export, never source code.
  const metrics = {mean:'Daily average', peak:'Best day', total:'Total earnings', change:'Change'};
  function metric(id) {
    const match = /^(mean|peak|total|change)-([1-7])$/.exec(id);
    return match && {op:match[1], days:Number(match[2])};
  }
  function title(id) {
    const m = metric(id);
    return m ? metrics[m.op] + ' · ' + m.days + (m.days === 1 ? ' day' : ' days') : names[id];
  }
  function measure(id, income) {
    const {op, days} = metric(id);
    const all = [...income.previous, ...income.week];
    const series = all.slice(-days);
    const sum = a => a.reduce((x,y) => x + y, 0);
    const total = sum(series);
    const prior = sum(all.slice(-2 * days, -days));
    return {series, prior, value: {
      mean:Math.round(total / days), total, peak:Math.max(...series), change:total - prior,
    }[op]};
  }
  function share(screen, id, label) {
    if (!/^[a-z](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(id) ||
        !/^[A-Za-z](?:[A-Za-z0-9 ]{0,20}[A-Za-z0-9])?$/.test(label) || !screen.items.length) return null;
    const {items, layout, wide = [], compact = []} = screen;
    return {schema:2, kind:'widget', id, title:label, version:1, items, layout, wide, compact};
  }
  const presets = ['auto', 'shelf', 'split', 'board'];
  const defaults = () => [
    {name: 'Home', items: []},
    {name: 'Overview', items: ['workflows', 'routines', 'attention']},
    {name: 'Finance', items: ['earnings', 'today', 'comparison']},
  ].map(screen => ({...screen, layout: 'auto'}));

  function screenName(value) {
    return value.trim().slice(0, 22).replace(/[.!?\s]+$/, '');
  }

  function restore(raw) {
    const screens = defaults();
    if (!Array.isArray(raw)) return screens;
    raw.slice(0, 10).forEach((item, i) => {
      if (!Array.isArray(item?.items) || typeof item.name !== 'string') return;
      const name = screens[i]?.name ?? screenName(item.name);
      if (!name || screens.some((s, j) => i !== j && s.name.toLowerCase() === name.toLowerCase())) return;
      const items = [...new Set(item.items.filter(id => typeof id === 'string' && (Object.hasOwn(names, id) || metric(id))))];
      const screen = {name, items, layout: presets.includes(item.layout) ? item.layout : 'auto'};
      for (const size of ['wide','compact']) {
        const ids = items.filter(id => Array.isArray(item[size]) && item[size].includes(id) && !screen.wide?.includes(id));
        if (ids.length) screen[size] = ids;
      }
      if (i < 3) screens[i] = screen;
      else screens.push(screen);
    });
    return screens;
  }

  function choose(items, preference, width, height, reading = false, brief = false) {
    if (!items.length && !reading && !brief) return 'focus';
    if (width < 820 || height < 590) return 'stack';
    if (reading || (brief && !items.length)) return 'split';
    if (preference !== 'auto' && presets.includes(preference)) return preference;
    if (items.length >= 4) return 'board';
    if ((items.length > 1 && items.includes('earnings')) || (items.length === 3 && width < 1000)) return 'split';
    return 'shelf';
  }

  function widgetList(text) {
    const ids = text.toLowerCase().replace(/'/g, '’').replace(/, and /g, ', ').split(/,\s*| and | plus /).map(label => {
      label = label.trim().replace(/^(?:my |the |a |an )/, '').replace(/ widgets?$/, '');
      const aliases = new Map([['inbox','mail'],['email','mail'],['github','pulls'],['revenue','earnings'],['weekly earnings','earnings'],['sales','earnings'],
        ['daily earnings','today'],['time','clock'],['failed runs','attention'],['failures','attention'],
        ['pending runs','requests'], ['last week','comparison']]);
      const direct = aliases.get(label) || Object.keys(names).find(key => key === label || names[key].toLowerCase() === label);
      if (direct) return direct;
      const clean = label.replace(/\b(?:one|two|three|four|five|six|seven)\b/g,
        word => 'one two three four five six seven'.split(' ').indexOf(word)+1);
      const span = clean.match(/\b([1-7])[- ]days?\b/);
      const intent = clean.replace(/\b(?:(?:(?:over|for|in) )?(?:the )?(?:last |past )?[1-7][- ]days?|in earnings|in revenue|stripe|earnings|weekly|revenue|sales)\b/g,' ')
        .replace(/\s+/g,' ').trim();
      const op = new Map([['daily average','mean'],['average','mean'],['average daily','mean'],['best day','peak'],
        ['peak','peak'],['change','change'],['growth','change'],['total','total']]).get(intent);
      if (op || (!intent && span && /\b(?:stripe|earnings|revenue|sales)\b/.test(clean))) return (op || 'total') + '-' + (span?.[1] || 7);
    });
    return ids.every(Boolean) ? [...new Set(ids)] : null;
  }

  function command(input, screens) {
    if (new TextEncoder().encode(input).length > 240) return null;
    input = input.trim().replace(/^(?:(?:hey )?sir[, ]+)?(?:(?:can|could|would) you )?(?:please )?/i,'');
    const build = /^(?:create|build|make|design) (?:me )?(?:a |an )?(.{1,22}?) (?:dashboard|screen) (?:with|showing|for) (.+?)(?: widgets?)?[.!?]*$/i.exec(input);
    if (build) {
      const items = widgetList(build[2].toLowerCase());
      if (items) return {create:build[1].trim(), items};
    }
    const text = input.trim().toLowerCase().replace(/^(?:sir[, ]+)?(?:please +)?/, '').replace(/[.!?\s]+$/, '');
    const pin = /^(?:add|build|create|make|pin) (?:me )?(?:a |an )?(?:widget (?:for|showing) (.+)|(.+) widget)$/.exec(text);
    if (pin) {
      const items = widgetList(pin[1] || pin[2]);
      if (items) return {pin:items};
    }
    // A dictated pause before a date qualifies the subject, not a second widget.
    if (/^(?:show|display|give) (?:me )?(?:my |the )?(?:stripe(?: earnings)?|earnings|sales|revenue),? today$/.test(text)) {
      return {index:2, finance:true, day:true};
    }
    if (/^(?:show|display|give) (?:me )?(?:my |the )?calendar(?: widgets?,? today|,? today widgets?)$/.test(text)) {
      return {items:['calendar']};
    }
    const display = /^(?:show|display|compare|give) (?:me )?(?:my )?(.+)$/.exec(text);
    if (display) {
      const items = widgetList(display[1]);
      const explicit = /\b(?:earnings|stripe|sales|revenue)\b| widgets?$/.test(text);
      if (items && (explicit || !items.some(id => ['today','comparison','earnings'].includes(id) || metric(id))) &&
          !items.every(id => ['pulls','issues','mail','calendar'].includes(id)) &&
          (items.length > 1 || items.some(metric))) return {items};
    }
    if (/^(?:how (?:is|are) (?:my|our|the) business doing|(?:show me |give me )?(?:a |my |the )?business (?:overview|briefing))(?: today)?$/.test(text)) return {business:true};
    if (/^(focus( mode)?|hide (all )?widgets|clear (the )?screen)$/.test(text)) return {focus:true};
    if (/^(?:show|check) (?:me )?(?:my )?(?:daily |today['’]s )(?:stripe )?earnings$/.test(text)) return {index:2, finance:true, day:true};
    if (/^(?:compare (?:this week (?:to|with) last week|(?:my )?(?:stripe )?earnings)|(?:show|check) (?:me )?(?:my )?(?:(?:this week[’']?s? |weekly )?(?:stripe|stripe earnings|earnings|sales|revenue)(?: this week)?))$/.test(text)) return {index:2, finance:true};
    const match = /^(?:show|display) (?:me )?(?:my )?(.+?) widgets?$/.exec(text);
    if (match) {
      const items = widgetList(match[1].replace(/'/g, '’'));
      if (items) return {items};
    }
    // "Show" stays available to operations and the built-in widgets.
    // "Open" is unambiguous even if the screen is named after a command.
    const direct = /^(?:open|go to|switch to) /.test(text);
    const destination = text.replace(/^(?:open|show|go to|switch to) /, '');
    for (const candidate of [destination, destination.replace(/^(?:my |the )?/, '').replace(/ dashboard$/, '')]) {
      const index = screens.findIndex(s => s.name.toLowerCase() === candidate);
      if (index >= 0 && (direct || index < 3)) return {index};
    }
    return null;
  }

  // Compare exact cents. A percentage has no useful baseline for zero or negative sales.
  function comparison(income, range) {
    const total = values => values.reduce((a,b) => a+b, 0);
    const day = range === 'day';
    const current = day ? income.week[6] : total(income.week);
    const previous = day ? income.week[5] : total(income.previous);
    const difference = current - previous;
    const percent = previous > 0 ? Math.round(Math.abs(difference) / previous * 1000) / 10 : null;
    return {current, previous, difference, percent};
  }

  function compareRequest(phrase, topic) {
    if (topic !== 'day' && topic !== 'week') return null;
    if (/^(?:what(?:'s|’s| is) the difference|how much (?:more|less|higher|lower)|how (?:does that|do they) compare|what changed)$/.test(phrase)) return topic;
    if (/^compare (?:that|today) (?:to|with) yesterday$/.test(phrase)) return topic === 'day' ? topic : null;
    if (/^compare that (?:to|with) last week$/.test(phrase)) return topic === 'week' ? topic : null;
    return null;
  }

  function pinAction(phrase, pinned) {
    if (/^(?:dismiss suggestion|not now|no thanks|no, thanks)$/.test(phrase)) return 'dismiss';
    if (pinned) return /^(?:undo pin|undo that pin|unpin (?:it|that|this) from home)$/.test(phrase) ? 'undo' : null;
    return /^(?:pin|add) (?:(?:that|this|it|this widget) )?to (?:my )?home(?: dashboard)?$/.test(phrase) ? 'pin' : null;
  }

  // A dashboard navigation shortcut alone is not consent to speak amounts.
  const asksForAmounts = text => /\b(?:earnings|stripe|sales|revenue)\b/i.test(text);
  const policy = {comparison, compareRequest, pinAction, measure, title, metric, share, asksForAmounts, screenName, names, presets, defaults, restore, choose, command};
  if (typeof module !== 'undefined') module.exports = policy;
  else window.sirLayout = policy;
})();
