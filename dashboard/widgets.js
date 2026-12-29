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
    const {difference, percent, previous:baseline} = window.sirLayout.comparison(totals, period);
    const value = id === 'comparison' ? before : id === 'today' || period === 'day' ? week[6] : total;
    const caption = {
      comparison: 'Prior 7 days', today: 'Today',
      earnings: period === 'day' ? 'Today vs yesterday' : 'Last 7 days',
    }[id];
    card.insertAdjacentHTML('beforeend', `<strong>${dollars(value)}</strong><small>${caption}</small>`);
    if (id !== 'earnings') return;
    if (!expanded && period === 'week') {
      card.querySelector('small').append(' · Today ' + dollars(week[6]));
    }
    const big = expanded && period === 'week';
    const delta = document.createElement('b');
    delta.className = difference < 0 ? 'negative' : 'positive';
    const rate = percent ? ' (' + percent + '%)' : '';
    delta.textContent = difference ? (difference > 0 ? '+' : '−') + dollars(Math.abs(difference)) + rate : 'No change';
    card.querySelector('small').append(delta);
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
      const legend = big ? 'Cumulative earnings · Dotted line shows prior week' : 'Daily earnings · Yesterday ' + dollars(baseline);
      card.insertAdjacentHTML('beforeend', '<div class="days">' + days.join('') + '</div><small class="legend">' + legend + '</small>');
    }
  }

  const snapshots = new Map();
  const connections = new Map([['mail','Check my inbox'], ['pulls','Check GitHub pull requests'],
    ['calendar','Check my calendar today'], ['issues','Check GitHub issues']]);
  window.sirConnections = {
    capture(answer) {
      const updated = [];
      for (const row of answer.querySelectorAll('[data-connection]')) {
        const id = row.dataset.connection;
        if (!connections.has(id)) continue;
        snapshots.set(id, {count:Number(row.dataset.count), at:new Date().toLocaleString([], {weekday:'short',hour:'2-digit',minute:'2-digit'})});
        updated.push(id);
      }
      return updated;
    },
    clear:() => snapshots.clear(),
  };

  // This surface accepts typed counts from /widgets, never workspace markup or free-form strings.
  window.sirWidget = (id, facts, period, expanded, change) => {
    const card = document.createElement('section');
    card.className = 'tile ' + id;
    const heading = document.createElement('h2');
    heading.textContent = window.sirLayout.title(id);
    card.append(heading);
    if (id === 'assignments') {
      window.sirAssignments?.widget(card);
      return card;
    }
    if (connections.has(id)) {
      const snapshot = snapshots.get(id);
      const note = document.createElement('small');
      if (snapshot) {
        const number = document.createElement('strong');
        number.textContent = snapshot.count > 5 ? '6+' : snapshot.count;
        card.append(number);
      }
      note.textContent = snapshot ? 'Checked ' + snapshot.at : 'Check on demand';
      const check = document.createElement('button');
      check.type = 'button';
      check.textContent = connections.get(id);
      check.onclick = () => {
        const message = document.querySelector('#sir-message');
        if (message.value || window.sirAttachments?.count || message.form.querySelector('[type=submit]').disabled) {
          window.sirWorkspace?.conversation();
          return;
        }
        message.value = connections.get(id);
        message.form.requestSubmit();
      };
      card.append(note,check);
    } else if (id === 'clock') {
      const now = new Date();
      card.insertAdjacentHTML('beforeend', '<strong></strong><small></small>');
      card.querySelector('strong').textContent = now.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});
      card.querySelector('small').textContent = now.toLocaleDateString([], {weekday:'long', month:'long', day:'numeric'});
    } else if (!facts) {
      card.insertAdjacentHTML('beforeend', '<small>Waiting for project data…</small>');
    } else if (id === 'routines' && facts.routines === null) {
      card.insertAdjacentHTML('beforeend', '<strong>Unavailable</strong><a href="attention">Check local storage ↗</a>');
    } else if (window.sirLayout.metric(id)) {
      if (!facts.earnings) {
        card.insertAdjacentHTML('beforeend', '<small>Connect a local earnings export.</small>');
        return card;
      }
      const {series, value, prior} = window.sirLayout.measure(id, facts.earnings);
      const {op, days} = window.sirLayout.metric(id);
      const label = op === 'change' ? 'Against ' + dollars(prior) + ' in the preceding period' : 'Ending today';
      const bars = document.createElement('div');
      bars.className = 'daily-bars';
      bars.setAttribute('role','img');
      bars.setAttribute('aria-label','Daily earnings: ' + series.map(dollars).join(', '));
      const scale = Math.max(1,...series.map(Math.abs));
      for (const amount of series) {
        const bar = document.createElement('i');
        bar.style.height = Math.max(4, Math.abs(amount) / scale * 100) + '%';
        bar.title = dollars(amount);
        if (amount < 0) bar.className = 'loss';
        bars.append(bar);
      }
      card.insertAdjacentHTML('beforeend', '<strong>' + (op === 'change' && value > 0 ? '+' : '') +
        dollars(value) + '</strong><small>' + (facts.earnings.sample ? 'Sample · ' : '') + label + '</small>');
      if (days > 1) card.append(bars);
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
