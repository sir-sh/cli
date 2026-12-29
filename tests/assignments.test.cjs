const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(__dirname+'/../dashboard/assignments.js','utf8');

class Element {
  dataset = {};
  children = [];
  textContent = '';
  append(...items) {this.children.push(...items);}
  replaceChildren(...items) {this.children=items;}
  setAttribute() {}
  querySelectorAll(){return [];}
  all(){return [this,...this.children.flatMap(n=>n.all())];}
}
function fixture(items) {
  const calls=[];
  const window={sirParallel:{offer(){}}};
  const document={createElement:()=>new Element(),querySelector:()=>({form:{elements:{_csrf:{value:'local'}}}})};
  const fetch=async(path,{body})=>{
    calls.push(Object.fromEntries(body));
    return {ok:true,json:async()=>({items,offer:{}})};
  };
  vm.runInNewContext(source,{window,document,URLSearchParams,fetch});
  return {api:window.sirAssignments,calls,reply:new Element()};
}
const local={id:'a',version:4,name:'shop',state:'waiting',brief:'Fix checkout',local:true,steps:[],head:'base',next:'review'};

test('speech punctuation and text open the same fresh preview without dispatch',async()=>{
  for(const prompt of ['Sir, resume checkout.','Resume checkout']){
    const {api,calls,reply}=fixture([local,{name:'Other project',local:false}]);
    assert.ok(await api.handle(prompt,reply,{reveal(){}}));
    assert.deepEqual(calls.map(x=>x.action),['list','preview']);
    assert.equal(calls[1].version,'4');
    assert.equal(calls[1].id,'a');
    assert.equal(reply.children[0].dataset.noHistory,'true');
  }
});
test('ambiguous pause and resume never select an assignment on their own',async()=>{
  for(const prompt of ['Pause after this step!','Resume checkout']){
    const {api,calls,reply}=fixture([local,{...local,id:'b'}]);
    assert.ok(await api.handle(prompt,reply,{}));
    assert.deepEqual(calls.map(x=>x.action),['list']);
    assert.ok(reply.all().some(n=>n.textContent==='Choose an assignment'));
  }
});
test('inbox does not intercept unrelated work or reveal another project brief',async()=>{
  const {api,calls,reply}=fixture([{...local,local:false,brief:'private'}]);
  assert.equal(await api.handle('resume workflow',reply,{}),false);
  assert.equal(calls.length,0);
  assert.ok(await api.handle('What needs me?',reply,{}));
  assert.equal(reply.all().some(n=>n.textContent.includes('private')),false);
});
