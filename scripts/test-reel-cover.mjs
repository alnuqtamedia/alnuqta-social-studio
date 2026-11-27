import fs from 'node:fs';import vm from 'node:vm';import assert from 'node:assert/strict';
const elements=new Map(),painted=[],revoked=[];let downloaded=0,frames=0,requests=0;
const el=id=>{if(!elements.has(id))elements.set(id,{value:'',disabled:false,hidden:false,textContent:'',addEventListener(event,fn){this[event]=fn;},after(){},removeAttribute(k){delete this[k];},click(){downloaded++;}});return elements.get(id);};
function drawing(){return {fillRect(){},drawImage(){frames++;},createLinearGradient(){return {addColorStop(){}};},fillText(text){painted.push(text);},measureText(t){return {width:t.length*35};}};}
function video(){const events=new Map();return {duration:30,videoWidth:1920,videoHeight:1080,addEventListener(k,fn){events.set(k,fn);},removeEventListener(k){events.delete(k);},load(){if(this.src)queueMicrotask(()=>events.get('loadeddata')?.());},set currentTime(v){this.time=v;queueMicrotask(()=>events.get('seeked')?.());},pause(){},removeAttribute(k){delete this[k];}};}
class Image{naturalWidth=1080;naturalHeight=1920;set src(url){queueMicrotask(()=>this.onload?.());}}
const ctx=vm.createContext({console,setTimeout,clearTimeout,AbortController,Image,Blob,Uint8Array,atob,URL:class extends URL{static createObjectURL(){return 'blob:cover-'+Math.random();}static revokeObjectURL(u){revoked.push(u);}},document:{baseURI:'https://studio.example/',fonts:{ready:Promise.resolve()},getElementById:el,createElement(tag){if(tag==='video')return video();if(tag==='canvas')return {getContext:drawing,toBlob(cb){cb(new Blob(['cover'],{type:'image/jpeg'}));}};return {click(){downloaded++;}};}},fetch:async()=>{requests++;return {ok:false,json:async()=>({error:'quota exhausted'})};}});ctx.window=ctx;
vm.runInContext(fs.readFileSync('public/reel-cover.js','utf8'),ctx);
ctx.StudioReelCover.mount(el('anchor'),()=>({title:'بغداد وأربيل',handle:'@REAL_HANDLE',site:'alnuqta.example',logo:{width:100,height:100}}));
await el('reel-cover-refresh').onclick();assert.match(el('reel-cover-status').textContent,/أكمل الفيديو/);
await ctx.StudioReelCover.ready({url:'blob:finished-video',time:3,duration:30,title:'بغداد وأربيل',handle:'@REAL_HANDLE',logo:{width:100,height:100}});
assert.equal(el('reel-cover-download').disabled,false);assert(painted.includes('بغداد وأربيل'));assert(painted.includes('@REAL_HANDLE'));assert(frames>0);const original=el('reel-cover-preview').src;
await el('reel-cover-ai').onclick();assert.equal(requests,1);assert.equal(el('reel-cover-preview').src,original);assert.equal(el('reel-cover-download').disabled,false);assert.match(el('reel-cover-status').textContent,/حصة توليد الصور/);
painted.length=0;el('reel-cover-upload-mode').value='complete';await el('reel-cover-upload').onchange({target:{files:[new Blob(['png'],{type:'image/png'})],value:'file'}});assert.equal(el('reel-cover-download').disabled,false);assert.equal(painted.length,0,'finished uploaded design must not have branding drawn over it');
el('reel-cover-download').onclick();assert.equal(downloaded,1);
el('reel-cover-upload-mode').value='background';await el('reel-cover-refresh').onclick();assert(painted.includes('@REAL_HANDLE'));
el('reel-cover-title').value='عنوان معدل';el('reel-cover-title').input();assert.equal(el('reel-cover-download').disabled,true);assert.equal(el('reel-cover-preview').hidden,true);await el('reel-cover-refresh').onclick();assert(painted.includes('عنوان معدل'));
ctx.StudioReelCover.clear();assert.equal(el('reel-cover-preview').src,undefined);assert.equal(el('reel-cover-download').disabled,true);assert(revoked.length>=3);
console.log('Reel covers: video frame, real branding, complete upload preservation, background branding, edits, download, failed Gemini preservation and project cleanup passed.');
