(() => {
  const dollars = cents => (cents / 100).toLocaleString('en-US', {
    style:'currency', currency:'USD', minimumFractionDigits:cents % 100 ? 2 : 0,
  });
  const sum = values => values.reduce((total, x) => total + x, 0);
  const cumulative = values => values.map((_, i) => sum(values.slice(0, i + 1)));

  let nextGradient = 0;
  function graph(series, compare, large) {
    const gradient = 'violet-' + nextGradient++;
    const bottom = Math.min(0, ...series, ...compare);
    const top = Math.max(0, ...series, ...compare);
    const range = top - bottom || 1;
    const points = values => values.map((value, i) => [i * 100, 185 - (value - bottom) / range * 170]);
    function curve(values) {
      const pairs = points(values);
      return pairs.map(([x, y], i) => i
        ? `C${x-50},${pairs[i-1][1]} ${x-50},${y} ${x},${y}`
        : `M${x},${y}`).join(' ');
    }
    const grid = [15, 57.5, 100, 142.5, 185].map(y => `<path d="M0 ${y} H600" stroke="#7186bd" opacity=".19"/>`).join('');
    const path = curve(series);
    const label = series.map(dollars).join(', ');
    return `<svg class="trend" viewBox="0 0 600 200" preserveAspectRatio="none" role="img"
      aria-label="Seven days ending today, ${label}">
      <defs><linearGradient id="${gradient}" x2="0" y2="1">
        <stop stop-color="#935bff" stop-opacity=".65"/><stop offset="1" stop-color="#814aff" stop-opacity=".02"/>
      </linearGradient></defs>
      ${large ? grid : ''}
      <path d="${path} L600 200 L0 200 Z" fill="url(#${gradient})"/>
      ${compare.length ? `<path d="${curve(compare)}" fill="none" stroke="#749fff" stroke-dasharray="2 8" stroke-linecap="round" stroke-width="2.5" vector-effect="non-scaling-stroke"/>` : ''}
      <path class="trace" pathLength="1" d="${path}" fill="none" stroke="#cb97ff" stroke-width="3" vector-effect="non-scaling-stroke"/>
      <circle cx="600" cy="${points(series)[6][1]}" r="5" stroke="#b37cff" stroke-width="3" fill="white"/>
    </svg>`;
  }

  function finance(card, id, totals, period, expanded, change) {
    if (!totals) {
      card.insertAdjacentHTML('beforeend', '<strong>Unavailable</strong><small>Connect a local earnings export. See the dashboard guide.</small>');
      return;
    }
    const {week, previous, sample} = totals;
    if (sample) card.querySelector('h2').append(' · Sample');
    const before = sum(previous);
    const total = sum(week);
    const diff = before > 0 ? Math.round((total - before) / before * 100) : null;
    const value = id === 'comparison' ? before : id === 'today' || period === 'day' ? week[6] : total;
    const caption = {
      comparison: 'Prior 7 days', today: 'Today',
      earnings: period === 'day' ? 'Today · daily trend' : 'Last 7 days',
    }[id];
    card.insertAdjacentHTML('beforeend', `<strong>${dollars(value)}</strong><small>${caption}</small>`);
    if (id !== 'earnings') return;
    if (!expanded && period === 'week') {
      card.querySelector('small').append(' · Today ' + dollars(week[6]));
    }
    const big = expanded && period === 'week';
    if (diff !== null && period === 'week') {
      card.querySelector('small').insertAdjacentHTML('beforeend', `<b class="${diff < 0 ? 'negative' : 'positive'}">${diff > 0 ? '+' : ''}${diff}%</b>`);
    }
    if (expanded) {
      const group = document.createElement('div');
      group.className = 'period';
      for (const mode of ['day', 'week']) {
        const button = document.createElement('button');
        button.textContent = mode === 'day' ? 'Day' : 'Week';
        button.setAttribute('aria-pressed', mode === period);
        button.onclick = () => change(mode);
        group.append(button);
      }
      card.prepend(group);
    }
    card.insertAdjacentHTML('beforeend', graph(big ? cumulative(week) : week, big ? cumulative(previous) : [], expanded));
    if (expanded) {
      const days = Array.from({length:7}, (_, i) => {
        const d = new Date();
        d.setDate(d.getDate() - 6 + i);
        return `<span>${d.toLocaleDateString('en-US', {weekday:'short'})}</span>`;
      });
      card.insertAdjacentHTML('beforeend', `<div class="days">${days.join('')}</div>${big ? '<small class="legend">Cumulative earnings · Dotted line shows prior week</small>' : ''}`);
    }
  }

  // This surface accepts typed counts from /widgets, never workspace markup or free-form strings.
  window.sirWidget = (id, facts, period, expanded, change) => {
    const card = document.createElement('section');
    card.className = 'tile ' + id;
    const heading = document.createElement('h2');
    heading.textContent = window.sirLayout.names[id];
    card.append(heading);
    if (id === 'clock') {
      const now = new Date();
      card.insertAdjacentHTML('beforeend', '<strong></strong><small></small>');
      card.querySelector('strong').textContent = now.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});
      card.querySelector('small').textContent = now.toLocaleDateString([], {weekday:'long', month:'long', day:'numeric'});
    } else if (!facts) {
      card.insertAdjacentHTML('beforeend', '<small>Waiting for project data…</small>');
    } else if (id === 'routines' && facts.routines === null) {
      card.insertAdjacentHTML('beforeend', '<strong>Unavailable</strong><a href="attention">Check local storage ↗</a>');
    } else if (['earnings', 'today', 'comparison'].includes(id)) {
      finance(card, id, facts.earnings, period, expanded, change);
    } else {
      const [count, detail, href] = {
        workflows: [facts.workflows, 'Installed workflows', 'workflows'],
        routines: [facts.routines, facts.paused + ' paused · View routines', 'ask'],
        attention: [facts.issues, facts.issues ? 'Review follow-ups' : 'No recorded failures', 'attention'],
        requests: [facts.pending, 'Pending · ' + facts.active + ' running · Last 50 receipts', 'runs'],
      }[id];
      const number = document.createElement('strong');
      number.textContent = count;
      const link = document.createElement('a');
      link.textContent = detail + ' ↗';
      link.href = href;
      if (id === 'routines') link.onclick = event => {
        event.preventDefault();
        document.querySelector('[data-prompt="Show routines"]').click();
      };
      card.append(number, link);
    }
    return card;
  };
})();
