// A checkpoint is a local record. Opening one only requests a fresh preview.
(() => {
  const node = (tag,text) => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    return el;
  };
  const button = (text,onclick) => {
    const el = node('button',text);
    el.type = 'button';
    el.onclick = onclick;
    return el;
  };
  const csrf = () => document.querySelector('#sir-message').form.elements._csrf.value;
  async function request(action,row,extra={}) {
    const body = new URLSearchParams({_csrf:csrf(),action,...extra});
    if (row) { body.set('id',row.id);body.set('version',row.version); }
    const response = await fetch('assignments',{method:'POST',body,redirect:'error'});
    const result = await response.json();
    if (!response.ok || result.error) throw Error(result.error || 'Cannot open assignment.');
    return result;
  }

  function settings(parent,paired=false) {
    const field = node('div');
    field.className = 'recovery-options';
    field.dataset.private = 'true';
    const title = node('label');
    const on = node('input');
    on.type = 'checkbox';
    title.append(on,node('span',paired ? 'Keep both assignments locally' : 'Enable restart recovery'));
    const inputs = node('div');
    inputs.hidden = true;
    const fields = {};
    for (const [key,label,values,initial] of [
      ['calls','Calls',[1,2,3,4,5,6,7,8,9,10,11,12],6],
      ['seconds','Seconds per call',[15,30,60,120],120],
      ['days','Keep for (days)',[1,7,30],7]
    ]) {
      const field = node('label',label);
      const select = node('select');
      for (const value of values) select.append(node('option',String(value)));
      select.value = String(initial);
      fields[key] = select;
      field.append(select);
      inputs.append(field);
    }
    inputs.append(node('small','Per assignment. Saves the brief, pending findings and worktree references on this Mac. Excludes approvals. Never include secrets. Automatic filtering cannot recognize every credential. Charges may be unknown.'));
    on.onchange = () => { inputs.hidden = !on.checked; };
    field.append(title,inputs);
    parent.append(field);
    return body => {
      if (on.checked) for (const [key,select] of Object.entries(fields)) body.set('checkpoint['+key+']', select.value);
    };
  }

  const groups = {waiting:'Needs approval',paused:'Paused',unknown:'Inspect locally',failed:'Failed',stopped:'Stopped',running:'Running',completed:'Completed'};
  // The original progress element may be gone or displaying a verdict by the time dictation arrives.
  function latePause(turn,thread) {
    if (turn.notice) return turn.notice.textContent;
    const notice=turn.notice=node('p');
    notice.dataset.private='true';
    notice.dataset.noHistory='true';
    notice.setAttribute('role','status');
    thread.append(notice);
    const row=turn.assignment;
    if (row?.state==='waiting') {
      notice.textContent='Checking the previous step…';
      request('pause',row).then(({assignment})=>{
        notice.textContent='Previous assignment paused. Resume it in the inbox.';
        window.sirParallel.paused(row,assignment);
        notify(assignment);
      }).catch(()=>{notice.textContent='Could not pause the previous assignment. Check the inbox.';});
    } else if (row?.state==='paused') {
      notice.textContent='Previous assignment already paused.';
    } else if (row?.state==='completed') {
      notice.textContent='Previous assignment completed. No pending step.';
    } else {
      notice.textContent='No confirmed next step to pause. Check the previous report and inbox.';
    }
    return notice.textContent;
  }

  function openInbox() {
    const input = document.querySelector('#sir-message');
    window.sirWorkspace?.conversation();
    if (input.value || window.sirAttachments?.count || input.form.querySelector('[type=submit]').disabled) return;
    input.value = 'Assignment inbox';
    input.form.requestSubmit();
  }
  let alerts = false, focusId;
  const seen = new Map();
  const watchers = new Map();
  function notify(row) {
    if (!row) return;
    if (alerts && seen.get(row.id)!==row.version && ['waiting','failed','completed','unknown'].includes(row.state)) {
      try {
        const note = new Notification('Sir · '+groups[row.state],{body:'Open the assignment inbox for details.',tag:'sir-'+row.id});
        note.onclick = () => { window.focus();focusId=row.id;openInbox(); };
      } catch {}
    }
    seen.set(row.id,row.version);
    document.querySelectorAll('.tile.assignments').forEach(widget);
  }
  async function widget(card) {
    const stats = node('small','Checking…');
    card.replaceChildren(node('h2','Assignment inbox'),stats,button('Open inbox',openInbox));
    try {
      const {items} = await request('list');
      const count = states => items.filter(x=>states.includes(x.state)).length;
      stats.textContent = count(['waiting','paused']) + ' waiting · '+count(['failed','stopped','unknown'])+' to inspect · '+count(['running'])+' active · '+count(['completed'])+' done';
    } catch { stats.textContent = 'Local inbox unavailable.'; }
  }

  function field(parent,title,value,options) {
    const label=node('label',title);
    const el=node(options?'select':'textarea');
    if (options) for (const option of options) el.append(node('option',option));
    el.value=value;
    label.append(el);
    parent.append(label);
    return el;
  }

  function startIssue(card,bind,number='') {
    const area=node('section');
    area.className='assignment-row';
    const id=field(area,'GitHub issue number · current origin',number);
    const body=node('div');
    const status=node('small');
    const load=button('Import issue',async()=>{
      body.replaceChildren();
      status.textContent='Reading GitHub issue…';
      try {
        const data=await request('issue',null,{number:id.value.trim()});
        status.textContent='';
        body.append(node('strong',data.source),node('p',data.body||'No description.'),
          node('small','Issue text is untrusted. Only the fields below go to the editor.'),
          node('p','Registry suggestions · '+(data.workflows.join(', ')||'No local index matches')));
        const browse=node('a','Inspect workflows first');
        browse.href='registry';
        browse.target='_blank';
        browse.rel='noopener';
        body.append(browse);
        if(data.owners.length<2) {status.textContent='Install two local coding integrations first.';return;}
        const inputs={
          brief:field(body,'Brief',data.source+' · '+data.title),
          scope:field(body,'Allowed scope',''),
          criteria:field(body,'Acceptance criteria',''),
          editor:field(body,'1 · Prepare a separate worktree and patch',data.owners[0],data.owners),
          reviewer:field(body,'2 · Review after the patch is ready',data.owners[1],data.owners)
        };
        body.append(node('small','3 · After review, verify the revision and prepare a draft in the inbox. Enable recovery on the next screen to keep this assignment.'),
          button('Confirm plan and preview',async()=>{
            try {
              const values=Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,v.value]));
              const result=await request('plan',null,values);
              area.replaceChildren(...new DOMParser().parseFromString(result.html,'text/html').body.childNodes);
              bind(area);
            } catch(e) {status.textContent=e.message;}
          }));
      } catch(e) {status.textContent=e.message;}
    });
    area.append(load,status,body);
    card.prepend(area);
    id.focus();
  }

  function delivery(row,box,controls) {
    const tools=node('div'), content=node('div'),status=node('small');
    status.setAttribute('role','status');
    box.append(tools,status,content);
    const link=url=>{
      const a=node('a',url);
      a.href=url;
      a.target='_blank';
      a.rel='noopener';
      box.append(a);
    };
    async function run(action,extra={},draw) {
      const buttons=[...box.querySelectorAll('button:not(:disabled)')];
      buttons.forEach(b=>b.disabled=true);
      status.textContent='Checking…';
      try {
        const data=await request(action,row,extra);
        status.textContent='';
        if (data.assignment) {
          box.replaceWith(entry(data.assignment,controls,false,false,action==='phone-offer'));
          notify(data.assignment);
        } else {
          content.replaceChildren();
          draw(data);
          controls.reveal(content);
        }
      } catch(e) {status.textContent=e.message;}
      finally {buttons.forEach(b=>b.disabled=false);}
    }
    const checks=row.check;
    if(checks) tools.append(node('small',(checks.failed.length?'Failed · '+checks.failed.join(', '):checks.count+' checks passed')+
      ' · '+checks.digest.slice(0,12)+' · 0 model calls · Revalidated before publishing'));
    if(row.submission) box.append(node('p',row.submission));
    else if(row.passes>=2) {
      tools.append(node('p','Reuse these checks with a base commit input.'),
        button('View local workflow',()=>run('routine',{},data=>{
          const vault=node('input');
          vault.type='checkbox';
          const option=node('label','Include a local Vault reference for GitHub quota (optional, interactive macOS only) ');
          option.append(vault);
          const code=node('pre',data.content);
          vault.onchange=async()=>{
            try { code.textContent=(await request('routine',row,{quota:vault.checked?'yes':'no'})).content; }
            catch(e){status.textContent=e.message;}
          };
          content.append(node('small','Save as .sir/workflows/verify-staged-revision.yml. Pass the base revision with --input=base=HEAD. No model calls.'),option,code,
            button('Compare with live registry',()=>{
              const quota=vault.checked?'yes':'no';
              void run('export',{quota},({approval,content:yaml,...meta})=>{
                content.append(node('small','Public contribution · compare git-check-whitespace and syntax workflows first. Only the displayed template is submitted.'),
                  node('pre',JSON.stringify(meta,null,2)),node('pre',yaml),
                  button('Publish workflow draft to sir-sh/workflows',()=>run('submit',{approval,quota})));
              });
            }));
        })));
    }
    if(row.delivery) {
      if(row.delivery.url) link(row.delivery.url);
      else box.append(node('p','Publication uncertain · Check '+row.delivery.repo+' branch '+row.delivery.branch+'. No automatic retry.'));
      return;
    }
    for (const [finding,f] of Object.entries(row.findings||{})) {
      tools.append(node('small',f.status+' · '+f.revision.slice(0,10)+' · '+f.text),
        button(f.status==='open'?'Mark resolved':'Reopen',()=>run('resolve',{finding})));
    }
    tools.append(button('Inspect revision',()=>run('inspect',{},data=>{
      content.append(node('small',data.commands+' · isolated checkout'),node('pre',data.patch),
        button('Run checks',()=>run('check',{approval:data.approval})));
      if (['waiting','paused'].includes(row.state) && ['review','fix'].includes(row.next)) {
        if(data.correction) {
          content.append(node('strong','Original brief for the editor'),node('pre',data.correction.brief),
            node('strong','Complete reviewer feedback for the editor'),node('pre',data.correction.feedback));
        }
        content.append(node('small','Paid gateway · Offer one '+row.next+' by @'+row.nextOwner+' to phones with coding approval access for up to five minutes. Share the revision fingerprint, change counts, provider and budget only. Approval starts one paid CLI call and may send code to its provider. Correction limit '+(row.limit??2)+'.'),
          button('Request phone approval',()=>run('phone-offer',{approval:data.approval})));
      }
    })));
    if (row.state==='completed' && row.steps.at(-1)?.verdict==='approved' && checks && !checks.failed.length) {
      tools.append(button('Prepare draft PR',()=>{
        content.replaceChildren();
        const base=field(content,'Target branch','main');
        const title=field(content,'Title','Review proposed changes');
        const body=field(content,'Description','Please review the proposed changes.');
        content.append(button('Preview draft',()=>{
          const values={base:base.value,title:title.value,body:body.value};
          void run('draft',values,data=>{
            content.append(node('strong',data.draft.repo?'Push a new branch and open a draft?':'Local draft preview'),
              node('p',data.draft.title),node('p',data.draft.body),
              node('small',(data.draft.repo || 'This checkout')+' · '+data.draft.head+' → '+data.draft.base),
              node('small','Base commit · '+data.baseCommit),
              node('small',data.commands+' · '+data.check.count+' passed'),
              node('p','Open findings · '+(Object.values(data.findings).filter(f=>f.status==='open').map(f=>f.text).join('\n')||'None')),
              node('pre',data.patch),data.draft.repo?button('Push branch and publish draft PR',()=>run('publish',{...values,approval:data.approval})):node('small','Local only · No GitHub origin connected.'));
          });
        }));
      }));
    }
  }


  function entry(row,controls,auto=false,pause=false,watch=false,offered=false) {
    const previous=watchers.get(row.id);
    if(previous && previous.version===row.version && previous.id===row.phone?.id) {
      if(auto && pause) previous.cancel();
      return previous.box;
    }
    previous?.retire();
    const box = node('section');
    box.className = 'assignment-row';
    box.dataset.state = row.state;
    const title = node('strong',row.name + ' · ' + groups[row.state]);
    const note = node('small');
    note.setAttribute('role','status');
    box.append(title,note);
    if (!row.local) {
      note.textContent = 'Open Sir in that project to inspect or continue.';
      return box;
    }
    const known=row.steps.filter(step=>typeof step.usage?.usd==='number');
    const cost=known.length?'$'+known.reduce((sum,s)=>sum+s.usage.usd,0).toFixed(4)+' reported'+(known.length<row.steps.length?' + unknown':''):'Cost unknown';
    const meta = node('small',row.steps.length+' / '+row.calls+' calls · '+row.seconds+'s each · '+cost+' · Expires '+new Date(row.expires*1000).toLocaleDateString());
    const steps = node('details');
    steps.append(node('summary','Activity · '+row.head.slice(0,10)));
    for (const step of row.steps) {
      const usage=step.usage;
      if(usage) steps.append(node('small',(usage.input_tokens??'?')+' in / '+(usage.output_tokens??'?')+' out · '+(usage.usd!=null?'$'+usage.usd:'Cost unknown')));
      steps.append(node('p','@'+step.id+' · '+step.kind+' · '+(step.verdict || step.state)+' · '+new Date(step.started*1000).toLocaleString()),
        node('small','~/.sir/agent-runs/'+step.step+'/project (if retained)'));
    }
    if (row.delivery || !row.digest) {
      for (const f of Object.values(row.findings||{})) {
        steps.append(node('small',f.status+' · '+f.revision.slice(0,10)+' · '+f.text));
      }
    }
    box.append(node('p',row.brief),meta,steps);
    if (row.reason) box.append(node('small',row.reason));
    if (row.state === 'unknown') note.textContent = 'The prior worker disconnected. Check provider activity and the worktree. No automatic retry.';
    const actions = node('div');
    const preview = node('div');
    box.append(actions,preview);
    // Keep the report and any next preview, but rebuild every action with the returned version.
    let current=box;
    const resumed={...controls,refreshAssignment(assignment,offered=false) {
      if (!assignment || assignment.id!==row.id || !current.isConnected) return;
      const updated=entry(assignment,controls,false,false,false,offered);
      updated.append(preview);
      current.replaceWith(updated);
      current=updated;
    }};
    async function act(action) {
      if (action==='forget' && !confirm('Delete this checkpoint and invalidate outstanding approvals? Worktrees remain on disk.')) return;
      actions.querySelectorAll('button').forEach(b=>b.disabled=true);
      note.textContent = 'Checking local state…';
      try {
        const result = await request(action,row);
        note.textContent = '';
        if (result.forgotten) { box.replaceChildren(node('small','Checkpoint deleted.'));return; }
        if (action==='pause') { box.replaceWith(entry(result.assignment,controls));return; }
        preview.replaceChildren();
        const kind = row.next;
        if (kind==='review' || kind==='fix') {
          window.sirParallel.offer(preview,result.offer,resumed,kind==='fix',null,row);
        } else {
          const offer = result.offer;
          const retry = button('Retry '+kind+' with '+offer.label,async()=>{
            if (!controls.begin()) return;
            retry.disabled = true;
            const abort = new AbortController();
            const stop = button('Stop',()=>abort.abort());
            preview.append(stop);
            try {
              controls.activity([offer.id]);
              const body = new URLSearchParams({_csrf:csrf(),mode:kind==='edit'?'edit':'review',ticket:offer.ticket});
              const answer = await controls.delegate(body,note,abort.signal);
              preview.replaceChildren(node('pre',answer.text || answer.error || 'No report. Inspect the worktree.'));
              if (answer.worktree) preview.append(node('small',answer.worktree));
              window.sirParallel.offer(preview,answer.review,resumed,false,null,answer.assignment);
              resumed.refreshAssignment(answer.assignment,!!answer.review?.ticket);
              notify(answer.assignment);
            } catch { note.textContent='Outcome uncertain. Check the inbox.'; }
            finally { stop.remove();controls.activity([]);controls.end(); }
          });
          preview.append(node('small','Starts a new paid CLI call on the original commit. Inspect prior worktrees first.'),retry);
        }
        actions.replaceChildren();
        controls.reveal(preview);
      } catch (e) {
        note.textContent = e.message;
        actions.querySelectorAll('button').forEach(b=>b.disabled=false);
      }
    }
    if (row.phone) {
      const offer=row.phone;
      const title='Waiting for phone · '+offer.summary.kind+' by '+offer.summary.provider+' · '+offer.id.slice(0,8);
      note.textContent=title;
      let polling=false, cancelling=false, done=false, timer;
      const retire=()=>{
        done=true;
        clearTimeout(timer);
        if(watchers.get(row.id)?.box===box) watchers.delete(row.id);
      };
      const poll=async()=>{
        if(done || polling) return;
        if(!cancelling && !box.isConnected) return retire();
        polling=true;
        const cancel=cancelling;
        try {
          const answer=await request(cancel?'phone-cancel':'phone-poll',row);
          if(done) return;
          if(answer.pending) {
            if(!cancelling) timer=setTimeout(poll,4000);
            return;
          }
          retire();
          const updated=entry(answer.assignment,controls);
          if(cancelling && !cancel) updated.append(node('small','Decision already collected. Check activity for any call started.'));
          if(answer.text) updated.append(node('pre',answer.text));
          box.replaceWith(updated);
          notify(answer.assignment);
          controls.reveal(updated);
        } catch(e) {
          if(done) return;
          resume.disabled=false;
          note.textContent='Cannot confirm the decision. Refresh or cancel locally. '+e.message;
          if(cancel) {cancelling=false;stop.disabled=false;}
        } finally {
          polling=false;
          if(cancelling && !cancel && !done) void poll();
        }
      };
      const cancel=()=>{
        if(done || cancelling) return;
        cancelling=true;
        resume.disabled=true;
        stop.disabled=true;
        clearTimeout(timer);
        note.textContent='Cancelling unless the decision has already been collected…';
        void poll();
      };
      const stop=button('Cancel phone decision',cancel);
      const start=()=>{
        if(done || cancelling || polling || resume.disabled) return;
        resume.disabled=true;
        note.textContent=title+' · Keep this inbox open';
        timer=setTimeout(poll,700);
      };
      const resume=button('Watch for phone decision',start);
      actions.append(stop,resume,button('Refresh',openInbox));
      watchers.set(row.id,{id:offer.id,version:row.version,box,cancel,retire});
      if(auto && pause) cancel();
      else if(watch) start();
      return box;
    }
    if (!offered && row.next && ['waiting','failed','stopped','paused'].includes(row.state)) {
      actions.append(button('Resume · '+row.next,()=>act('preview')));
      if (row.state==='waiting') actions.append(button('Pause',()=>act('pause')));
      if (auto) void act(pause?'pause':'preview');
    }
    if (row.state!=='running') actions.append(button('Forget',()=>act('forget')));
    if (row.digest && !['running','unknown'].includes(row.state)) delivery(row,box,controls);
    return box;
  }

  async function handle(text,reply,controls,bind) {
    const input = text.trim().replace(/^(?:sir[, ]+)?(?:please )?/i,'').replace(/[.!?]+$/,'');
    const resume = /^(?:resume|continue) (assignment )?(.+)$/i.exec(input);
    const issue = /^(?:start from|import) (?:github )?issue(?: (?:number )?#?(\d+))?$/i.exec(input);
    const pause = /^pause after this step$/i.test(input);
    if (!issue && !pause && !resume && !/^(?:what needs me|(?:show |open )?(?:my )?(?:assignment inbox|assignments))$/i.test(input)) return false;
    if (resume && !resume[1] && /^(?:checks?|routine|workflow|checklist)\b/i.test(resume[2])) return false;
    let items=[];
    let unavailable;
    if (!issue) {
      try { items=(await request('list')).items; }
      catch (error) {
        if (resume && !resume[1]) return false;
        unavailable=error.message || 'Check local assignment storage.';
      }
    }
    const matches = resume || pause ? items.filter(row=>row.local && row.next &&
      (pause ? row.state==='waiting'||row.phone : row.brief.toLowerCase().includes(resume[2].toLowerCase()))) : items;
    // Leave unrelated conversational follow-ups for the existing assistant.
    if (resume && !resume[1] && !matches.length) return false;
    window.sirWorkspace?.conversation();
    const card = node('section');
    card.dataset.noHistory = 'true';
    card.dataset.private = 'true';
    card.className = 'assignment-inbox';
    reply.replaceChildren(card);
    if(unavailable) {
      card.append(node('p',unavailable),button('Refresh',openInbox));
      return true;
    }
    if(issue) {startIssue(card,bind,issue[1]);return true;}
    for(const [id,watcher] of watchers) {
      if(!items.some(row=>row.id===id && row.phone?.id===watcher.id && row.version===watcher.version)) watcher.retire();
    }
    const selected=focusId;
    focusId=null;
    const auto = (pause || resume) && matches.length===1;
    const head = node('div');
    head.append(node('strong',matches.length>1 && (resume||pause) ? 'Choose an assignment' : 'Assignment inbox'),
      button('Refresh',openInbox),button('Start from issue',()=>startIssue(card,bind)));
    if ('Notification' in window) {
      const toggle = button(alerts?'Disable alerts':'Notify this tab',async()=>{
        alerts = !alerts && await Notification.requestPermission()==='granted';
        toggle.textContent = alerts?'Disable alerts':'Notify this tab';
      });
      head.append(toggle);
    }
    card.append(head);
    if (!matches.length) card.append(node('p','No matching checkpoints. Enable restart recovery before the first run.'));
    for (const row of matches) {
      const item=entry(row,controls,auto,pause);
      card.append(item);
      if (row.id===selected) {
        item.tabIndex=-1;
        item.focus();
        controls.reveal(item);
      }
    }
    return true;
  }
  // Dictation is editable. Only the exact transcript may still address the handoff that heard it.
  const transcripts=new WeakMap();
  const tracked=new WeakSet();
  function bindTranscript(input,command) {
    transcripts.delete(input);
    if (!command) return;
    transcripts.set(input,{text:input.value,command});
    if (tracked.has(input)) return;
    tracked.add(input);
    input.addEventListener('input',()=>transcripts.delete(input));
  }
  function consumeCommand(input,current) {
    const heard=transcripts.get(input);
    transcripts.delete(input);
    const command=heard?.text===input.value ? heard.command : current;
    return !!command?.(input.value);
  }
  window.sirAssignments = {latePause,bindTranscript,consumeCommand,settings,handle,widget,request,notify,openInbox};
})();
