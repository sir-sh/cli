(() => {
  // Parsing only supplies editable defaults. The server validates and returns the final review.
  function defaults(kind, input, now = new Date()) {
    const seed = input.replace(/^(?:[:,-]\s*|(?:called|titled|named)\s+)/i, '').trim();
    if (kind === 'issue') return {title:seed};
    if (kind === 'mail') {
      const match = /^to\s+(\S+)(?:\s+(?:about|subject)\s+(.+?))?(?:\s+saying\s+(.+))?$/is.exec(seed);
      return match ? {to:match[1], title:match[2], body:match[3]} : {};
    }
    const match = /^(?:(.*?)\s+)?(today|tomorrow|\d{4}-\d\d-\d\d)(?:,)? at (\d{1,2})(?::(\d\d))?\s*(am|pm)?(?: for (\d{1,4}) minutes?)?[.!?]?$/i.exec(seed);
    if (!match) return {title:seed};
    const [, title, day, hour, minute = '00', half, minutes = '30'] = match;
    if (+minute > 59 || (half ? (+hour < 1 || +hour > 12) : (+hour > 23 || !match[4]))) return {title:seed};
    const h = half ? +hour % 12 + (half.toLowerCase() === 'pm' ? 12 : 0) : +hour;
    const date = new Date(now);
    if (/^tomorrow$/i.test(day)) date.setDate(date.getDate()+1);
    const pad = n => String(n).padStart(2, '0');
    const ymd = /^\d/.test(day) ? day : [date.getFullYear(),pad(date.getMonth()+1),pad(date.getDate())].join('-');
    return {title,when:ymd+'T'+pad(h)+':'+minute, minutes};
  }

  function bind(card, csrf, ready, setBusy) {
    const kind = card.dataset.action;
    const values = defaults(kind, card.dataset.seed);
    delete card.dataset.seed;
    const issue = kind === 'issue', mail = kind === 'mail';
    const verb = issue ? 'Create issue' : mail ? 'Open draft' : 'Add event';
    const heading = card.querySelector('h3');
    const make = (tag, text) => {
      const el = document.createElement(tag);
      if (text) el.textContent = text;
      return el;
    };
    const note = make('p', issue ? 'Visible to everyone who can read the repository. Mentions can notify people.' :
      mail ? 'Opens in Apple Mail for you to finish. Sir won’t send it.' :
      'Creates one calendar event without invitations. Shared calendars may be visible to others.');
    const form = make('form');
    form.autocomplete = 'off';
    const status = make('p');
    status.setAttribute('role','status');
    const buttons = make('div');
    buttons.className = 'action-buttons';
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    function field(name, label, type, limit, required = true) {
      const row = make('label',label);
      const input = make(type === 'textarea' ? 'textarea' : 'input');
      if (type !== 'textarea') input.type = type;
      input.name = name;
      input.required = required;
      if (limit) input.maxLength = limit;
      input.value = values[name] || '';
      row.append(input);
      form.append(row);
      return input;
    }
    if (mail) field('to','To','email',254);
    field('title',mail ? 'Subject' : 'Title','text',240);
    if (kind === 'event') {
      field('when','Starts in ' + zone,'datetime-local');
      const length = field('minutes','Duration in minutes','number');
      length.min = '1';
      length.max = '1440';
      length.value ||= '30';
    }
    field('body',mail ? 'Message' : issue ? 'Description (optional)' : 'Notes (optional)','textarea',4000,mail);
    let ticket, pending = false;
    function button(text, fn, primary = false) {
      const el = make('button',text);
      el.type = 'button';
      if (primary) el.className = 'action-primary';
      el.onclick = fn;
      return el;
    }
    function render(content) {
      card.replaceChildren(heading,note,content,status,buttons);
      if (card.isConnected) card.scrollIntoView({block:'nearest'});
    }
    function finish(message, url) {
      ticket = null;
      status.textContent = message;
      card.replaceChildren(heading,status);
      if (url) {
        const link = make('a','View on GitHub ↗');
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        card.append(link);
      }
    }
    function edit() {
      ticket = null;
      status.textContent = '';
      buttons.replaceChildren(button('Cancel', () => finish('Cancelled. Nothing was sent.')),
        button('Review', () => form.requestSubmit(),true));
      render(form);
    }
    function preview(data) {
      ticket = data.ticket;
      const list = make('dl');
      for (const [label, value] of Object.entries(data.details)) {
        list.append(make('dt',label),make('dd',value || '—'));
      }
      status.textContent = 'Check every detail. Approval expires in five minutes.';
      const approve = button(verb, () => request('approve'),true);
      buttons.replaceChildren(button('Edit', () => request('edit')),button('Cancel', () => request('cancel')),approve);
      render(list);
      // A double-click on Review must never authorize the new action.
      approve.disabled = true;
      setTimeout(() => { if (!pending) approve.disabled = false; },650);
    }
    async function request(stage) {
      if (pending || !card.isConnected) return;
      if (!ready()) {
        status.textContent = 'Finish the current voice or chat turn first.';
        return;
      }
      pending = true;
      const reviewing = stage === 'review';
      const params = reviewing ? new URLSearchParams(new FormData(form)) : new URLSearchParams({ticket});
      params.set('stage',stage === 'edit' ? 'cancel' : stage);
      params.set('_csrf',csrf);
      if (reviewing) {
        params.set('kind',kind);
        if (kind === 'event') params.set('zone',zone);
      }
      const controls = [...card.querySelectorAll('input, textarea, button')];
      controls.forEach(el => {el.disabled = true;});
      status.textContent = stage === 'approve' ? 'Waiting for the provider…' : 'Checking…';
      setBusy(true);
      try {
        const res = await fetch('action',{method:'POST',body:params,redirect:'error'});
        if (!res.ok) throw Error();
        const result = await res.json();
        if (stage === 'edit') {
          edit();
          if (result.error) status.textContent = 'Review the edited details again before approving.';
        } else if (result.error) {
          if (reviewing) status.textContent = result.error;
          else finish(result.error);
        } else if (reviewing) preview(result);
        else finish(result.message, result.url);
      } catch {
        if (stage === 'edit') {
          edit();
          status.textContent = 'Previous preview unavailable. Your edits are here for a new review.';
        } else if (reviewing) status.textContent = 'Review unavailable. Nothing was sent.';
        else finish(stage === 'approve' ? 'Result unknown. Check the destination before trying again.' :
          'Could not confirm cancellation. The preview will expire in five minutes.');
      } finally {
        controls.forEach(el => {el.disabled = false;});
        pending = false;
        setBusy(false);
      }
    }
    form.onsubmit = event => {
      event.preventDefault();
      request('review');
    };
    edit();
  }
  window.sirActions = {bind, defaults};
})();
