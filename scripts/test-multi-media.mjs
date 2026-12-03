import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const ctx=vm.createContext({console,URL,Blob,setTimeout,clearTimeout});ctx.window=ctx;
vm.runInContext(fs.readFileSync('public/production-core.js','utf8'),ctx);
vm.runInContext(fs.readFileSync('public/editor-media.js','utf8'),ctx);
const {mediaCue}=ctx.StudioProductionCore;
const mixed=[{kind:'image'},{kind:'video',element:{duration:30},meta:{}},{kind:'image'}];
assert.equal(mediaCue(mixed,0,12).index,0);
assert.equal(mediaCue(mixed,4,12).index,1);
assert.equal(mediaCue(mixed,8,12).index,2,'third image cannot be hidden behind a longer video');
assert.equal(mediaCue(mixed,12,12).index,2,'end holds final asset rather than cycling');
const many=Array.from({length:8},()=>({kind:'image'}));
assert.deepEqual(Array.from({length:8},(_,i)=>mediaCue(many,i*2+.1,16).index),[0,1,2,3,4,5,6,7]);
assert.equal(mediaCue([],0,10),null);
assert.equal(mediaCue(many,-1,16).index,0);
assert.equal(mediaCue([{kind:'video'},{kind:'video'}],9,10).index,1);
// Five-minute landscape project: all 4 assets per scene receive time; total stays 300s.
let total=0;for(let i=0;i<20;i++){for(let k=0;k<4;k++){const cue=mediaCue(many.slice(0,4),k*3.75+.1,15);assert.equal(cue.index,k);total+=cue.duration;}}assert.equal(total,300);
const api=ctx.StudioEditorMedia,scene={voiceover:'same continuous narration',duration:15,explicitGraphics:true,mediaItems:[{kind:'image',url:'blob:first'}]},opts={replace:false,getMedia:s=>s.mediaItems,checkItem:async()=>{}};
await api.assign(scene,[{kind:'image',url:'blob:second'},{kind:'video',url:'blob:third'}],opts);
assert.equal(scene.mediaItems.length,3);assert.equal(scene.mediaItems[0].url,'blob:first');assert.equal(scene.explicitGraphics,false);assert.equal(scene.voiceover,'same continuous narration');assert.equal(scene.duration,15);
// Reload/checkpoint JSON preserves every asset and its order.
assert.deepEqual(JSON.parse(JSON.stringify(scene)).mediaItems.map(m=>m.url),['blob:first','blob:second','blob:third']);
const src=fs.readFileSync('public/studio-production.js','utf8');assert(!src.includes('getSceneMedia(s).slice(0,4)'));
console.log('PASS multi-media: mixed clips, 8 assets, append, graphics override, persistence, 300-second timeline.');
