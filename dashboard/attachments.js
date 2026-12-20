// An explicit Send attaches the current selection. Picking a file never submits it.
(() => {
  const message = document.querySelector('#sir-message');
  if (!message) return;
  const form = message.form;
  const field = message.closest('.ask-field');
  const picker = document.createElement('span');
  picker.className = 'file-picker';
  picker.innerHTML = `<svg width="0" height="0" aria-hidden="true"><defs>
    <filter id="sir-liquid" x="-60%" y="-70%" width="220%" height="240%" color-interpolation-filters="sRGB">
      <feGaussianBlur stdDeviation="5"/><feColorMatrix type="matrix"
      values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 21 -9"/>
    </filter></defs></svg>
    <span class="liquid" aria-hidden="true"><i></i><i></i><i></i></span>
    <button type="button" class="file-toggle" aria-label="Add attachments" title="Up to 3 files · 1 MiB total" aria-expanded="false" aria-controls="file-actions">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M4 12h16"/></svg>
    </button>
    <span id="file-actions" inert>
      <button type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h9l5 5v13H5z M14 3v6h5 M9 13h6 M9 17h4"/></svg>Files</button>
      <button type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m4 18 5-4 3 2 4-5 5 6"/></svg>Photos</button>
    </span>`;
  field.before(picker);
  const toggle = picker.querySelector('.file-toggle');
  const actions = picker.querySelector('#file-actions');
  const tray = document.createElement('div');
  tray.className = 'file-tray';
  tray.setAttribute('aria-live', 'polite');
  form.after(tray);
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.hidden = true;
  picker.append(input);
  const pictures = '.png,.jpg,.jpeg,.webp';
  const formats = '.txt,.md,.csv,.log,.json,.yaml,.yml,.pdf,' + pictures;
  let files = [];
  let locked = false;
  function expand(open) {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close attachments' : 'Add attachments');
    picker.classList.toggle('expanded', open);
    actions.inert = !open;
  }
  toggle.addEventListener('click', () => expand(!picker.classList.contains('expanded')));
  picker.addEventListener('keydown', event => {
    if (event.key === 'Escape') { expand(false); toggle.focus(); }
  });
  picker.addEventListener('focusout', event => {
    if (event.relatedTarget && !picker.contains(event.relatedTarget) && !tray.contains(event.relatedTarget)) expand(false);
  });
  document.addEventListener('pointerdown', event => {
    if (!picker.contains(event.target) && !tray.contains(event.target)) expand(false);
  });
  actions.querySelectorAll('button').forEach((button, index) => {
    button.addEventListener('click', () => {
      expand(false);
      toggle.focus();
      input.accept = index ? pictures : formats;
      input.click();
    });
  });
  function render(error = '') {
    tray.replaceChildren();
    message.required = !files.length;
    form.dispatchEvent(new Event('attachmentschange'));
    toggle.disabled = locked;
    for (const file of files) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.disabled = locked;
      remove.title = file.name;
      remove.setAttribute('aria-label', 'Remove ' + file.name);
      const label = document.createElement('bdi');
      label.textContent = file.name;
      remove.append(label, ' ×');
      remove.addEventListener('click', () => {
        expand(false);
        files = files.filter(item => item !== file);
        render();
        toggle.focus();
      });
      tray.append(remove);
    }
    if (files.length) {
      const note = document.createElement('small');
      note.textContent = 'A question sends small text files, including names and contents, to your configured chat model. Images and PDFs show details only.';
      tray.append(note);
    }
    if (error) {
      const problem = document.createElement('small');
      problem.setAttribute('role', 'alert');
      problem.textContent = error;
      tray.append(problem);
    }
  }
  function add(incoming) {
    if (locked || !incoming.length) return;
    if (incoming.length + files.length > 3) return render('Choose up to three files.');
    const next = [...files, ...incoming];
    if (next.some(f => !f.size) || next.reduce((n, f) => n + f.size, 0) > 1048576)
      return render('Choose nonempty files up to 1 MiB combined.');
    if (next.some(f => !formats.split(',').some(ext => f.name.toLowerCase().endsWith(ext))))
      return render('Use text, Markdown, CSV, JSON, YAML, logs, PDF, PNG, JPEG or WebP.');
    files = next;
    render();
  }
  input.addEventListener('change', () => { add(input.files); input.value = ''; });
  form.addEventListener('dragover', event => {
    if (event.dataTransfer.types.includes('Files')) event.preventDefault();
  });
  form.addEventListener('drop', event => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    add(event.dataTransfer.files);
  });
  function append(data) {
    for (const file of files) data.append('attachments[]', file, file.name);
  }
  window.sirAttachments = {
    get count() { return files.length; },
    confirm() {
      window.sirWorkspace?.reviewDraft();
      render('Review your attachments, then press Send to share them with Sir.');
      message.focus();
    },
    async send() {
      const data = new FormData(form);
      data.set('file_count', String(files.length));
      append(data);
      locked = true;
      render();
      try {
        const response = await fetch('ask-files', { method:'POST', body:data, redirect:'error' });
        const result = await response.json();
        if (!response.ok || !result.reply) throw new Error(result.error || 'Upload failed.');
        files = [];
        return result.reply;
      } finally {
        locked = false;
        render();
      }
    },
  };
})();
