import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {chromium} from 'playwright';

const server=http.createServer(async(req,res)=>{
 try{const file=path.join(process.cwd(),'dist',req.url==='/'?'index.html':req.url.split('?')[0]);
 const content=await fs.readFile(file);res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.html')?'text/html':'application/octet-stream');res.end(content);
 }catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
try{
 const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>window.tailwind={config:{}});
 await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 await page.goto(origin);await page.waitForFunction(()=>window.StudioProduction&&window.StudioEditorMedia);
 const result=await page.evaluate(()=>{
  topics.timingQA={slides:Array.from({length:8},(_,i)=>({title:'مشهد '+(i+1),voiceover:'نص التعليق',duration:4,mediaItems:[]}))};activeTikTokTopic='timingQA';activeTikTokSlide=7;
  window.aiVoiceoverBlob=new Blob(['test']);window.aiVoiceoverUrl='blob:test';window.aiVoiceoverDuration=95.97;window.aiSceneDurations=[8.8,13,10,15,12,9,14,14.17];window.aiAlignmentMethod='gemini-audio';window.aiTimelineApproximate=true;window.activeVoiceSource='gemini';
  updateTikTokInputs();const rows=[...document.querySelectorAll('.scene-audio-range')].map(e=>({start:+e.dataset.start,end:+e.dataset.end}));const selected=document.getElementById('active-scene-audio-range').textContent;
  window.aiSceneDurations=[10,10,10,10,10,10,10,25.97];window.aiAlignmentMethod='manual';window.aiTimelineApproximate=false;updateTikTokInputs();const manual=document.getElementById('active-scene-audio-range').textContent;
  window.humanVoiceoverBlob=new Blob(['human']);window.humanVoiceoverUrl='blob:human';window.humanVoiceoverDuration=60;setActiveVoiceSource('human');const human=[...document.querySelectorAll('.scene-audio-range')].map(e=>({start:+e.dataset.start,end:+e.dataset.end}));
  window.aiVoiceoverBlob=null;window.humanVoiceoverBlob=null;updateTikTokInputs();return {rows,selected,manual,human,empty:document.querySelector('.scene-audio-range').textContent};
 });
 assert.equal(result.rows.length,8);assert.equal(result.rows[0].start,0);assert(Math.abs(result.rows.at(-1).end-95.97)<1e-8);
 for(let i=1;i<8;i++)assert.equal(result.rows[i].start,result.rows[i-1].end);
 assert(result.selected.includes('01:21.80')&&result.selected.includes('01:35.97'),result.selected);
 assert(result.manual.includes('01:10.00')&&result.manual.includes('حدود حددها المحرر'),result.manual);
 assert.equal(result.human.at(-1).end,60);assert.equal(result.human[1].start,7.5);
 assert(result.empty.includes('غير متاح'));assert.equal(errors.length,0,errors.join('\n'));
 console.log('PASS scene audio ranges: 8 unequal scenes, continuous 95.97s, selection, manual updates, human-source switch and no-audio state.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
