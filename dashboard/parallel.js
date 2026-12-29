// A shared stream lets the loopback server service two approved jobs without
// a second listener. Slot numbers always refer to the displayed order.
(() => {
  async function consume(stream, receive) {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    const finished = new Set();
    let buffer = '';
    try {
      while (finished.size < 2) {
        const {value,done} = await reader.read();
        if (done) throw Error('Incomplete handoff');
        buffer += decoder.decode(value,{stream:true});
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          const event = JSON.parse(line);
          if (![0,1].includes(event.slot) || finished.has(event.slot)) throw Error('Unexpected handoff');
          if (event.result) finished.add(event.slot);
          else if (typeof event.stage !== 'string') throw Error('Missing status');
          receive(event);
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  const create = (tag,text) => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    return el;
  };
  function button(label,fn) {
    const el = create('button',label);
    el.type = 'button';
    el.onclick = fn;
    return el;
  }

  // The handoff and its offer share this exact response object, even across a late transcript.
  const pending=new WeakMap();
  function paused(checkpoint,assignment) {
    const retire=pending.get(checkpoint);
    pending.delete(checkpoint);
    retire?.(assignment);
  }

  function offer(parent, review, controls, correction = false, chain, checkpoint) {
    if (!review) return;
    const panel = create('section');
    panel.className = 'patch-review';
    panel.dataset.private = 'true';
    parent.append(panel);
    if (review.reason) {
      if (review.limited) chain?.state('limited');
      if (review.unchanged) chain?.state('unchanged');
      panel.append(create('small',review.reason));
      return;
    }
    const {id,label,focus,base,patch,ticket} = review;
    chain?.next(correction ? 'fix' : 'review',id,panel,review.assignment);
    const header = create('strong',label + ' · ' + focus);
    controls.face(header,id);
    const action = correction ? 'correction' : 'review';
    const status = create('p',correction ? 'Return to @' + id + ' · Edit access' : 'Review available · Read only');
    if (correction) panel.className += ' correction';
    status.setAttribute('role','status');
    let limit,pause;
    const inspect = button(correction ? 'Preview corrections' : 'Preview diff',() => {
      if (!controls.ready()) return;
      const diff = create('pre');
      // Keep every byte of the displayed text, including line endings, out of HTML parsing.
      for (const line of patch.match(/[^\n]*\n|[^\n]+$/g) || []) {
        const span = create('span',line);
        if (line.startsWith('+')) span.className = 'added';
        if (line.startsWith('-')) span.className = 'removed';
        diff.append(span);
      }
      diff.className = 'patch-lines';
      diff.tabIndex = 0;
      const details = correction
        ? 'Check these findings before sending. ' + label + ' can edit a new copy of this diff at ' + base
        : 'Check for sensitive data. This sends the captured diff and allows access to committed code at ' + base;
      const note = create('small',details + '. Later edits are excluded. Both worktrees share your account and repository. Provider fees may apply. Approval expires 10 minutes after the proposal is created.');
      const approve = button((correction ? 'Allow fixes by ' : 'Send to ') + label,run);
      approve.className = 'patch-send';
      const findings = correction ? [create('small','Original assignment for @' + id),create('pre',review.brief),
        create('small','Findings to send'),create('pre',review.feedback)] : [];
      if (review.assignment?.round === 0 && !review.assignment.locked) {
        const field = create('label','Correction limit');
        field.className = 'chain-limit';
        limit = create('select');
        limit.setAttribute('aria-label','Correction limit');
        for (let i=0;i<=review.assignment.max;i++) {
          const option = create('option',i ? i + (i===1 ? ' round' : ' rounds') : '0 · Review only');
          option.value = String(i);
          limit.append(option);
        }
        limit.value = String(review.assignment.limit);
        limit.onchange = () => chain?.setLimit(Number(limit.value));
        field.append(limit,create('small','Locked after sending. Each run needs approval.'));
        findings.push(field);
      }
      panel.replaceChildren(header,status,...findings,diff,note,approve,skip);
      if (pause) panel.append(pause);
      controls.reveal(panel);
      diff.focus();
    });
    let started = false;
    const skip = button(correction ? 'Skip corrections' : 'Skip review',() => {
      if (started) return;
      started = true;
      chain?.state('skipped');
      if (checkpoint) window.sirAssignments.request('skip',checkpoint).then(result=>controls.refreshAssignment?.(result.assignment)).catch(()=>{
        panel.append(create('small','Could not update checkpoint. Refresh the inbox.'));
      });
      panel.replaceChildren(create('small',correction ? 'Skipped. No findings were sent.' : 'Skipped. No diff was sent.'));
    });
    panel.append(header,status,inspect,skip);
    if (checkpoint) {
      pending.set(checkpoint,assignment=>{
        started=true;
        panel.replaceChildren(create('small','Paused. Continue from the assignment inbox.'),button('Open inbox',window.sirAssignments.openInbox));
        controls.refreshAssignment?.(assignment);
      });
      pause=button('Pause assignment',async()=>{
        if (started || !controls.ready()) return;
        started = true;
        try {
          const result=await window.sirAssignments.request('pause',checkpoint);
          paused(checkpoint,result.assignment);
        } catch { status.textContent='Refresh the inbox to see current state.'; }
      });
      panel.append(pause);
    }

    async function run() {
      if (started || !controls.begin()) return;
      started = true;
      const abort = new AbortController();
      const onHide = () => abort.abort();
      window.addEventListener('pagehide',onHide);
      try {
        chain?.state('running');
        controls.activity([id]);
        status.textContent = correction ? 'Preparing corrections…' : 'Preparing read-only review…';
        const stop = button('Stop ' + action,onHide);
        panel.replaceChildren(header,status,stop);
        controls.reveal(panel);
        const body = new URLSearchParams({_csrf:controls.csrf,ticket,mode:correction ? 'edit' : 'review'});
        if (limit) body.set('correctionLimit',limit.value);
        const response = await controls.delegate(body,status,abort.signal);
        if (abort.signal.aborted) throw Error('Stopped');
        window.sirAssignments?.notify(response.assignment);
        panel.replaceChildren(header,status);
        const verdict = !correction && response.text?.match(/^(REQUEST_CHANGES|APPROVE)[ \t]*(?:\r?\n|$)/);
        const done = correction ? 'Correction report' : verdict?.[1] === 'APPROVE' ? 'No changes requested' :
          verdict ? 'Changes requested' : 'Review complete';
        status.textContent = response.error || (response.text ? done + ' · ' + base : 'No ' + action + ' report. Check CLI login and permissions.');
        const report = verdict ? response.text.slice(verdict[0].length) : response.text;
        if (report) panel.append(create('pre',report));
        if (response.worktree) panel.append(create('small','Worktree · ' + response.worktree));
        chain?.state(response.error || !response.text ? 'failed' : verdict?.[1] === 'APPROVE' ? 'approved' : verdict ? 'changes' : 'done');
        chain?.move(parent);
        const next=!response.error && response.text && (correction ? response.review : response.correction);
        if (next) offer(parent,next,controls,!correction,chain,response.assignment);
        controls.refreshAssignment?.(response.assignment,!!next?.ticket);
      } catch {
        chain?.state(abort.signal.aborted ? 'stopped' : 'failed');
        panel.replaceChildren(header,status);
        status.textContent = abort.signal.aborted ? 'Stop requested. Provider usage may continue.' :
          'No confirmed ' + action + '. Check your local worktrees before retrying.';
      } finally {
        window.removeEventListener('pagehide',onHide);
        controls.end();
        controls.activity([]);
        controls.reveal(parent.lastElementChild || panel);
      }
    }
    return panel;
  }


  function bind(plan, controls) {
    const rows = [...plan.querySelectorAll('.assignment')];
    const status = plan.querySelector('[data-plan-status]');
    const intro = plan.querySelector(':scope > p');
    const bar = create('div');
    bar.className = 'pair-bar';
    const jobs = rows.map(row => {
      const card = row.querySelector('[data-handoff]');
      const {provider, specialist, handoff} = card.dataset;
      delete card.dataset.handoff;
      return {row,card,provider,specialist,handoff,task:card.querySelector('blockquote').textContent};
    });
    intro.textContent = 'Check that the tasks are independent. Separate worktrees start at the same commit and share your account and Git repository.';
    const start = button('Run in parallel',run);
    start.className = 'pair-start';
    start.disabled = true;
    const separate = button('Run separately',() => {
      if (!controls.ready()) return;
      bar.remove();
      plan.removeAttribute('data-parallel');
      status.textContent = '2 awaiting a decision';
      intro.textContent = 'Choose one agent at a time. Each approval starts that agent immediately.';
      for (const job of jobs) {
        job.card.dataset.handoff = job.handoff;
        job.row.replaceChildren(job.card);
        controls.single(job.row);
      }
    });
    const cancel = button('Cancel pair',() => {
      if (running) return;
      plan.replaceChildren(create('p','Cancelled. Neither task was sent.'));
    });
    bar.append(start,separate,cancel);
    plan.append(bar);
    let running = false;
    for (const job of jobs) {
      const heading = create('strong',job.provider + ' · ' + job.card.querySelector('strong').textContent);
      controls.face(heading,job.specialist);
      const brief = job.card.querySelector('blockquote').cloneNode(true);
      const scope = create('small',job.card.querySelector('code').parentElement.textContent);
      const options = create('div');
      options.className = 'pair-options';
      const review = button('Review only',() => choose('review'));
      const edit = button('Allow edits',() => choose('edit'));
      function choose(mode) {
        if (running || !controls.ready()) return;
        job.mode = mode;
        review.setAttribute('aria-pressed',mode === 'review');
        edit.setAttribute('aria-pressed',mode === 'edit');
        const ready = jobs.filter(item => item.mode).length;
        status.textContent = ready === 2 ? 'Ready for your confirmation' : 'Choose permissions for the other agent';
        start.disabled = ready !== 2;
      }
      for (const option of [review,edit]) {
        option.setAttribute('aria-pressed','false');
        option.setAttribute('aria-label',job.provider + ' · ' + option.textContent);
      }
      options.append(review,edit);
      job.row.dataset.private = '';
      job.row.replaceChildren(heading,brief,scope,options);
    }
    const notice = create('p','Only delegate trusted projects. Each CLI may send its task and committed code to its provider and run tools. Both providers may charge for usage. Sir won’t merge edits.');
    notice.className = 'note';
    bar.prepend(notice);
    const checkpoint = window.sirAssignments?.settings(bar,true);

    function update() {
      const live = jobs.filter(job => !job.done);
      controls.activity(live.map(job => job.specialist));
      status.textContent = live.length ? live.map(job => job.provider).join(' + ') + ' running' :
        jobs.every(job => job.reported) ? 'Both agents reported back' : 'Review the individual results';
    }
    // The pair shares a response stream. Queue the intent locally and only pause the
    // returned version of each selected branch. A late transcript stays bound to this pair.
    let finished=false;
    function pauseJob(job) {
      if (job.pausing) return;
      if (finished && !job.pause) {
        job.pauseButton=create('small');
        job.pauseButton.setAttribute('role','status');
        job.row.append(job.pauseButton);
        controls.reveal(job.row);
      }
      job.pause=true;
      job.pauseButton.disabled=true;
      job.pauseButton.textContent='Pausing after this step…';
      if (!job.done) {
        if (finished) job.pauseButton.textContent='Outcome uncertain · Check the inbox';
        return;
      }
      job.pausing=true;
      if (job.checkpoint?.state!=='waiting') {
        job.pauseButton.textContent='No pending step';
        return;
      }
      job.review=null;
      window.sirAssignments.request('pause',job.checkpoint).then(({assignment})=>{
        job.pauseButton.textContent='Paused · Resume in inbox';
        if(job.panel) job.panel.replaceChildren(create('small','Paused · Resume in inbox'));
        window.sirAssignments.notify(assignment);
      }).catch(()=>{job.pauseButton.textContent='Check current status in the inbox';});
    }
    function pairCommand(text) {
      const match=/^(?:sir[, ]+)?(?:please )?pause(?: @?([\w-]+))? after this step[.!?]*$/i.exec(text.trim());
      if (!match) return false;
      const name=match[1]?.toLowerCase();
      const selected=jobs.filter(job=>job.specialist===name);
      if (name==='both') jobs.forEach(pauseJob);
      else if (selected.length===1) pauseJob(selected[0]);
      else {
        intro.textContent=finished ? 'Which branch? Choose Pause assignment on a pending review or open the inbox.' :
          'Which branch? Choose a Pause button or say “Pause both after this step”.';
        controls.reveal(plan);
        return intro.textContent;
      }
      return true;
    }

    async function run() {
      if (running || !jobs.every(job => job.mode) || !controls.begin()) return;
      running = true;
      const abort = new AbortController();
      const stop = button('Stop both agents',() => {
        stop.disabled = true;
        abort.abort();
      });
      let close;
      const body = new URLSearchParams({_csrf:controls.csrf});
      const onHide = () => abort.abort();
      window.addEventListener('pagehide',onHide);
      try {
        intro.textContent = 'Each agent receives only its own task. Stopping requests cancellation of all unfinished work.';
        checkpoint?.(body);
        bar.replaceChildren(stop);
        intro.after(bar);
        for (const job of jobs) {
          body.append('tickets[]',job.handoff);
          body.append('modes[]',job.mode);
          job.row.dataset.state = 'running';
          job.progress = create('p','Preparing workspace…');
          job.progress.setAttribute('role','status');
          job.row.replaceChildren(job.row.firstChild,create('blockquote',job.task),
            create('small',job.mode === 'edit' ? 'Edits allowed' : 'Review only'),job.progress);
          if (job.mode === 'edit') job.chain = window.sirTimeline?.(job.row,job.specialist,job.task);
        }
        if (body.has('checkpoint[calls]')) {
          for (const job of jobs) {
            job.pauseButton=button('Pause @'+job.specialist+' after this step',()=>pauseJob(job));
            job.row.append(job.pauseButton);
          }
          close=await controls.openHandoff({progress:intro},pairCommand);
        }
        update();
        controls.reveal(plan);
        const response = await fetch('delegate-pair',{method:'POST',body,signal:abort.signal,redirect:'error'});
        if (!response.ok || !response.headers.get('Content-Type')?.startsWith('application/x-ndjson')) throw Error();
        await consume(response.body,({slot,result,stage,elapsed}) => {
          const job = jobs[slot];
          if (!result) {
            job.progress.textContent = stage + ' · ' + elapsed + 's';
            return;
          }
          job.review = result.review;
          job.checkpoint = result.assignment;
          window.sirAssignments?.notify(result.assignment);
          job.done = true;
          job.reported = !!result.text;
          job.chain?.state(job.reported ? 'done' : 'failed',job.progress);
          job.row.dataset.state = result.text ? 'reported' : 'failed';
          job.progress.textContent = result.text ? 'Reported back' : 'No report. Check CLI login and permissions before retrying.';
          if (result.text) job.row.append(create('pre',result.text));
          job.row.append(create('small',result.worktree ? 'Inspect edits in ' + result.worktree : 'No worktree changes retained.'));
          const follow = button('Ask a follow-up',() => controls.follow(job));
          follow.disabled = true;
          job.follow = follow;
          job.row.append(follow);
          stop.textContent = 'Stop remaining agent';
          update();
        });
      } catch {
        const stopped = abort.signal.aborted;
        abort.abort();
        for (const job of jobs) {
          if (job.done) continue;
          job.row.dataset.state = stopped ? 'stopped' : 'failed';
          job.progress.textContent = stopped ? 'Stop requested. Provider usage may continue.' :
            'No confirmed result. Check the provider and worktree before retrying.';
        }
        status.textContent = stopped ? 'Stop requested' : 'Pair incomplete';
      } finally {
        window.removeEventListener('pagehide',onHide);
        finished=true;
        close?.();
        controls.end();
        controls.activity([]);
        bar.remove();
        intro.textContent = 'Inspect retained changes in ~/.sir/agent-runs before starting fresh work. Nothing was merged by Sir.';
        for (const job of jobs) {
          if (job.follow) job.follow.disabled = false;
          if (job.pause) pauseJob(job);
          else job.pauseButton?.remove();
          if (!job.done) job.chain?.state(job.row.dataset.state === 'stopped' ? 'stopped' : 'failed',job.progress);
          job.chain?.move(job.row);
          job.panel=offer(job.row,job.review,controls,false,job.chain,job.checkpoint);
        }
      }
    }
  }
  window.sirParallel = {bind,consume,offer,paused};
})();
