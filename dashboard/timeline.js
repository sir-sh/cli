// One timeline per editor. Only the server can issue an approval for another run.
(() => {
  const title = {edit:'Edit',review:'Review',fix:'Correction'};
  const label = {
    pending:'Awaiting approval',running:'Running',done:'Reported',changes:'Changes requested',
    approved:'Approved',limited:'Limit reached',failed:'No report',skipped:'Skipped',
    stopped:'Stop requested',unchanged:'Unchanged'
  };
  function element(tag,text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  }

  function timeline(parent, model, archived = false) {
    const box = element('section');
    box.className = 'chain';
    box.dataset.private = 'true';
    box.setAttribute('aria-label',archived ? 'Saved assignment' : 'Assignment timeline');
    const bar = element('div');
    bar.className = 'chain-bar';
    const meter = element('span');
    const brief = element('div',model.brief);
    brief.className = 'chain-brief';
    const list = element('ol');
    const live = element('small');
    live.setAttribute('role','status');
    bar.append(element('b',archived ? 'Saved timeline' : 'Assignment timeline'),meter);
    box.append(bar,brief,list,live);
    parent.append(box);

    const targets = [];
    function render() {
      const used = model.steps.filter(s=>s.type === 'fix' && !['pending','skipped'].includes(s.state)).length;
      meter.textContent = used + ' / ' + model.limit + ' corrections';
      list.replaceChildren();
      model.steps.forEach(({type,id,state},i) => {
        const item = element('li');
        item.dataset.state = state;
        const target = targets[i];
        const node = element(target ? 'button' : 'div');
        const status = label[state];
        if (target) {
          node.type = 'button';
          node.title = 'Go to step ' + (i+1);
          node.onclick = () => {
            target.tabIndex = -1;
            target.focus({preventScroll:true});
            target.scrollIntoView({block:'center'});
          };
        }
        const head = element('b',(i+1) + ' · ' + title[type]);
        if (window.sirTeam?.avatar) head.prepend(window.sirTeam.avatar(id));
        node.append(head,element('span','@' + id),element('small',status));
        item.append(node);
        list.append(item);
      });
    }
    render();
    if (archived) {
      live.textContent = 'Read-only snapshot · Status at save time. Approvals are not restored.';
      return;
    }
    const save = element('button','Save snapshot');
    save.type = 'button';
    save.onclick = () => {
      live.textContent = window.sirSession?.saveTimeline(model) || '';
    };
    if (window.sirSession?.saveTimeline) bar.append(save);
    return {
      box,
      move(container) { container.append(box); },
      next(type,id,target,assignment) {
        if (assignment) model.limit = assignment.limit;
        model.steps.push({type,id,state:'pending'});
        targets[model.steps.length-1] = target;
        render();
      },
      setLimit(value) { model.limit = value; render(); },
      state(state,target) {
        if (target) targets[model.steps.length-1] = target;
        model.steps.at(-1).state = state;
        render();
      }
    };
  }
  window.sirTimeline = (parent,id,brief) =>
    timeline(parent,{brief,limit:2,steps:[{id,type:'edit',state:'running'}]});
  for (const saved of window.sirSession?.timelines() || []) {
    const entry = element('article');
    timeline(entry,saved,true);
    document.querySelector('#thread').append(entry);
  }
})();
