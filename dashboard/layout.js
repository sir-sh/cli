// Pure policy shared by dictation, keyboard commands and direct manipulation.
(() => {
  const names = {
    earnings: 'Stripe earnings', today: 'Today’s earnings', comparison: 'Previous week',
    workflows: 'Workflows', routines: 'Routines', attention: 'Needs attention',
    requests: 'Run requests', clock: 'Local time',
  };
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
      const items = [...new Set(item.items.filter(id => typeof id === 'string' && Object.hasOwn(names, id)))];
      const screen = {name, items, layout: presets.includes(item.layout) ? item.layout : 'auto'};
      if (i < 3) screens[i] = screen;
      else screens.push(screen);
    });
    return screens;
  }

  function choose(items, preference, width, height, reading = false) {
    if (!items.length && !reading) return 'focus';
    if (width < 820 || height < 590) return 'stack';
    if (reading) return 'split';
    if (preference !== 'auto' && presets.includes(preference)) return preference;
    if (items.length >= 4) return 'board';
    if ((items.length > 1 && items.includes('earnings')) || (items.length === 3 && width < 1000)) return 'split';
    return 'shelf';
  }

  function widgetList(text) {
    const ids = text.replace(/, and /g, ', ').split(/, | and /).map(label =>
      Object.keys(names).find(key => key === label || names[key].toLowerCase() === label));
    return ids.every(Boolean) ? [...new Set(ids)] : null;
  }

  function command(input, screens) {
    if (new TextEncoder().encode(input).length > 240) return null;
    const build = /^(?:sir[, ]+)?(?:create|build) (?:a )?(.{1,22}?) dashboard with (.+?)(?: widgets?)?[.!?]*$/i.exec(input.trim());
    if (build) {
      const items = widgetList(build[2].toLowerCase());
      if (items) return {create:build[1].trim(), items};
    }
    const text = input.trim().toLowerCase().replace(/^(?:sir[, ]+)?(?:please +)?/, '').replace(/[.!?\s]+$/, '');
    if (/^(focus( mode)?|hide (all )?widgets|clear (the )?screen)$/.test(text)) return {focus:true};
    if (/^(?:show|check) (?:me )?(?:my )?(?:daily |today['’]s )(?:stripe )?earnings$/.test(text)) return {index:2, finance:true, day:true};
    if (/^(?:compare (?:this week (?:to|with) last week|(?:my )?(?:stripe )?earnings)|(?:show|check) (?:me )?(?:my )?(?:(?:this week[’']?s? |weekly )?(?:stripe|stripe earnings|earnings)(?: this week)?))$/.test(text)) return {index:2, finance:true};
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

  // A dashboard navigation shortcut alone is not consent to speak amounts.
  const asksForAmounts = text => /\b(?:earnings|stripe)\b/i.test(text);
  const policy = {asksForAmounts, screenName, names, presets, defaults, restore, choose, command};
  if (typeof module !== 'undefined') module.exports = policy;
  else window.sirLayout = policy;
})();
