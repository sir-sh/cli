const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(__dirname + '/../dashboard/ask-voice.js','utf8');

test('clear cancels the optional remote driver without finishing or accepting late transcripts', async()=>{
  const window = new EventTarget();
  const button = Object.assign(new EventTarget(),{dataset:{}});
  const input = {form:{elements:{namedItem:()=>({value:'guard'})}},value:'',maxLength:1000,focus(){}};
  const document = {getElementById:id=>({'sir-voice':button,'sir-message':input,'sir-voice-status':{}}[id])};
  let channel, sent=0, stopped=0;
  class Peer extends EventTarget {
    createDataChannel(){
      return channel = Object.assign(new EventTarget(),{readyState:'open',send(){sent++}});
    }
    addTrack(){}
    createOffer(){return {sdp:'test'};}
    setLocalDescription(){}
    setRemoteDescription(){}
    close(){}
  }
  const track = {stop(){stopped++}};
  const navigator = {mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]})}};
  const fetch = async()=>({ok:true,text:async()=>''});
  vm.runInNewContext(source,{window,buttonElement:button,document,navigator,RTCPeerConnection:Peer,
    fetch,Event,AbortController,URLSearchParams,setTimeout,clearTimeout});
  for (const phase of ['connecting','listening','transcribing']) {
    button.dispatchEvent(new Event('click'));
    if (phase !== 'connecting') {
      await new Promise(resolve=>setImmediate(resolve));
      channel.dispatchEvent(new Event('open'));
    }
    if (phase === 'transcribing') button.dispatchEvent(new Event('click'));
    window.dispatchEvent(new Event('sir-clear-chat'));
    channel.dispatchEvent(Object.assign(new Event('message'),{data:JSON.stringify({
      type:'conversation.item.input_audio_transcription.completed', transcript:'Late text',
    })}));
    assert.equal(button.dataset.capturing,undefined);
    assert.equal(input.value,'');
  }
  await new Promise(resolve=>setTimeout(resolve,300));
  assert.equal(sent,0);
  assert.equal(stopped,3);
});
