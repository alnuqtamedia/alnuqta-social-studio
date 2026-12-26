import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {makeHandler,FOuAD_VOICE} from '../api/fouad-tts.mjs';
const ctx={};vm.runInNewContext(fs.readFileSync(new URL('../public/speech-quality.js',import.meta.url),'utf8'),ctx);
const prepare=ctx.StudioSpeech.prepare;
assert.equal(prepare('**الخطابي** قال.','الخطابي = الخَطّابي'),'الخَطّابي قال.');
assert.equal(prepare('الخطابي والخطابيون','الخطابي = اسم آخر'),'الخطابي والخطابيون');
assert.equal(prepare('قال الخطابي، ثم الخطابي.','الخطابي = الخَطّابي'),'قال الخَطّابي، ثم الخَطّابي.');
function res(){return {headers:{},setHeader(k,v){this.headers[k]=v;},status(s){this.code=s;return this;},json(d){this.body=d;return this;},send(d){this.body=d;return this;}};}
const origin='https://alnuqta-social-studio.vercel.app';
let calls=[];const handler=makeHandler({env:{},fetcher:async(url,options)=>{calls.push({url:String(url),options});return calls.length===1?{ok:true,json:async()=>({data:{audio_url:'https://resource2.heygen.ai/test.mp3'}})}:{ok:true,headers:new Headers({'content-type':'audio/mpeg'}),arrayBuffer:async()=>new Uint8Array([73,68,51,1]).buffer};}});
let r=res();await handler({method:'GET',headers:{}},r);assert.equal(r.body.ready,false);assert.equal(r.body.sessionKeySupported,true);
r=res();await handler({method:'POST',headers:{origin},body:{text:'نص'}},r);assert.equal(r.code,503);assert.equal(calls.length,0);
r=res();await handler({method:'POST',headers:{origin:'https://evil.example','x-heygen-key':'private-key'},body:{text:'نص'}},r);assert.equal(r.code,403);assert.equal(calls.length,0);
r=res();await handler({method:'POST',headers:{origin,'x-heygen-key':'private-key'},body:{text:'نص عربي كامل'}},r);
assert.equal(r.code,200);assert.equal(r.headers['Content-Type'],'audio/mpeg');assert.equal(calls[0].options.headers['x-api-key'],'private-key');assert(!JSON.stringify(r).includes('private-key'));
const sent=JSON.parse(calls[0].options.body);assert.equal(sent.voice_id,FOuAD_VOICE);assert.equal(sent.language,'ar');assert.equal(sent.model,'heygen-voice-1-turbo-free');assert.equal(sent.text,'نص عربي كامل');
for(const code of [401,402,429]){let count=0;r=res();await makeHandler({env:{},fetcher:async()=>{count++;return {ok:false,status:code};}})({method:'POST',headers:{origin,'x-heygen-key':'private-key'},body:{text:'نص'}},r);assert.equal(r.code,code);assert.equal(count,1);}
let fetched=false;r=res();await makeHandler({env:{HEYGEN_API_KEY:'server-key',STUDIO_PRESENTER_ACCESS_TOKEN:'owner'},fetcher:()=>{fetched=true;}})({method:'POST',headers:{origin},body:{text:'نص'}},r);assert.equal(r.code,401);assert.equal(fetched,false);
console.log('Speech quality: diacritics-only overrides, exact Fouad voice, same-origin/session authorization, MIME preservation, no paid fallback/retries, no key echo.');
