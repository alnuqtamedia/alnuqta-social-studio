/* Production controller with bounded automatic media recovery. */
(function(){
'use strict';
const C=window.StudioProductionCore,$=id=>document.getElementById(id),API='https://zsqvmuqlmtnhndwuqlfy.supabase.co/functions/v1/';
const state={busy:false,abort:null,urls:new Set(),audioCache:new Map(),mediaCache:new Map(),reviewCache:new Map(),capture:null};
let studioSourceText='',studioSourceName='',mic=null,micStream=null,micChunks=[],micTimer=null;
const originalContent=getCurrentStudioContent,originalCommand=runGeminiStudioCommand,originalSave=saveStudioProject,originalRestore=restoreStudioProject;
function status(t,type='busy'){setAIStatus(t,type);if($('production-progress'))$('production-progress').textContent=t;}
function projectSignature(){return JSON.stringify({slides:topics[activeTikTokTopic]?.slides,voice:getActiveVoiceover()?.url,soundscape:window.StudioSoundscape?.normalize(topics[activeTikTokTopic]?.soundscape),orientation:$('production-orientation')?.value,quality:$('video-quality')?.value,logo:typeof newsLogoData==='string'?newsLogoData:'',timing:window.aiSceneDurations,motion:$('production-motion')?.checked!==false,brand:[$('news-handle')?.value,$('news-email')?.value,$('news-site')?.value]},(key,value)=>key==='loadStatus'||key==='loadError'?undefined:value);}
function invalidatePreview(){window.StudioReelCover?.clear();state.ffmpegInput=null;if($('production-ffmpeg'))$('production-ffmpeg').disabled=true;state.soundMixReport=null;state.previewSignature=null;state.previewPassed=false;state.lastReport={};state.renderedMedia=null;state.renderedItems=null;if($('production-report'))$('production-report').textContent='';if($('production-download'))$('production-download').disabled=true;const preview=$('production-video-preview');preview?.pause?.();preview?.removeAttribute('src');preview?.load?.();preview?.classList.add('hidden');}
function check(){if(state.abort?.signal.aborted)throw Error('أُلغي الإنتاج؛ النص والمواد المجهزة محفوظة.');}
async function jsonOnce(endpoint,body,timeoutMs=90000){check();const controller=new AbortController(),parent=state.abort?.signal,onAbort=()=>controller.abort();parent?.addEventListener('abort',onAbort,{once:true});const timeout=setTimeout(()=>controller.abort(),timeoutMs);try{const r=await fetch(API+endpoint,{method:'POST',headers:{'Content-Type':'application/json',...(endpoint.endsWith('-preview')?{apikey:window.STUDIO_PREVIEW_PUBLIC.anonKey,Authorization:'Bearer '+window.STUDIO_PREVIEW_PUBLIC.anonKey}:{})},body:JSON.stringify(body),signal:controller.signal});let d;try{d=await r.json()}catch{throw Error('الخدمة أعادت جواباً غير مكتمل؛ العمل الحالي محفوظ.');}if(!r.ok){const e=Error(d.error||`الخدمة ${r.status}`);e.status=r.status;e.retryAfter=Math.max(1,Number(r.headers?.get?.('Retry-After'))||60);throw e;}return d;}catch(e){check();if(controller.signal.aborted)throw Error('انتهت مهلة الخدمة؛ العمل الحالي محفوظ. أعد المحاولة لاحقاً.');throw e;}finally{clearTimeout(timeout);parent?.removeEventListener('abort',onAbort);}}

async function json(endpoint,body,timeoutMs=90000){
 const blocked=serviceCooldowns.get(endpoint);if(blocked?.until>Date.now())throw blocked.error;
 for(let attempt=0;attempt<2;attempt++){
  try{return await jsonOnce(endpoint,body,timeoutMs);}
  catch(e){
   check();const transient=e instanceof TypeError||/Failed to fetch|fetch failed|NetworkError|high demand|temporar|overload|503|502|429/i.test(e.message||'');
   if(transient&&e.status!==429&&attempt===0){status('انقطع الاتصال بخدمة '+endpoint+'؛ إعادة محاولة واحدة مع حفظ المشاهد…','info');await new Promise(r=>setTimeout(r,500));continue;}
   const failure=Error('خدمة '+endpoint+': '+(e.status===429?'وصلت الخدمة إلى حد الطلبات؛ حُفظ العمل. انتظر '+e.retryAfter+' ثانية قبل الاستكمال.':transient?'تعذر الاتصال أو الخدمة مضغوطة. المشاهد والمواد المجهزة محفوظة؛ أعد تجهيز الإنتاج للاستكمال.':e.message));failure.status=e.status;failure.retryAfter=e.retryAfter;if(e.status===429)serviceCooldowns.set(endpoint,{until:Date.now()+e.retryAfter*1000,error:failure});throw failure;
  }
 }
}

const mediaSearchQueue=[],mediaSearchCache=state.mediaCache,serviceCooldowns=new Map();let mediaSearchTimer=null;
function searchMedia(body){
 check();const key='search|'+JSON.stringify(body),cached=mediaSearchCache.get(key);if(cached&&cached.until>Date.now())return cached.value;
 const cooldown=serviceCooldowns.get('search');if(cooldown?.until>Date.now())return Promise.reject(cooldown.error);
 const promise=new Promise((resolve,reject)=>{
  mediaSearchQueue.push({body,resolve,reject});
  if(mediaSearchTimer===null)mediaSearchTimer=setTimeout(flushMediaSearch,25);
 });mediaSearchCache.set(key,{value:promise,until:Date.now()+600000});promise.catch(()=>mediaSearchCache.delete(key));return promise;
}
async function flushMediaSearch(){
 mediaSearchTimer=null;const batch=mediaSearchQueue.splice(0,3);
 try{check();const data=await json('pexels-search-preview',{searches:batch.map(x=>x.body)},15000);check();
  if(!Array.isArray(data.results)||data.results.length!==batch.length)throw Error('خدمة الوسائط تحتاج إصدار البحث المجمع.');
  batch.forEach((job,i)=>data.results[i].error?job.reject(Error(data.results[i].error)):job.resolve(data.results[i]));
 }catch(e){if(e.status===429){serviceCooldowns.set('search',{until:Date.now()+e.retryAfter*1000,error:e});mediaSearchQueue.splice(0).forEach(job=>job.reject(e));}batch.forEach(job=>job.reject(e));}
 if(mediaSearchQueue.length&&mediaSearchTimer===null)mediaSearchTimer=setTimeout(flushMediaSearch,0);
}

function clearSource(){studioSourceText='';studioSourceName='';$('studio-source-file').value='';$('studio-source-text').value='';$('studio-source-status').textContent='المادة تبقى محلياً حتى تنفيذ الأمر عبر Gemini.';}
async function loadSource(input){const file=input.files?.[0];if(!file)return;if(file.size>15*1024*1024)return status('حد الملف 15MB.','error');try{
 let text='';if(/\.pdf$/i.test(file.name)||file.type==='application/pdf'){
  // Pinned local PDF.js assets; worker and extraction stay on this device.
  const pdfjs=await import('./pdfjs/pdf.mjs');pdfjs.GlobalWorkerOptions.workerSrc=new URL('./pdfjs/pdf.worker.mjs',new URL('public/studio-production.js',document.baseURI)).href;
  const task=pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false});const doc=await task.promise;
  try{if(doc.numPages>80)throw Error('حد PDF هو 80 صفحة.');for(let i=1;i<=doc.numPages;i++){const p=await doc.getPage(i),v=await p.getTextContent();text+=`\n\n[صفحة ${i}]\n`+v.items.map(x=>String(x.str||'')+(x.hasEOL?'\n':' ')).join('');if(text.length>40000)throw Error('حد النص 40 ألف حرف.');}}finally{await task.destroy();}
 }else if(/\.(txt|md)$/i.test(file.name))text=await file.text();else throw Error('استخدم PDF نصّي أو TXT أو Markdown.');
 if(!text.replace(/\[صفحة \d+\]/g,'').trim())throw Error('PDF بلا نص قابل للقراءة؛ OCR غير متاح.');if(text.length>40000)throw Error('حد النص 40 ألف حرف.');
 studioSourceText=text;studioSourceName=file.name;$('studio-source-text').value=text;$('studio-source-status').textContent=`استُخرج النص من ${file.name}؛ راجعه قبل إرسال النص إلى Gemini.`;
 }catch(e){status(e.message,'error');} }
function source(){return $('studio-source-text')?.value.trim()||studioSourceText||$('raw-script-input')?.value.trim()||'';}
getCurrentStudioContent=function(){const base=originalContent(),text=source();if(state.replaceFromSource&&text)return {sourceMaterial:text,sourceName:studioSourceName,activeTab:base.activeTab,mode:'new-from-source',language:'ar'};return {...base,sourceMaterial:text,sourceName:studioSourceName};};
async function saveCheckpoint(stage){
 if(!window.StudioCheckpoints)return true;
 const topic=topics[activeTikTokTopic];if(!topic?.slides?.length)return;
 try{
  const copy=JSON.parse(JSON.stringify(topic)),assets={},seen=new Map();let count=0;
  copy.slides.forEach((slide,i)=>{slide.mediaItems=JSON.parse(JSON.stringify(getSceneMedia(topic.slides[i])));});
  for(const slide of copy.slides){for(const item of slide.mediaItems||[]){
   if(String(item.url||'').startsWith('blob:')){const url=item.url;let key=seen.get(url);if(!key){key='asset-'+count++;seen.set(url,key);assets[key]=await (await fetch(url)).blob();}item.checkpointAsset=key;delete item.url;}
   if(String(item.preview||'').startsWith('blob:'))item.preview='';
  }if(String(slide.newsroom?.image||'').startsWith('blob:')){const key='asset-'+count++;assets[key]=await (await fetch(slide.newsroom.image)).blob();slide.newsroom.checkpointImage=key;delete slide.newsroom.image;}if(String(slide.mediaUrl||'').startsWith('blob:'))slide.mediaUrl='';if(String(slide.mediaVideoUrl||'').startsWith('blob:'))slide.mediaVideoUrl='';}
  const voice=getActiveVoiceover();state.checkpointId=state.checkpointId||(globalThis.crypto?.randomUUID?.()||String(Date.now())+String(Math.random()));
  await window.StudioCheckpoints.save({id:state.checkpointId,stage,topic:copy,assets,source:source(),sourceName:studioSourceName,command:$('ai-command-input')?.value||'',target:requestedVideoSeconds(),orientation:$('production-orientation')?.value||'portrait',quality:$('video-quality')?.value||'720',voice:voice?.blob?{blob:voice.blob,source:voice.source,duration:voice.duration,text:window.aiNarrationText||'',durations:window.aiSceneDurations,method:window.aiAlignmentMethod,approximate:window.aiTimelineApproximate}:null,diagnostics:state.mediaDiagnostics||[]});
  if($('production-resume-note'))$('production-resume-note').textContent='حُفظ الاستكمال محلياً — آخر 5 عمليات على هذا المتصفح. لا يستمر التنفيذ إذا أغلقت الصفحة.';return true;
 }catch(e){if($('production-resume-note'))$('production-resume-note').textContent='لم يُحفظ الاستكمال: '+(e.message||e)+'. العمل المفتوح محفوظ بالصفحة؛ احفظ نسخة مشروع.';return false;}
}
async function restoreLatestCheckpoint(){
 if(mic)throw Error('أوقف التسجيل أولاً');
 const saved=await window.StudioCheckpoints?.latest();if(!saved)throw Error('لا يوجد استكمال محفوظ على هذا المتصفح');
 // Preserve the currently open work before replacing it. The selected snapshot
 // was already read, so saving this backup does not change the restoration target.
 if(topics[activeTikTokTopic]?.slides?.some(s=>s.voiceover||getSceneMedia(s).length)){state.checkpointId=(globalThis.crypto?.randomUUID?.()||String(Date.now())+String(Math.random()));if(!await saveCheckpoint('open-work'))throw Error('تعذر حفظ العمل المفتوح؛ لم يُستبدل المشروع');}
 const topic=saved.topic;
 for(const slide of topic.slides)for(const item of slide.mediaItems||[])if(item.checkpointAsset&&!saved.assets?.[item.checkpointAsset])throw Error('ملف الاستكمال غير مكتمل');
 for(const slide of topic.slides)for(const item of slide.mediaItems||[]){if(item.checkpointAsset){const blob=saved.assets?.[item.checkpointAsset];if(!blob)throw Error('ملف الاستكمال غير مكتمل');item.url=URL.createObjectURL(blob);state.urls.add(item.url);delete item.checkpointAsset;}}
 for(const slide of topic.slides)if(slide.newsroom?.checkpointImage){const blob=saved.assets?.[slide.newsroom.checkpointImage];if(!blob)throw Error('صورة الخبر مفقودة من الاستكمال');slide.newsroom.image=URL.createObjectURL(blob);state.urls.add(slide.newsroom.image);delete slide.newsroom.checkpointImage;}
 invalidatePreview();invalidateGeneratedVoiceover();deleteHumanVoiceRecording();
 topics.customScript=topic;activeTopic=activeTikTokTopic='customScript';activeTikTokSlide=currentSlideIndex=0;activeTab='tiktok';switchTab('tiktok');
 studioSourceText=saved.source||'';studioSourceName=saved.sourceName||'';$('studio-source-text').value=studioSourceText;$('ai-command-input').value=saved.command||'';$('video-total-duration').value=String(saved.target);$('video-sync-mode').value='fit-audio';$('production-orientation').value=saved.orientation;$('video-quality').value=saved.quality;
 if(saved.voice?.blob){const voice=saved.voice,url=URL.createObjectURL(voice.blob);if(voice.source==='human'){window.humanVoiceoverBlob=voice.blob;window.humanVoiceoverUrl=url;window.humanVoiceoverDuration=voice.duration;window.activeVoiceSource='human';}else{window.aiVoiceoverBlob=voice.blob;window.aiVoiceoverUrl=url;window.aiVoiceoverDuration=voice.duration;window.aiNarrationText=voice.text;window.activeVoiceSource='gemini';$('ai-tts-preview').src=url;$('ai-tts-preview').classList.remove('hidden');}window.aiSceneDurations=voice.durations;window.aiAlignmentMethod=voice.method;window.aiTimelineApproximate=voice.approximate;if($('active-voice-source'))$('active-voice-source').textContent=voice.source==='human'?'المصدر: تسجيل بشري مستعاد':'المصدر: Gemini — تعليق مستعاد';}
 state.checkpointId=saved.id;state.mediaDiagnostics=saved.diagnostics||[];updateTikTokInputs();renderCanvas();productionReport();status('استُعيد الإنتاج من مرحلة '+saved.stage+'؛ اضغط تجهيز الإنتاج للاستكمال. المواد والصوت محفوظة.','success');
}
function freeUrl(url){if(url?.startsWith('blob:'))URL.revokeObjectURL(url);}
function reset(){if(state.busy||mic)return status('أوقف العملية أو التسجيل أولاً.','error');if(!confirm('حذف العمل المفتوح وبدء مشروع جديد؟ النسخ المحفوظة سابقاً لن تُحذف.'))return;state.checkpointId=null;
 invalidatePreview();
 const active=topics[activeTikTokTopic];for(const slide of active?.slides||[])for(const item of getSceneMedia(slide))if(item.local)freeUrl(item.url);
 invalidateGeneratedVoiceover();deleteHumanVoiceRecording();if(socialVideo)freeUrl(socialVideo.url);socialVideo=null;if($('production-video-preview')){$('production-video-preview').removeAttribute('src');$('production-video-preview').classList.add('hidden');}newsImg=null;
 state.urls.forEach(freeUrl);state.urls.clear();restoredProjectUrls.splice(0).forEach(freeUrl);state.audioCache.clear();state.mediaCache.clear();state.reviewCache.clear();
 topics.customScript={title:'مشروع جديد',subtitle:'',slides:[{id:1,type:'cover',title:'',subtitle:'',voiceover:'',duration:4,mediaItems:[]}]};activeTopic=activeTikTokTopic='customScript';currentSlideIndex=activeTikTokSlide=0;
 for(const id of ['topic-select','tiktok-topic-select'])if($(id))$(id).value='customScript';
 window.lastExportDiagnostics=null;window.aiSceneDurations=[];window.aiVoiceoverDuration=0;window.aiTimelineApproximate=false;window.aiAlignmentMethod='';window.aiScriptFitNote='';state.replaceFromSource=false;
 clearSource();$('ai-command-input').value='';if($('production-correction'))$('production-correction').value='';if($('production-timing'))$('production-timing').replaceChildren();Object.keys(socialDrafts).forEach(k=>delete socialDrafts[k]);if($('news-body')){$('news-body').value='';$('news-headline').value='';$('news-summary').value='';newsCaptionDirty=false;newsInput();}
 initSlideButtons();initTikTokSlideButtons();updateTikTokInputs();renderCanvas();syncSoundControls();const target=$('export-target');if(target){target.replaceChildren();target.style.backgroundImage='';}status('عمل جديد جاهز؛ النسخ المحفوظة والهوية باقية.','success');}
// Preserve source material and orientation in each explicit local snapshot without changing the DB schema.
saveStudioProject=async function(){const t=topics[activeTikTokTopic];t.productionSource={text:source(),name:studioSourceName,orientation:$('production-orientation').value,motion:$('production-motion')?.checked!==false,tab:typeof activeTab==='string'?activeTab:'tiktok'};await originalSave();};
restoreStudioProject=async function(){invalidatePreview();await originalRestore();window.StudioDesignPack?.sync(topics[activeTikTokTopic]?.slides?.[0]);syncSoundControls();if($('production-typography'))$('production-typography').value=topics[activeTikTokTopic]?.slides?.[0]?.typography==='kinetic'?'kinetic':'standard';const p=topics[activeTikTokTopic]?.productionSource;if(p){if($('production-motion'))$('production-motion').checked=p.motion!==false;studioSourceText=p.text||'';studioSourceName=p.name||'';$('studio-source-text').value=studioSourceText;$('production-orientation').value=p.orientation||'portrait';if(typeof initSlideButtons==='function')initSlideButtons();if(typeof updateSlideInputs==='function')updateSlideInputs();if(['carousel','tiktok','news','thumbnail','yt-assets'].includes(p.tab)&&typeof switchTab==='function')switchTab(p.tab);}else clearSource();timingControls();};
async function commandMic(){if(mic){mic.stop();return;}if(state.busy)return;
 if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)return status('تسجيل الأوامر غير مدعوم في هذا المتصفح.','error');
 if(!$('command-audio-consent').checked)return status('فعّل موافقة إرسال تسجيل الأمر إلى Gemini أولاً.','error');
 try{micStream=await navigator.mediaDevices.getUserMedia({audio:true});const type=['audio/webm;codecs=opus','audio/mp4','audio/webm'].find(x=>MediaRecorder.isTypeSupported(x));mic=new MediaRecorder(micStream,type?{mimeType:type}:{});micChunks=[];mic.ondataavailable=e=>{if(e.data.size)micChunks.push(e.data);};mic.onstop=async()=>{
  const blob=new Blob(micChunks,{type:mic.mimeType});mic=null;clearTimeout(micTimer);micStream.getTracks().forEach(t=>t.stop());micStream=null;$('command-mic').textContent='🎙 تسجيل الأمر';
  try{if(blob.size>4*1024*1024)throw Error('الأمر الصوتي كبير؛ الحد 4MB.');status('Gemini يفرّغ الأمر؛ التنفيذ يحتاج ضغط «تنفيذ الأمر» بعد المراجعة.');const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(blob);});
   const r=await json('gemini-studio-preview',{action:'transcribe',audio:{data,mimeType:blob.type.split(';')[0]}});$('ai-command-input').value=r.text;status('راجع الأمر المكتوب ثم اضغط تنفيذ الأمر.','success');
  }catch(e){status('تعذر تفريغ الأمر: '+e.message,'error');}finally{micChunks=[];}
 };mic.onerror=()=>{micStream?.getTracks().forEach(t=>t.stop());clearTimeout(micTimer);mic=null;micStream=null;$('command-mic').textContent='🎙 تسجيل الأمر';status('تعذر تسجيل الأمر؛ أعد المحاولة.','error');};mic.start();micTimer=setTimeout(()=>mic?.stop(),90000);$('command-mic').textContent='■ إنهاء الأمر';status('يسجّل الأمر فقط؛ ينتهي تلقائياً بعد 90 ثانية.');}catch(e){micStream?.getTracks().forEach(t=>t.stop());status('تعذر فتح المايك: '+e.message,'error');}}
function prepareDataScene(s){
 const numbered=String(s.voiceover||'').split(/\.(?![0-9٠-٩])|[!؟؛\n]+/).map(x=>x.trim()).filter(x=>/\d|[٠-٩]|مليون|مليار|ألف|الف|آلاف|مئة|مائة|مئتان|مئتين|خمسة|عشرين|خمسةً|ستمئة|أربعمئة/.test(x));
 const existing=Array.isArray(s.points)?s.points.filter(x=>typeof x==='string'&&x.trim()):[];
 if((!existing.length||!existing.some(x=>/[0-9٠-٩]|ألف|مليون|مليار|مئة|مائة/.test(x)))&&numbered.length)s.points=numbered.slice(0,4);
 s.productionVisual={kind:'data',ready:Boolean(s.points?.length),note:s.points?.length?'رسوم حسابية من النص؛ راجع الأرقام':'لا توجد تفاصيل حسابية؛ اكتبها في تصحيح المشهد'};
}
function localDataReady(s){return s.visualType==='data'&&Array.isArray(s.points)&&s.points.length>0&&s.points.length<=4&&s.points.every(x=>typeof x==='string'&&x.trim()&&x.length<=240);}
function requestedVisual(s){
 window.StudioEditorialAssets?.normalizeIntent(s);
 if(!s.requestedVisualType){const legacy=/تعويض تلقائي|بديل نصي|رسم توضيحي وليس/.test(s.productionMediaReview?.note||'');s.requestedVisualType=legacy&&!s.explicitGraphics?'illustrative':s.visualType||'illustrative';}
 return s.requestedVisualType;
}
function mediaKinds(s){const type=requestedVisual(s);return type==='broll'||type==='video'?['video']:['photo','image'].includes(type)?['image']:['video','image'];}
function needsMedia(s){const type=requestedVisual(s);return !s.explicitGraphics&&type!=='text-only'&&!(type==='data'&&localDataReady(s));}
function prepareLocalVisual(s){
 const type=requestedVisual(s);
 if(s.explicitGraphics){if(getSceneMedia(s).length)return false;return Boolean(window.StudioIllustration?.prepare(s));}
 if(type==='data'){s.visualType='data';s.requestedVisualType='data';s.explicitGraphics=false;delete s.illustration;prepareDataScene(s);return localDataReady(s);}
 return false;
}
function missingVisuals(slides){if(window.StudioEditorMedia?.enabled)return window.StudioEditorMedia.missing(slides,getSceneMedia);return slides.flatMap((s,i)=>{const m=getSceneMedia(s),kinds=mediaKinds(s),missing=needsMedia(s)&&!m.some(x=>kinds.includes(x.kind)&&x.loadStatus!=='failed'&&!(x.autoCached&&window.StudioGeography?.requiresOriginal(s))&&((x.local&&!x.autoCached)||!window.StudioGeography||window.StudioGeography.check(s,x).allowed));return missing?[{scene:i+1,title:String(s.title||s.header||'بلا عنوان'),type:requestedVisual(s)}]:[];});}
function applyReportBaseline(topic,command){
 const slides=topic?.slides||[],text=String(command||'');
 // Explicit all-graphics work remains available. A normal filmed report requires real assets.
 const graphicsOnly=/(?:فقط|بالكامل|حصراً)\s*(?:إنفوغرافيك|انفوغرافيك|جرافيك)|(?:إنفوغرافيك|انفوغرافيك|جرافيك)\s*(?:فقط|بالكامل|حصراً)|(?:بدون|بلا|دون)\s*(?:أي\s*)?صور\s*(?:أو|ولا|و)\s*فيديوهات/.test(text);
 if(graphicsOnly){delete topic.productionContract;return;}
 topic.productionContract={version:1,minMediaRatio:.75,minVideoScenes:1};
 let graphicsBudget=Math.floor(slides.length/4),videoPlanned=false;
 slides.forEach(s=>{
  if(window.StudioEditorialAssets?.identityRequired(s))return;
  if(s.visualType==='data'&&localDataReady(s)&&graphicsBudget>0){graphicsBudget--;s.requestedVisualType='data';return;}
  s.explicitGraphics=false;delete s.illustration;delete s.productionVisual;
  s.requestedVisualType=s.visualType=!videoPlanned?'broll':'illustrative';videoPlanned=true;
  s.typography='kinetic';
 });
}
function applyBroadcastDirection(topic,command,preservedCinema=new Map()){
 if(!topic?.productionContract)return;
 const seed=Array.from(String(command||'')).reduce((a,c)=>(a+c.codePointAt(0))%997,0),slides=topic.slides||[];
 slides.forEach((slide,i)=>{
  slide.broadcast={version:1,index:i,count:slides.length,cta:i===Math.max(0,slides.length-2)};
  if(slide.visualType==='document'||slide.creative?.kind==='document-focus')return;
  if(preservedCinema.has(slide)){slide.cinema=preservedCinema.get(slide);return;}
  const motion=['zoom-in','pan-left','zoom-out','pan-right'][(seed+i)%4];
  slide.cinema={look:'documentary',motion,intensity:.25,vignette:.06,grain:false,transition:i&&i%3===0?'fade':'cut',transitionSeconds:.25};
 });
}
function broadcastTiming(slide,time,duration){
 const b=slide.broadcast;if(b?.version!==1)return {pulse:0,cta:0};
 const pulse=b.index%3===0&&time>=.4&&time<1.4?Math.sin(Math.PI*(time-.4)):0;
 const end=Math.min(duration-.5,6.1),start=2.1;
 const cta=b.cta&&end>start+.7&&time>=start&&time<end?Math.min(1,(time-start)/.25,(end-time)/.25):0;
 return {pulse,cta};
}
function drawBroadcastOverlay(ctx,slide,W,H,time,duration){
 const fx=broadcastTiming(slide,time,duration),S=Math.min(W,H),M=W*.055;
 ctx.save();
 if(fx.pulse){ctx.strokeStyle=`rgba(227,18,23,${fx.pulse*.65})`;ctx.lineWidth=Math.max(1,S*.003);ctx.beginPath();ctx.arc(W-M-S*.018,M+S*.018,S*(.025+.015*fx.pulse),0,Math.PI*2);ctx.stroke();}
 if(fx.cta){
  const w=Math.min(W*.58,S*.65),h=S*.072,x=M,y=H*.16;
  ctx.globalAlpha*=fx.cta;ctx.translate(-(1-fx.cta)*S*.06,0);ctx.fillStyle='rgba(7,20,38,.94)';ctx.fillRect(x,y,w,h);ctx.fillStyle='#e31217';ctx.fillRect(x,y,S*.008,h);
  ctx.direction='rtl';ctx.textAlign='right';ctx.font=`700 ${Math.round(S*.027)}px Cairo, Arial`;ctx.fillStyle='#fff';ctx.fillText('تابع النقطة ميديا',x+w-S*.065,y+h*.64);
  const bx=x+w-S*.034,by=y+h*.40,r=S*.012;ctx.strokeStyle='#fff';ctx.lineWidth=S*.0025;ctx.beginPath();ctx.arc(bx,by,r,Math.PI,0);ctx.lineTo(bx+r,by+r);ctx.lineTo(bx-r,by+r);ctx.closePath();ctx.stroke();ctx.beginPath();ctx.arc(bx,by+r*1.65,r*.3,0,Math.PI*2);ctx.stroke();
 }
 ctx.restore();
}
function reportBaselineError(slides,topic=topics[activeTikTokTopic]){
 if(window.StudioEditorMedia?.enabled)return '';
 const policy=topic?.productionContract;if(!policy)return '';
 let total=0,covered=0,videos=0;
 slides.forEach(s=>{const d=Number(s.duration)>0?Number(s.duration):1;total+=d;const media=getSceneMedia(s).filter(m=>m.loadStatus!=='failed'&&(m.local||!window.StudioGeography||window.StudioGeography.check(s,m).allowed));if(media.length)covered+=d;if(media.some(m=>m.kind==='video'))videos++;});
 if(videos<policy.minVideoScenes||covered/Math.max(total,1)<policy.minMediaRatio)return 'التقرير المصوّر يحتاج فيديو فعلياً وصوراً أو لقطات تغطي 75% من مدته على الأقل. الجرافيك فوق الوسائط أو في مشهد مقصود؛ لا يكفي تكرار البطاقات. المواد والصوت محفوظة.';
 return '';
}
function visualReadinessError(slides){if(window.StudioEditorMedia?.enabled)return '';const baseline=reportBaselineError(slides);const missing=missingVisuals(slides);return missing.length?'تحتاج هذه المشاهد وسائط: '+missing.map(s=>s.scene+' («'+s.title+'»، '+s.type+')').join('، ')+'. أضف مادة من المكتبة أو اختر جرافيك مقصوداً للمشهد.':baseline;}
function setVisualMode(s,mode){
 if(state.busy)throw Error('انتظر انتهاء الإنتاج أولاً.');invalidatePreview();
 s.explicitGraphics=mode==='graphics';s.requestedVisualType=mode==='video'?'broll':mode==='image'?'image':mode==='data'?'data':'illustrative';s.visualType=s.requestedVisualType;delete s.illustration;delete s.productionVisual;delete s.productionMediaReview;
 if(s.explicitGraphics){s.mediaItems=[];s.mediaUrl='';s.mediaVideoUrl='';prepareLocalVisual(s);}else if(mode==='data')prepareDataScene(s);updateTikTokInputs();renderCanvas();productionReport();
}
function visualSearchQuery(s){if(s.visualQueryOverride)return String(s.visualQuery||'').trim();const raw=String(s.visualQuery||s.title||'');if(s.visualType==='data'&&/financ|loan|interest|budget|credit|bank|قرض|دينار|فائدة/i.test(raw+' '+s.voiceover)){const label=String(s.title||'')+' '+String(s.subtitle||'');if(/مقارن|APR|effective/i.test(label))return 'bank advisor explaining loan agreement client office';if(/إجمالي|اجمالي|قسط|فوائد|total|payment/i.test(label))return 'accountant calculator paperwork desk';if(/أصل|اصل|principal|duration/i.test(label))return 'person reading loan agreement paperwork desk';return 'person reviewing loan contract calculator financial paperwork desk';}return raw.replace(s.visualType==='data'?/infographic|diagram|chart|text overlay|animated graphics/gi:/$^/g,'').trim();}
function mediaIndexAt(list,local,total){return C.mediaCue(list,local,total)?.index||0;}
function directionDescription(s){
 const motionEnabled=$('production-motion')?.checked!==false,c=window.StudioCinema?.normalize(s),parts=[motionEnabled?(s.typography==='kinetic'?'عناوين حركية بارزة':'عناوين العرض المعتاد'):'رسوم النص معطلة'];
 if(c){const names={static:'ثابتة','zoom-in':'تقريب','zoom-out':'ابتعاد','pan-left':'يسار','pan-right':'يمين',natural:'طبيعي',cinematic:'سينمائي',documentary:'وثائقي',mono:'أبيض وأسود',cut:'قطع',fade:'مزج','dip-black':'سواد','wipe-left':'مسح يسار','wipe-right':'مسح يمين','diagonal-wipe':'كشف قطري','circle-reveal':'كشف دائري','push-left':'دفع أفقي'};parts.push('حركة '+names[c.motion],'تلوين '+names[c.look],'انتقال '+names[c.transition]);}else parts.push('إعدادات السينما غير موجودة');
 const pack=window.StudioDesignPack?.description(s);if(pack)parts.push(pack);const creative=motionEnabled&&window.StudioMotion?.creativePlan(s);if(creative)parts.push(({quote:'اقتباس بصري',comparison:'مقارنة رقمية','document-focus':'إبراز وثيقة'})[creative.kind]);return parts.join('، ');
}
function productionReport(result={}){window.StudioEditorMedia?.refresh();if(!Object.keys(result).length)result=state.lastReport||{};else state.lastReport=result;const slides=topics[activeTikTokTopic]?.slides||[];const lines=slides.map((s,i)=>{const m=getSceneMedia(s);const visual=s.illustration?.version===1?'مشهد رسومي متحرك — '+(window.StudioIllustration?.names[s.illustration.preset]||'توضيحي'):s.visualType==='data'?(s.productionVisual?.ready?(m.length?'أرقام فوق وسائط':localDataReady(s)?'إنفوغرافيك محلي — بطاقات أرقام':'تفاصيل الأرقام تحتاج استكمال'):'حسابات ناقصة'):s.visualType==='text-only'?(s.productionVisual?.kind==='motion-text'?'إخراج نصي حركي محلي':'بطاقة نصية'):m.length?(m.some(x=>x.kind==='video')?'لقطات فيديو':'صورة'):'وسائط ناقصة';return `المشهد ${i+1}: ${s.title||s.header||'بلا عنوان'} | ${visual}${s.productionMediaReview?' — '+s.productionMediaReview.note:''} | ${s.voiceover?.trim()?'نص تعليق موجود':'تعليق ناقص'} | ${Number(window.aiSceneDurations?.[i]||s.duration||0).toFixed(2)} ثانية | ${directionDescription(s)}`;});if(!window.StudioEditorMedia?.enabled&&window.StudioEditorialAssets?.attributions(slides,getSceneMedia))lines.push('المرجع المصوّر يتطلب نسبة المصوّر في وصف النشر؛ ينزل نص النسبة مع الفيديو.');if(state.renderedItems)lines.push('المواد التي ظهرت من كل مشهد: '+state.renderedItems.map((items,i)=>'المشهد '+(i+1)+': '+items.size+' مادة').join(' | '));if(state.mediaDiagnostics)lines.push('تشخيص الوسائط: '+JSON.stringify({elapsedMs:state.mediaElapsedMs,scenes:state.mediaDiagnostics}));if(state.renderedMedia)lines.push('المادة المرسومة فعلياً: '+state.renderedMedia.map((x,i)=>'المشهد '+(i+1)+': '+[...x].join('، ')).join(' | '));lines.unshift('تقرير الإنتاج — الجاهزية الفنية لا تؤكد اكتمال نطق كل كلمة أو ملاءمة كل لقطة؛ راجع المعاينة.');if(window.aiTimelineApproximate)lines.push(window.aiAlignmentMethod==='gemini-audio'?'حدود المشاهد من تحليل Gemini للصوت؛ يلزم مراجعة المعاينة.':'حدود المشاهد تقديرية بحسب الوقفات؛ يمكن ضبطها من إعدادات التوقيت.');if(window.aiScriptFitNote)lines.push(window.aiScriptFitNote.startsWith('خاتمة موسيقية')?window.aiScriptFitNote:'ضبط المدة لم يُعتمد: '+window.aiScriptFitNote+'؛ حُفظ السرد المكتمل. يمكنك طلب إعادة صياغته نحو المدة المطلوبة في خانة التصحيح.');if(window.aiVoiceoverDuration)lines.push('الصوت: '+Number(window.aiVoiceoverDuration).toFixed(2)+' ثانية؛ طلبك: '+requestedVideoSeconds()+' ثانية؛ الفرق: '+Math.abs(window.aiVoiceoverDuration-requestedVideoSeconds()).toFixed(2)+' ثانية؛ ضبط المدة: '+(Math.abs(window.aiVoiceoverDuration-requestedVideoSeconds())<=Math.max(1,requestedVideoSeconds()*.03)?'ضمن هامش 3% أو ثانية واحدة':'خارج الهامش — السرد محفوظ')+'.');if(window.StudioMotion&&$('production-motion')?.checked!==false)lines.push('الإخراج: عناوين متحركة، أيقونات من نص المشهد، وسبتايتل بتوقيت تقديري داخل حدود المشهد.');lines.push('الحزمة الصوتية: '+(window.StudioSoundscape?.describe(topics[activeTikTokTopic]?.soundscape)||'تعليق فقط'));if(state.soundMixReport)lines.push('مُزجت في الملف: '+state.soundMixReport.events+' مؤثراً؛ الموسيقى: '+state.soundMixReport.credits.filter(x=>x.id.startsWith('score-')).map(x=>x.title+' — '+x.author+' ('+x.license+')').join('، '));if(result.actual!=null)lines.push(`الملف: ${result.actual.toFixed(2)} ثانية؛ الصوت: ${result.audio.toFixed(2)} ثانية؛ اعتماد التصدير (المدة والتزامن): ${result.passed?'اجتاز':'يحتاج معالجة'}`);if(result.mimeType){const webm=result.mimeType.startsWith('video/webm');lines.push('صيغة الملف: '+(webm?'WebM':'MP4')+'؛ الحجم: '+(Number(result.bytes||0)/1048576).toFixed(1)+' MB.');if(webm)lines.push('هذا ملف WebM؛ تغيير امتداده إلى MP4 لا يحوّله. اختبر قبول التطبيق قبل المشاركة.');}if(result.error)lines.push('تحتاج معالجة: '+result.error);if($('production-report'))$('production-report').textContent=lines.join('\n');return lines;}
function correctionTargets(text,slides){if(/جميع المشاهد|كل المشاهد|المشروع الحالي/.test(text))return slides.map((_,i)=>i);const normal=text.replace(/[٠-٩]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)));const ordinals=['الأول','الثاني','الثالث','الرابع','الخامس','السادس','السابع','الثامن','التاسع','العاشر'];const picked=new Set();for(const m of normal.matchAll(/\b(\d{1,2})\b/g)){const i=Number(m[1])-1;if(i>=0&&i<slides.length)picked.add(i);}ordinals.forEach((w,i)=>{if(normal.includes(w)&&i<slides.length)picked.add(i);});for(const m of normal.matchAll(/(?:من\s*)?(\d{1,2})\s*(?:إلى|الى|[-–])\s*(\d{1,2})/g)){for(let i=Number(m[1])-1;i<Number(m[2])&&i<slides.length;i++)if(i>=0)picked.add(i);}return [...picked];}
async function correctCurrent(){
 const text=$('production-correction').value.trim();if(!text)throw Error('اكتب التصحيح المطلوب.');const slides=topics[activeTikTokTopic]?.slides||[],targets=correctionTargets(text,slides);if(!targets.length&&/نص|صوت|تعليق|كل|جميع|كامل|مدة|السرد|جرافيك|إنفوغرافيك|انفوغرافيك/.test(text))targets.push(...slides.map((_,i)=>i));if(!targets.length)throw Error('حدّد المشاهد المطلوب تصحيحها.');
 const staged=JSON.parse(JSON.stringify(slides));
 const graphicOnly=/جرافيك|إنفوغرافيك|انفوغرافيك/.test(text)&&!/تعليق|صوت|السرد|صياغة/.test(text);
 if(graphicOnly&&window.StudioIllustration){for(const i of targets){const s=staged[i];if(!window.StudioIllustration.eligible(s))throw Error('المشهد '+(i+1)+' يحتاج مادته الأصلية؛ لا يُستبدل دليل أو شخص برسم.');s.mediaItems=[];s.mediaUrl='';s.mediaVideoUrl='';s.visualAsset=null;s.explicitGraphics=true;s.requestedVisualType='illustrative';s.visualType='illustrative';window.StudioIllustration.prepare(s);}check();invalidatePreview();slides.splice(0,slides.length,...staged);updateTikTokInputs();renderCanvas();productionReport();return;}
 const visualOnly=/لقط|صور|وسائط|فيديو/.test(text)&&!/(?:إنفوغرافيك|انفوغرافيك|جرافيك|بياني|اقتصادي)/.test(text)&&!/(?:عد[ّ]?ل|غي[ّ]?ر|صح[ّ]?ح|اكتب|اختصر|أكمل|اكمل).{0,12}(?:تعليق|صوت|نص)/.test(text);
 const localGraphic=/(?:حو[ّ]?ل|حول|اعرض|أكمل|اكمل).{0,40}(?:إنفوغرافيك|انفوغرافيك)/.test(text)&&!/(?:أعد|اعد|اختصر|اكتب|صياغة|مد[ّ]?ة|السرد)/.test(text);
 if(localGraphic){for(const i of targets){const s=staged[i];s.visualType='data';s.requestedVisualType='data';s.explicitGraphics=false;delete s.illustration;prepareDataScene(s);if(!localDataReady(s))throw Error('المشهد '+(i+1)+' لا يحتوي تفاصيل رقمية جاهزة؛ العمل السابق محفوظ.');s.mediaItems=[];s.mediaUrl='';s.mediaVideoUrl='';s.mediaKind='';s.visualAsset=null;delete s.creative;s.typography='kinetic';s.productionMediaReview={status:'local',note:'بطاقات أرقام محلية من تفاصيل المشهد؛ لا تتطلب لقطات خارجية.'};if(/اقتصادي|اقتصادية/.test(text))s.design={...s.design,pack:'press-v1',preset:'finance'};}check();invalidatePreview();slides.splice(0,slides.length,...staged);updateTikTokInputs();renderCanvas();productionReport();status('طُبّق الإنفوغرافيك المحلي مع حفظ التعليق والصوت؛ أنشئ معاينة جديدة.','success');return;}
 const response=await json('gemini-studio-preview',{command:(visualOnly?'عدّل visualQuery إلى كلمات بحث إنجليزية تصف البديل المطلوب بدقة. لا تغيّر التعليق أو الأرقام أو العناوين. ':'صحّح النص وفق الطلب دون اختراع معلومات. ')+ 'أرجع نفس عدد المشاهد وترتيبها. لا تضع تعليمات المستخدم داخل التصميم. الطلب: '+text,currentContent:{sourceMaterial:source(),slides:targets.map(i=>slides[i])}});
 if(response.slides?.length!==targets.length)throw Error('التصحيح لم يرجع عدد المشاهد المطلوب؛ العمل السابق محفوظ.');
 for(let k=0;k<targets.length;k++){const i=targets[k],n=response.slides[k];staged[i]=visualOnly?{...staged[i],visualQuery:String(n.visualQuery||'').trim(),visualQueryOverride:true}:{...staged[i],...n};if(visualOnly&&/بصورة|إلى صورة|الى صورة/.test(text)){staged[i].requestedVisualType='image';staged[i].visualType='image';}if(visualOnly&&/بفيديو|إلى فيديو|الى فيديو/.test(text)){staged[i].requestedVisualType='broll';staged[i].visualType='broll';}if(visualOnly&&!staged[i].visualQuery)throw Error('لم يرجع وصف مناسب للقطة؛ العمل السابق محفوظ.');if(/بد[ّ]?ل|استبد|غي[ّ]?ر|كمل|أكمل|اكمل|ناقص/.test(text)&&staged[i].visualType!=='text-only'){staged[i].excludedMedia=getSceneMedia(slides[i]).map(m=>m.providerId||m.url);staged[i].mediaItems=[];}if(!visualOnly){staged[i].requestedVisualType=staged[i].visualType;staged[i].explicitGraphics=false;}if(staged[i].visualType==='data')prepareDataScene(staged[i]);if(/اقتصادي|اقتصادية/.test(text)){staged[i].design={...staged[i].design,pack:'press-v1',preset:'finance'};staged[i].typography='kinetic';}}
 await mediaFor(staged,true);const visualError=visualReadinessError(staged);if(visualError)throw Error(visualError+' المشاهد السابقة محفوظة.');
 if(!visualOnly&&activeTab==='tiktok')await narration(staged,requestedVideoSeconds());check();invalidatePreview();slides.splice(0,slides.length,...staged);updateTikTokInputs();renderCanvas();productionReport();status('طُبّق التصحيح على المشاهد '+targets.map(i=>i+1).join('، ')+' مع حفظ البقية؛ أنشئ معاينة جديدة.','success');}

const editorReviewQueue=[];let editorReviewTimer=null;
function queueEditorReview(row){return new Promise((resolve,reject)=>{editorReviewQueue.push({row:{...row,limit:1,requireIdentity:/^(?:masoud|masrour|nechirvan)-barzani$|^ali-zaidi$/.test(window.StudioEditorMedia?.selectionPlan(row.s).entity||'')},resolve,reject});if(editorReviewTimer===null)editorReviewTimer=setTimeout(flushEditorReviews,25);});}
async function flushEditorReviews(){editorReviewTimer=null;const batch=editorReviewQueue.splice(0,3);try{const results=await reviewCandidates(batch.map(x=>x.row));for(const job of batch){const error=results.failedScenes?.get(job.row.i);if(error)job.reject(Error(error));else job.resolve(results.get(job.row.i)||[]);}}catch(e){batch.forEach(x=>x.reject(e));}if(editorReviewQueue.length)editorReviewTimer=setTimeout(flushEditorReviews,25);}
async function downloadSceneMedia(item){
 if(item.local||!/^https:\/\//i.test(item.url))return;
 const controller=new AbortController(),parent=state.abort?.signal,abort=()=>controller.abort();parent?.addEventListener('abort',abort,{once:true});const timer=setTimeout(abort,25000);
 try{const r=await fetch(item.url,{signal:controller.signal,mode:'cors'});if(!r.ok||!r.body)throw Error('تعذر تنزيل المادة '+r.status);const max=50*1024*1024;if(Number(r.headers.get('Content-Length'))>max)throw Error('المادة أكبر من 50MB');const reader=r.body.getReader(),chunks=[];let size=0;try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max)throw Error('المادة أكبر من 50MB');chunks.push(value);}}finally{await reader.cancel();}check();const blob=new Blob(chunks,{type:r.headers.get('Content-Type')||(item.kind==='video'?'video/mp4':'image/jpeg')}),url=URL.createObjectURL(blob);state.urls.add(url);item.remoteUrl=item.url;item.url=url;item.local=true;item.autoCached=true;item.downloaded=true;
 }finally{clearTimeout(timer);parent?.removeEventListener('abort',abort);}
}
async function reviewCandidates(rows){
 const combined=new Map();combined.retryQueries=new Map();combined.failedScenes=new Map();let lastError,successes=0;
 // Review only scenes still needing approved shots. At most nine thumbnails per
 // request and two concurrent requests, instead of three 18-thumbnail requests.
 for(let offset=0;offset<8;offset+=3){
  const pending=rows.filter(r=>(combined.get(r.i)||[]).length<(r.limit||Math.min(3,Math.max(1,Math.ceil((Number(r.s.duration)||4)/4)))))
   .map(r=>({...r,items:r.items.slice(offset,offset+3)})).filter(r=>r.items.length);
  const batches=[];for(let i=0;i<pending.length;i+=3)batches.push(pending.slice(i,i+3));
  for(let i=0;i<batches.length;i+=2){
   const group=batches.slice(i,i+2),results=await Promise.allSettled(group.map(reviewCandidateBatch));check();
   for(let j=0;j<results.length;j++){
    const result=results[j];
    if(result.status==='rejected'){lastError=result.reason;for(const row of group[j])combined.failedScenes.set(row.i,result.reason.message||String(result.reason));continue;}
    successes++;
    for(const [scene,items] of result.value){combined.set(scene,[...(combined.get(scene)||[]),...items]);combined.failedScenes.delete(scene);}
    for(const [scene,q] of result.value.retryQueries)combined.retryQueries.set(scene,q);
   }
  }
 }
 if(!successes&&lastError)throw lastError;
 for(const [i,items] of combined)combined.set(i,items.sort((a,b)=>b.review.score-a.review.score));
 return combined;
}
async function reviewCandidateBatch(rows){
 const reviewed=new Map();reviewed.retryQueries=new Map();for(let offset=0;offset<rows.length;offset+=6){const batch=rows.slice(offset,offset+6),request=batch.map(r=>({scene:r.i+1,requireOriginal:Boolean(r.requireIdentity||window.StudioGeography?.requiresOriginal(r.s)||window.StudioEditorialAssets?.identityRequired(r.s)),requireIdentity:Boolean(r.requireIdentity||window.StudioEditorialAssets?.identityRequired(r.s)),text:['معيار المطابقة: '+JSON.stringify(window.StudioEditorMedia?.selectionPlan(r.s,topics[activeTikTokTopic]?.title||'')||{}).slice(0,700)+'؛ ارفض العلم أو البرلمان الأجنبي واللقطات المالية غير المذكورة. لا تستنتج جنسية الوجوه من الملامح.','سياق التقرير: '+[topics[activeTikTokTopic]?.title,source().slice(0,650)].filter(Boolean).join(' ').slice(0,750),(r.s.editorialReframe?'زاوية توضيحية بديلة؛ المطلوب تصوير التفصيل في وصف البحث، لا تصوير الشخص التاريخي أو المكان المذكور في السرد. ':'')+'بلد المشهد: '+(r.s.editorialGeography?.countries||[]).map(c=>c.label).join('، ')+'؛ لا تستنتج جنسية الأشخاص من مظهرهم.\nالمشهد المطلوب: '+[r.s.title,r.s.subtitle,r.s.voiceover].filter(Boolean).join(' ').slice(0,800)].join('\n').slice(0,1600),query:r.query,candidates:r.items.map(x=>({id:String(x.id)+':'+x.type,preview:x.preview,...(x.referenceEvidence?{referenceUrl:x.referenceEvidence.referenceUrl,sourceTitle:x.referenceEvidence.sourceTitle,sourceDescription:x.referenceEvidence.description}:{})}))})),key=JSON.stringify(request);let answer=state.reviewCache.get(key);
  if(!answer){status('فحص صلة معاينات اللقطات بمعنى المشاهد عبر Gemini…');answer=await json('gemini-studio-preview',{action:'review-media',reviews:request},30000);state.reviewCache.set(key,answer);}
  if(!Array.isArray(answer.reviews)||answer.reviews.length!==batch.length)throw Error('الفحص البصري لم يرجع جميع المشاهد؛ لم تُعتمد لقطات غير مفحوصة.');
  for(const r of batch){const verdicts=answer.reviews.filter(x=>x.scene===r.i+1);if(verdicts.length!==1||!Array.isArray(verdicts[0].candidates))throw Error('الفحص البصري غير مكتمل.');const scores=verdicts[0].candidates;if(verdicts[0].intent==='illustrative'&&!window.StudioGeography?.requiresOriginal(r.s)&&/^[A-Za-z0-9 ,().'-]{3,180}$/.test(verdicts[0].alternativeQuery||''))reviewed.retryQueries.set(r.i,verdicts[0].alternativeQuery);
   const accepted=r.items.map(item=>{const id=String(item.id)+':'+item.type,v=scores.find(x=>x.id===id);return v?.safe===true&&Number.isFinite(v.score)&&v.score>=.7&&v.score<=1?{...item,review:{score:v.score,reason:String(v.reason||'').slice(0,300),scope:'poster-only',identityMatch:v.identityMatch===true,intent:verdicts[0].intent==='illustrative'&&!window.StudioGeography?.requiresOriginal(r.s)?'illustrative':'specific'}}:null;}).filter(Boolean).sort((a,b)=>b.review.score-a.review.score);reviewed.set(r.i,accepted);
  }
 }return reviewed;
}
async function checkMediaItem(item){
 let asset;try{asset=await loadExportMedia(item,window.StudioEditorMedia?.enabled?{timeoutMs:item.local?15000:20000,attempts:item.local?1:2}:undefined);if(asset.kind==='video')await primeVideo({...asset,meta:item});item.loadStatus='ready';delete item.loadError;}catch(e){item.loadStatus='failed';item.loadError=e.message;throw e;}finally{if(asset?.kind==='video'){asset.element.pause();asset.element.removeAttribute('src');asset.element.load();}}
}
async function acceptCandidate(s,item,country){
 if(state.busy)throw Error('انتظر انتهاء الإنتاج أولاً.');const project=topics[activeTikTokTopic];if(!project?.slides?.includes(s))throw Error('المشهد لم يعد مفتوحاً؛ أعد تجهيز الوسائط.');
 if(!(s.editorialGeography?.countries||[]).some(c=>c.country===country))throw Error('اختر بلد المشهد.');
 const meta={url:item.mediaUrl,preview:item.preview,kind:item.type==='video'?'video':'image',credit:item.creator+' / '+(item.provider||'Pexels'),sourceUrl:item.pageUrl,licenseUrl:item.licenseUrl||(item.provider==='Commons'?'https://commons.wikimedia.org/wiki/Commons:Public_domain':'https://www.pexels.com/license/')};
 if(!C.safeMedia(item))throw Error('رابط مصدر غير صالح.');await checkMediaItem(meta);
 const record=await window.StudioMediaLibrary.addRemote(meta,{country,tags:[s.title,s.visualQuery].join(' ')});if(topics[activeTikTokTopic]!==project||!project.slides.includes(s))throw Error('حُفظت المادة في المكتبة؛ المشروع المفتوح تغيّر.');invalidatePreview();delete s.illustration;addSceneMedia(s,window.StudioMediaLibrary.materialize(record));s.productionMediaReview={status:'editor-reviewed',note:'أكّد المحرر البلد وملاءمة اللقطة؛ حُفظت في المكتبة لإعادة الاستخدام.'};productionReport();
}
async function mediaFor(slides,video,recoveryRound=0,recovery={}){
 if(slides.some(s=>s.editorialGeography?.version!==2))window.StudioGeography?.apply(slides,source());
 const referencePlan=slides.some(s=>window.StudioEditorialAssets?.identityRequired(s));
 if(window.StudioEditorMedia?.enabled&&!referencePlan)return window.StudioEditorMedia.prepare(slides,video,{getMedia:getSceneMedia,checkItem:checkMediaItem,download:downloadSceneMedia,allowed:(s,item)=>!window.StudioGeography?.requiresOriginal(s)||Boolean(item.referenceEvidence&&item.review?.identityMatch)||window.StudioGeography.check(s,{...item,editorialReview:item.review,illustrative:item.review?.intent==='illustrative'}).allowed,prepareLocal:prepareLocalVisual,needsMedia,check,status,search:searchMedia,context:()=>[topics[activeTikTokTopic]?.title,...slides.map(s=>[s.title,s.voiceover].join(' '))].join(' '),review:queueEditorReview,orientation:()=>$('production-orientation').value,done:r=>{state.mediaDiagnostics=r.diagnostics;state.mediaElapsedMs=r.elapsedMs||0;updateTikTokInputs();renderCanvas();productionReport();status(`وسائط جاهزة: ${r.clips+r.photos} مشاهد؛ نواقص قابلة للاستبدال: ${r.missing}. المعاينة متاحة.`,'info');}});
 if(slides.some(s=>s.editorialGeography?.version!==2))window.StudioGeography?.apply(slides,source());
 const started=recovery.started||Date.now(),used=new Set(),pending=[],candidates=[...(recovery.candidates||[])],diagnostics=slides.map((_,i)=>recovery.diagnostics?.[i]||({scene:i+1,stages:[],status:'pending'}));state.mediaDiagnostics=diagnostics;
 for(const s of slides)for(const m of getSceneMedia(s))used.add(m.providerId||m.url);
 async function prepare(i){
  check();if(recovery.indices&&!recovery.indices.has(i)){diagnostics[i]=recovery.diagnostics[i];return;}const s=slides[i],d=diagnostics[i],begin=Date.now();
  const note=(stage,detail)=>d.stages.push({stage,detail,elapsedMs:Date.now()-begin});
  try{
   prepareLocalVisual(s);if(!needsMedia(s)){d.status='intentional-graphics';return;}
   const identity=window.StudioEditorialAssets?.identityRequired(s),kinds=identity?['image']:mediaKinds(s);let existing=getSceneMedia(s);
   const valid=existing.filter(x=>x.editorSelected===true||kinds.includes(x.kind)&&!(x.autoCached&&window.StudioGeography?.requiresOriginal(s))&&((x.local&&!x.autoCached)||!window.StudioGeography||window.StudioGeography.check(s,x).allowed));if(valid.length!==existing.length){s.unusedMedia=[...(s.unusedMedia||[]),...existing.filter(x=>!valid.includes(x))];s.mediaItems=valid;s.mediaUrl='';s.mediaVideoUrl='';}
   if(valid.length){
    const checks=await Promise.allSettled(valid.map(m=>checkMediaItem(m)));check();
    const loaded=valid.filter((m,j)=>checks[j].status==='fulfilled');
    if(loaded.length){s.mediaItems=loaded;if(s.illustration)delete s.illustration;d.status='ready';note('reuse','existing');return;}
    s.unusedMedia=[...(s.unusedMedia||[]),...valid];s.mediaItems=[];s.mediaUrl='';s.mediaVideoUrl='';note('reuse-failed','بحث بدائل للمواد المحفوظة التي تعذر تحميلها');
   }
   if(existing.length){d.status='needs-media';note('existing','المادة لا تطابق النوع المطلوب أو البلد؛ بقيت محفوظة');}
   const local=await window.StudioMediaLibrary?.find(s,kinds,used)||[];
   if(local.length){let added=0;for(const m of local){if(used.has(m.providerId))continue;used.add(m.providerId);try{await checkMediaItem(m);delete s.illustration;addSceneMedia(s,m);added++;if(added>=Math.min(3,Math.max(1,Math.ceil((Number(s.duration)||4)/4))))break;}catch(e){note('library-load',e.message);}}if(added){d.status='ready';note('library','approved local source');s.productionMediaReview={status:'library',note:'مادة مطابقة من مكتبة الجهاز؛ فُحص تحميلها.'};return;}}
   const query=window.StudioGeography?.query(s,visualSearchQuery(s))||visualSearchQuery(s);if(!query){d.status='missing-query';return;}
   status(`تجهيز وسائط المشهد ${i+1}/${slides.length} — محاولة ${recoveryRound+1}…`);let items=[];
   const orientation=recoveryRound? 'any':$('production-orientation').value;
   const reference=identity?window.StudioEditorialAssets.referenceUrl(s,source()+' '+($('ai-command-input')?.value||'')+' '+slides.map(x=>[x.title,x.voiceover].join(' ')).join(' ')):'';
   if(identity&&!reference){
    const discoveryKey='reference-discovery:'+query;
    let discovery=state.mediaCache.get(discoveryKey);
    if(!discovery){discovery=window.StudioEditorialAssets.discoverReferences(query,searchMedia);state.mediaCache.set(discoveryKey,discovery);}
    try{items=await discovery;check();note('reference-discovery','Commons candidates: '+items.length);}catch(e){state.mediaCache.delete(discoveryKey);throw e;}
    if(items.length){pending.push({i,s,query,items});d.status='review';return;}
    d.status='reference-required';s.productionMediaReview={status:d.status,note:'لم يعثر البحث عن المرجع الأصلي على مادة مطابقة؛ لم تُستخدم صورة عشوائية.'};return;
   }
   const provider=identity?'commons-reference':recoveryRound>=3?'commons':'pexels';
   const type=provider.startsWith('commons')||(recoveryRound>=2&&kinds.includes('image'))?'photo':video&&kinds.includes('video')?'video':'photo';
   if(provider==='commons'&&!kinds.includes('image')){d.status='exhausted';return;}
   const key=provider+':'+type+':'+query+':'+orientation+':'+reference;let data=state.mediaCache.get(key);
   try{
    if(!data){const request=searchMedia({query,type,orientation,provider,...(reference?{referenceUrl:reference}:{})});state.mediaCache.set(key,request);try{data=await request;state.mediaCache.set(key,data);}catch(e){state.mediaCache.delete(key);throw e;}}else data=await data;
    items=(data.items||[]).filter(C.safeMedia).filter(x=>x.preview&&!(s.excludedMedia||[]).includes(String(x.id)+':'+x.type)).slice(0,8);note('search',provider+' '+type+' '+orientation+': '+items.length);
   }catch(e){check();note('search-failed',provider+': '+e.message);d.error=e.message;}
   if(!items.length){d.status='no-results';s.productionMediaReview={status:d.status,note:'لم يرجع البحث مواد مناسبة؛ المشهد محفوظ دون استبدال.'};return;}
   pending.push({i,s,query,items});d.status='review';
  }catch(error){check();d.status='failed';d.error=error.message;s.productionMediaReview={status:'failed',note:error.message};}finally{d.elapsedMs=Date.now()-begin;}
 }
 let cursor=0;const workers=await Promise.allSettled(Array.from({length:Math.min(3,slides.length)},async()=>{while(cursor<slides.length)await prepare(cursor++);}));const rejected=workers.find(x=>x.status==='rejected');if(rejected)throw rejected.reason;
 let accepted=new Map();try{if(pending.length)accepted=await reviewCandidates(pending);for(const [i,error] of accepted.failedScenes||[]){diagnostics[i].status='review-failed';diagnostics[i].stages.push({stage:'review-failed',detail:error,elapsedMs:Date.now()-started});slides[i].productionMediaReview={status:'review-failed',note:error};}}catch(e){check();for(const row of pending){diagnostics[row.i].status='review-failed';diagnostics[row.i].stages.push({stage:'review-failed',detail:e.message,elapsedMs:Date.now()-started});row.s.productionMediaReview={status:'review-failed',note:e.message};}}
 async function attachReviewed(row){
  check();if(!accepted.has(row.i))return;const s=row.s,d=diagnostics[row.i],reviewed=(accepted.get(row.i)||[]).filter(x=>!used.has(String(x.id)+':'+x.type)),items=reviewed.filter(x=>!window.StudioGeography||window.StudioGeography.check(s,{...x,illustrative:x.review.intent==='illustrative',editorialReview:x.review}).allowed);
  const held=reviewed.filter(x=>!items.includes(x));if(held.length){candidates.push({i:row.i,s,query:row.query,items:held});d.status='location-review';s.productionMediaReview={status:'location-review',note:'المشهد يحتاج توثيق المكان أو الواقعة؛ المرشحات محفوظة للمراجعة، وليست دليلاً على الحدث.'};}
  let added=0;const wanted=Math.min(3,Math.max(1,Math.ceil((Number(s.duration)||4)/4)));
  for(const item of items)try{
   const id=String(item.id)+':'+item.type;if(used.has(id))continue;used.add(id);const meta={url:item.mediaUrl,preview:item.preview,kind:item.type==='video'?'video':'image',credit:item.creator+' / '+(item.provider||'Pexels'),sourceUrl:item.pageUrl,licenseUrl:item.licenseUrl||(item.provider==='Commons'?'https://commons.wikimedia.org/wiki/Commons:Public_domain':'https://www.pexels.com/license/'),licenseCheckedAt:new Date().toISOString(),providerId:id,generated:false,local:false,trimStart:0,maxSeconds:6,editorialReview:item.review,illustrative:item.review.intent==='illustrative',locationEvidence:item.locationEvidence,referenceEvidence:item.referenceEvidence,requiresAttribution:Boolean(item.requiresAttribution)};await checkMediaItem(meta);
   if(window.StudioMediaLibrary?.cacheReviewed&&meta.illustrative)try{
    const record=await window.StudioMediaLibrary.cacheReviewed(meta,{query:s.visualQuery,scene:s,signal:state.abort?.signal});check();
    if(record){const cached=window.StudioMediaLibrary.materialize(record);await checkMediaItem(cached);Object.assign(meta,cached);d.stages.push({stage:'download',detail:'saved locally',elapsedMs:Date.now()-started});}
   }catch(e){check();d.stages.push({stage:'cache-unavailable',detail:e.message,elapsedMs:Date.now()-started});}
   check();used.add(id);delete s.illustration;addSceneMedia(s,meta);added++;d.status='ready';s.productionMediaReview={status:'reviewed',note:meta.referenceEvidence?'استُورد المرجع المحدد وفُحصت مطابقة هويته؛ بيانات الصورة محفوظة مع المصدر.':item.review.intent==='illustrative'?'لقطات توضيحية مرتبطة بالسرد؛ فُحص تحميلها، ولا تثبت مكان الواقعة.':'فُحصت المعاينة ونجح تحميل الملف؛ الملاءمة تخص المعاينة فقط.'};if(added>=wanted)break;
  }catch(e){used.delete(String(item.id)+':'+item.type);check();d.error=e.message;if(!added){d.status='load-failed';s.productionMediaReview={status:'failed',note:e.message};}}
  if(!getSceneMedia(s).length&&!items.length&&!held.length){d.status='rejected';s.productionMediaReview={status:'rejected',note:'لم يعتمد الفحص المرشحات؛ المشهد يحتاج مادة.'};}
 }
 let attachCursor=0;const attached=await Promise.allSettled(Array.from({length:Math.min(3,pending.length)},async()=>{while(attachCursor<pending.length)await attachReviewed(pending[attachCursor++]);}));const attachFailure=attached.find(r=>r.status==='rejected');if(attachFailure)throw attachFailure.reason;

 const reframeRows=slides.map((s,i)=>({s,i})).filter(({s,i})=>!getSceneMedia(s).some(m=>m.loadStatus==='ready')&&window.StudioEditorialAssets?.canReframe(s)&&(diagnostics[i].status==='location-review'||(recoveryRound>=1&&['rejected','no-results','load-failed'].includes(diagnostics[i].status))||recoveryRound===3));
 if(!recovery.reframed&&reframeRows.length){
  const references=slides.flatMap((s,i)=>getSceneMedia(s).filter(m=>m.loadStatus==='ready'&&window.StudioEditorialAssets?.bound(m)).slice(0,1).map(m=>({scene:i+1,title:[s.title,m.referenceEvidence.sourceTitle,m.referenceEvidence.description].join(' ').slice(0,500)})));
  try{
   status('إعادة إخراج المشاهد التوضيحية المتعطلة تلقائياً مع حفظ التعليق…');
   const rows=reframeRows.slice(0,6),response=await json('gemini-studio-preview',{action:'reframe-media',scenes:rows.map(({s,i})=>({scene:i+1,text:[s.title,s.voiceover].join(' ').slice(0,1600),query:String(s.visualQuery||'').slice(0,200)})),references},60000);check();
   if(!Array.isArray(response.scenes)||response.scenes.length!==rows.length)throw Error('خطة البدائل غير مكتملة');
   const plans=rows.flatMap(({s,i})=>{try{const matches=response.scenes.filter(r=>r.scene===i+1);if(matches.length!==1)throw Error('خطة البدائل غير مطابقة');const r=matches[0];if(r.referenceScene){const item=getSceneMedia(slides[r.referenceScene-1]||{}).find(m=>m.loadStatus==='ready'&&window.StudioEditorialAssets.bound(m));if(!item||!mediaKinds(s).includes(item.kind)||r.referenceScene===i+1)throw Error('مرجع بديل غير صالح');return [{s,i,r,item}];}if(!/^[A-Za-z0-9 ,().'-]{3,180}$/.test(r.query||'')||r.query===s.visualQuery)throw Error('وصف البديل غير صالح');const alternative={...s,visualQuery:r.query};if(window.StudioGeography?.requiresOriginal(alternative)||window.StudioEditorialAssets.identityRequired(alternative))throw Error('البديل يعيد طلب توثيق محدد');return [{s,i,r}];}catch(e){diagnostics[i].stages.push({stage:'reframe-failed',detail:e.message,elapsedMs:Date.now()-started});return [];}});
   if(!plans.length)throw Error('لم يرجع إعادة الإخراج بدائل صالحة؛ المواد محفوظة.');
   const indices=new Set();for(const {s,i,r,item} of plans){s.editorialReframe={originalQuery:s.visualQuery,query:r.query,referenceScene:r.referenceScene||0,fallbackReferenceScene:Number.isInteger(r.fallbackReferenceScene)&&references.some(x=>x.scene===r.fallbackReferenceScene)&&r.fallbackReferenceScene!==i+1?r.fallbackReferenceScene:0,reason:String(r.reason||'').slice(0,300)};diagnostics[i].stages.push({stage:'reframe',detail:item?'reuse-reference:'+r.referenceScene:r.query,elapsedMs:Date.now()-started});if(item){addSceneMedia(s,{...item,reusedReference:true});diagnostics[i].status='ready';s.productionMediaReview={status:'reference-detail',note:'تفصيل من المرجع الأصلي مع بيان مكان حفظه؛ ليس تصويراً جديداً للمتحف أو الشخصية.'};}else{s.visualQuery=r.query;s.visualQueryOverride=true;indices.add(i);}}
   // Also preserve original recovery eligibility for non-reframed missing scenes.
   for(let i=0;i<slides.length;i++)if(needsMedia(slides[i])&&!getSceneMedia(slides[i]).some(m=>m.loadStatus==='ready')&&diagnostics[i].status!=='location-review'&&!window.StudioEditorialAssets?.identityRequired(slides[i]))indices.add(i);
   if(indices.size)return mediaFor(slides,video,0,{indices,candidates:candidates.filter(c=>!plans.some(p=>p.i===c.i)),diagnostics,started,reframed:true,phaseStarted:Date.now()});
  }catch(e){check();for(const {i} of reframeRows)diagnostics[i].stages.push({stage:'reframe-failed',detail:e.message,elapsedMs:Date.now()-started});}
 }
 // Try every applicable source/type before asking the editor. Reuse completed scenes.
 if(recoveryRound<3&&Date.now()-(recovery.phaseStarted||started)<(recovery.reframed?60000:150000)){
  const indices=new Set();
  for(let i=0;i<slides.length;i++){
   const s=slides[i];if(!needsMedia(s)||getSceneMedia(s).some(m=>m.loadStatus==='ready'))continue;
   // A held specific event needs evidence, not relabelling or another stock query.
   if(['location-review','reference-required'].includes(diagnostics[i].status)||window.StudioEditorialAssets?.identityRequired(s))continue;
   const query=accepted.retryQueries?.get(i);
   if(!recoveryRound&&query&&!window.StudioGeography?.requiresOriginal(s)&&query.trim().toLowerCase()!==visualSearchQuery(s).trim().toLowerCase()){
    s.searchRecovery={originalQuery:s.visualQuery||'',query,attempts:1};s.visualQuery=query;s.visualQueryOverride=true;
   }
   if(recoveryRound===2&&!mediaKinds(s).includes('image'))continue;
   indices.add(i);
  }
  if(indices.size){status('إكمال البحث تلقائياً للمشاهد المتعطلة؛ المواد السليمة والصوت محفوظة.');return mediaFor(slides,video,recoveryRound+1,{...recovery,indices,candidates,diagnostics,started});}
 }
 // A model-selected, already verified original may cover the narrative if its neutral detail search failed.
 for(let i=0;i<slides.length;i++){const s=slides[i],ref=s.editorialReframe?.fallbackReferenceScene;if(!ref||!window.StudioEditorialAssets?.canReframe(s)||getSceneMedia(s).some(m=>m.loadStatus==='ready'))continue;const item=getSceneMedia(slides[ref-1]||{}).find(m=>m.loadStatus==='ready'&&window.StudioEditorialAssets.bound(m));if(!item||!mediaKinds(s).includes(item.kind))continue;s.editorialReframe.referenceScene=ref;addSceneMedia(s,{...item,reusedReference:true});diagnostics[i].status='ready';diagnostics[i].stages.push({stage:'reference-fallback',detail:String(ref),elapsedMs:Date.now()-started});s.productionMediaReview={status:'reference-detail',note:'عرض تفصيل من المرجع الأصلي المرتبط بالمعلومة بعد تعذر اللقطة التوضيحية؛ ليس تصويراً للشخصية التاريخية.'};}
 window.StudioMediaLibrary?.candidates(candidates.sort((a,b)=>a.i-b.i));
 const missing=missingVisuals(slides).length,clips=slides.filter(s=>getSceneMedia(s).some(m=>m.kind==='video')).length,photos=slides.filter(s=>getSceneMedia(s).some(m=>m.kind==='image')).length;
 state.mediaElapsedMs=Date.now()-started;updateTikTokInputs();renderCanvas();productionReport();status(`مشاهد بفيديو: ${clips}، بصور: ${photos}، تحتاج وسائط: ${missing}.`+(candidates.length?' افتح مكتبة المواد لمراجعة المرشحات وحفظها مرة واحدة.':''),missing?'info':'success');return {clips,photos,missing};
}
async function decodedTts(text,targetSeconds=0){
 const voice=$('ai-tts-voice')?.value||'Charon',style=narrationStyle(),pronunciation=window.StudioSpeech?.signature()||'',key=targetSeconds+'|'+voice+'|'+style+'|'+pronunciation+'|'+text;
 if(state.audioCache.has(key))return state.audioCache.get(key);check();
 const chunks=voice==='heygen:fouad'?[text]:C.narrationChunks(text,220),ctx=new AudioContext();
 try{
  const parts=[];
  // Long documents use short, ordered requests to avoid provider timeouts.
  // Commit only after every chunk is decoded. Completed chunks survive retries on this page.
  for(let i=0;i<chunks.length;i++){
   check();const chunkKey='tts-part|'+voice+'|'+style+'|'+pronunciation+'|'+chunks[i];let part=state.audioCache.get(chunkKey);
   if(!part){status('توليد التعليق بنفس الصوت — الجزء '+(i+1)+'/'+chunks.length+'…');
    const hint=chunks.length===1&&targetSeconds?' اقرأ النص كاملاً بإيقاع طبيعي في مدة تقارب '+targetSeconds+' ثانية دون تكرار أو حذف كلمات أو سكتات طويلة، ولا تقرأ تعليمات الأداء.':' اقرأ هذه الفقرة كاملة بنفس الصوت والإيقاع الوثائقي الطبيعي، دون إضافة مقدمة أو خاتمة، ودون تكرار أو حذف أو اختصار.';
    const d=await requestNarrationTts(chunks[i],hint);check();
    const blob=(d.mimeType||'').toLowerCase().includes('l16')?pcm16ToWavBlob(d.audio,24000):new Blob([Uint8Array.from(atob(d.audio),x=>x.charCodeAt(0))],{type:d.mimeType||'audio/wav'});
    part={blob,buffer:await ctx.decodeAudioData(await blob.arrayBuffer())};if(!(part.buffer.duration>0))throw Error('جزء صوتي فارغ؛ الأجزاء المكتملة محفوظة.');if(C.words(chunks[i])>40&&part.buffer.duration<C.words(chunks[i])/5)throw Error('التسجيل أقصر بصورة غير طبيعية من النص؛ لم يُعتمد صوت قد يكون ناقصاً. النص والأجزاء السابقة محفوظة.');state.audioCache.set(chunkKey,part);
   }
   parts.push(part);
  }
  check();if(parts.length===1){state.audioCache.set(key,parts[0]);return parts[0];}const gap=Math.round(ctx.sampleRate*.16),frames=parts.reduce((n,p)=>n+p.buffer.length,0)+gap*Math.max(0,parts.length-1),buffer=ctx.createBuffer(1,frames,ctx.sampleRate);let offset=0;
  parts.forEach((part,i)=>{buffer.getChannelData(0).set(part.buffer.getChannelData(0),offset);offset+=part.buffer.length+(i<parts.length-1?gap:0);});
  const result={buffer,blob:pcmWav(buffer)};state.audioCache.set(key,result);return result;
 }finally{await ctx.close();}
}

function pcmWav(buffer){const n=buffer.length,a=new ArrayBuffer(44+n*2),v=new DataView(a);const str=(o,s)=>{for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i));};str(0,'RIFF');v.setUint32(4,36+n*2,true);str(8,'WAVE');str(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,buffer.sampleRate,true);v.setUint32(28,buffer.sampleRate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);str(36,'data');v.setUint32(40,n*2,true);const x=buffer.getChannelData(0);for(let i=0;i<n;i++)v.setInt16(44+i*2,Math.round(Math.max(-1,Math.min(1,x[i]))*(x[i]<0?32768:32767)),true);return new Blob([a],{type:'audio/wav'});}
async function fitScript(slides,target,ratio=1){
 const count=slides.reduce((n,s)=>n+C.words(s.voiceover),0),budget=Math.max(slides.length,Math.floor(ratio!==1?count*ratio:target*2.05));const expand=ratio>1;if(!expand&&count<=budget)return false;
 const response=await json('gemini-studio-preview',{action:'fit-narration',wordBudget:budget,command:`${expand?'أعد صياغة التعليق الصوتي بتفصيل المعلومات الموجودة في المادة الأصلية فقط، دون تكرار أو حشو، إلى مجموع بين '+Math.max(count+1,Math.floor(budget*.98))+' و '+budget+' كلمة':'اختصر التعليق الصوتي فقط إلى مجموع لا يتجاوز '+budget+' كلمة'} لقراءة إخبارية هادئة في ${target} ثانية. نفس عدد المشاهد وترتيبها، وكل رقم في مشهده، دون حذف المعلومة الأساسية أو اختراع معلومات. لا تغيّر الوسائط. أرجع voiceover لكل مشهد. اكتب نحو ${Math.ceil(budget/slides.length)} كلمة لكل مشهد؛ وزّع تفصيل المصدر على المشاهد دون تكرار.`,currentContent:{sourceMaterial:source(),slides}});
 const out=response.slides;if(!Array.isArray(out)||out.length!==slides.length)throw Error('الاختصار لم يحافظ على المشاهد؛ النص الأصلي محفوظ.');const texts=out.map(x=>String(x.voiceover||'').trim());
 if(texts.some((t,i)=>!t||JSON.stringify(C.numbers(t))!==JSON.stringify(C.numbers(slides[i].voiceover))))throw Error('ضبط السرد غيّر الأرقام أو أعاد فقرة فارغة؛ النص الأصلي محفوظ.');const revisedCount=texts.reduce((n,t)=>n+C.words(t),0);if(revisedCount>Math.ceil(budget*(expand?1.2:1.35))||(expand?revisedCount<=count:revisedCount>=count)||(!expand&&revisedCount<Math.floor(budget*.70)))throw Error(`صياغة الخدمة أعادت ${revisedCount} كلمة بدل نحو ${budget}؛ النص الأصلي محفوظ.`);texts.forEach((t,i)=>slides[i].voiceover=t);return true;
}
async function alignNarration(entry,texts){
 if(entry.alignment)return entry.alignment;if(entry.buffer.duration>180)throw Error('محاذاة Gemini المباشرة تدعم حتى 180 ثانية؛ استخدم الوقفات أو ضبط الحدود.');
 const offline=new OfflineAudioContext(1,Math.ceil(entry.buffer.duration*8000),8000),node=offline.createBufferSource();node.buffer=entry.buffer;node.connect(offline.destination);node.start();const blob=pcmWav(await offline.startRendering()),bytes=new Uint8Array(await blob.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
 const answer=await json('gemini-studio-preview',{action:'align',scenes:texts,duration:entry.buffer.duration,audio:{mimeType:'audio/wav',data:btoa(binary)}});if(!answer.complete)throw Error('لم تؤكد الخدمة اكتمال الفقرات');entry.alignment=C.alignedDurations(answer.segments,texts.length,entry.buffer.duration);return entry.alignment;
}
function timingControls(){
 const panel=$('production-timing');if(!panel)return;panel.replaceChildren();const durations=window.aiSceneDurations||[];let end=0;durations.slice(0,-1).forEach((d,i)=>{end+=d;const label=document.createElement('label');label.textContent=`نهاية المشهد ${i+1} (ثانية) `;const input=document.createElement('input');input.type='number';input.step='.05';input.min='.25';input.max=String(window.aiVoiceoverDuration-.25);input.value=end.toFixed(2);input.id='scene-end-'+i;input.className='bg-navy border rounded p-1 w-24';label.appendChild(input);panel.appendChild(label);});
}
function applyTiming(){const slides=topics[activeTikTokTopic]?.slides||[],segments=slides.map((s,i)=>({scene:i+1,start:i?Number($('scene-end-'+(i-1)).value):0}));const ds=C.alignedDurations(segments,slides.length,window.aiVoiceoverDuration);invalidatePreview();window.aiSceneDurations=ds;window.aiTimelineApproximate=false;window.aiAlignmentMethod='manual';slides.forEach((s,i)=>s.duration=ds[i]);updateTikTokInputs();productionReport();status('حُفظت حدود المشاهد التي حددتها؛ أنشئ معاينة جديدة.','success');}
function boundedOutroSeconds(actual,target,enabled){const gap=target-actual;return enabled&&Number.isFinite(gap)&&gap>.05&&gap<=3&&gap<=target*.1?gap:0;}
function withMusicalEnding(entry,seconds){
 if(!(seconds>0))return entry;const input=entry.buffer,frames=Math.ceil((input.duration+seconds)*input.sampleRate),offline=new OfflineAudioContext(input.numberOfChannels,frames,input.sampleRate),buffer=offline.createBuffer(input.numberOfChannels,frames,input.sampleRate);
 for(let ch=0;ch<input.numberOfChannels;ch++)buffer.getChannelData(ch).set(input.getChannelData(ch));
 return {...entry,buffer,blob:pcmWav(buffer)};
}
async function narration(slides,target){
 if(!slides.length)throw Error('لا توجد مشاهد للتعليق.');if(slides.some(s=>!String(s.voiceover||'').trim()))throw Error('تعليق أحد المشاهد فارغ؛ أكمله قبل تجهيز الصوت.');
 invalidatePreview();const staged=JSON.parse(JSON.stringify(slides)),preserve=window.StudioSpeech?.preserveText()===true,fit=$('video-sync-mode')?.value==='fit-audio'&&!preserve;if(preserve&&$('video-sync-mode'))$('video-sync-mode').value='extend-visuals';staged.forEach(s=>delete s.narrationSeconds);let shortened=false,fitNote='';
 const initialWords=staged.reduce((n,s)=>n+C.words(s.voiceover),0);if(fit&&initialWords>Math.ceil(target*2.25)){status('محاولة تقريب النص للمدة قبل قياس الصوت…');try{shortened=await fitScript(staged,target,target*2.0/initialWords);}catch(e){check();fitNote='لم يُعتمد الضبط المبدئي؛ يجري قياس قراءة النص الأصلي كاملاً.';}}
 let texts=staged.map(s=>String(s.voiceover).trim());status('توليد التعليق كاملاً بقراءة واحدة وصوت واحد…');let entry=await decodedTts(texts.join('\n\n'),fit?target:0);check();
 const tolerance=Math.max(1,target*.03);if(Math.abs(entry.buffer.duration-target)<=tolerance)fitNote='';
 for(let attempt=0;fit&&attempt<2&&Math.abs(entry.buffer.duration-target)>tolerance&&!boundedOutroSeconds(entry.buffer.duration,target,Boolean(topics[activeTikTokTopic]?.productionContract));attempt++){
  try{const candidate=JSON.parse(JSON.stringify(staged)),ratio=Math.max(.35,Math.min(2,target/entry.buffer.duration));status(`ضبط السرد بحسب الصوت المقاس — محاولة ${attempt+1}/2…`);
   if(!await fitScript(candidate,target,ratio))break;const nextTexts=candidate.map(s=>String(s.voiceover).trim()),nextEntry=await decodedTts(nextTexts.join('\n\n'),fit?target:0);
   if(Math.abs(nextEntry.buffer.duration-target)>=Math.abs(entry.buffer.duration-target)){fitNote='لم تحسّن القراءة البديلة المدة؛ حُفظت القراءة الأقرب.';break;}
   candidate.forEach((s,i)=>staged[i].voiceover=s.voiceover);texts=nextTexts;entry=nextEntry;shortened=true;fitNote='';
  }catch(e){check();fitNote=e.message;if(!/صياغة الخدمة أعادت/.test(e.message))break;}
 }
 if(fit&&Math.abs(entry.buffer.duration-target)>tolerance&&!fitNote)fitNote='انتهت محاولتا الضبط؛ المدة الأقرب محفوظة دون قطع أو تسريع.';
 let duration=entry.buffer.duration;if(!Number.isFinite(duration)||duration<=0)throw Error('لم ينتج تعليق صوتي صالح.');let sceneDurations,method='pauses';
 try{if(duration>120){status('توزيع التقرير الطويل محلياً بحسب الوقفات؛ التوقيت تقديري وقابل للتعديل…');sceneDurations=await detectNarrationSceneDurations(entry.blob,texts,duration);}else{status('مطابقة فقرات التعليق مع بدايات المشاهد عبر Gemini…');sceneDurations=await alignNarration(entry,texts);method='gemini-audio';}}catch(e){check();if(/alignment_incomplete|لم تؤكد الخدمة اكتمال الفقرات/.test(e.message))throw Error('تعذر تأكيد وجود جميع فقرات التعليق في الصوت؛ الصوت السابق محفوظ. أعد توليد التعليق قبل المعاينة.');status('المحاذاة الذكية غير متاحة؛ يجري استخدام الوقفات مع إتاحة ضبط الحدود.','info');sceneDurations=await detectNarrationSceneDurations(entry.blob,texts,duration);}
 check();if(sceneDurations.length!==slides.length||sceneDurations.some(d=>!Number.isFinite(d)||d<=0)||Math.abs(sceneDurations.reduce((a,b)=>a+b,0)-duration)>.05)throw Error('تعذر توزيع المشاهد؛ الصوت والنص السابقان محفوظان.');
 const outro=boundedOutroSeconds(duration,target,fit&&Boolean(topics[activeTikTokTopic]?.productionContract));
 if(outro){const last=staged.length-1;staged[last].narrationSeconds=sceneDurations[last];const speechSeconds=duration;entry=withMusicalEnding(entry,outro);duration=entry.buffer.duration;sceneDurations[last]+=duration-speechSeconds;fitNote='خاتمة موسيقية '+(duration-speechSeconds).toFixed(2)+' ثانية فوق آخر لقطة؛ التعليق محفوظ دون تغيير سرعته.';}
 invalidateGeneratedVoiceover();window.aiVoiceoverBlob=entry.blob;window.aiVoiceoverUrl=URL.createObjectURL(entry.blob);window.aiVoiceoverDuration=duration;window.aiSceneDurations=sceneDurations;window.aiTimelineApproximate=true;window.aiAlignmentMethod=method;window.aiNarrationText=texts.join('\n\n');window.aiScriptFitNote=fitNote;window.aiSpeechSignature=JSON.stringify([$('ai-tts-voice')?.value,narrationStyle(),window.StudioSpeech?.signature()||'']);
 staged.forEach((s,i)=>{slides[i].voiceover=s.voiceover;slides[i].duration=sceneDurations[i];if(s.narrationSeconds)slides[i].narrationSeconds=s.narrationSeconds;else delete slides[i].narrationSeconds;});$('ai-tts-preview').src=window.aiVoiceoverUrl;$('ai-tts-preview').classList.remove('hidden');window.activeVoiceSource='gemini';$('active-voice-source').textContent=$('ai-tts-voice')?.value==='heygen:fouad'?'المصدر: فؤاد — HeyGen':'المصدر: Gemini — تعليق بصوت واحد';updateTikTokInputs();timingControls();productionReport();status(`الصوت ${duration.toFixed(1)} ثانية؛ المطلوب ${target}. ${shortened?'ضُبط السرد مع حفظ المصدر والأرقام. ':''}${fitNote?(fitNote.startsWith('خاتمة موسيقية')?'أضيفت خاتمة موسيقية قصيرة. ':'تعذر اعتماد ضبط إضافي للسرد. '):''}التوقيت ${method==='gemini-audio'?'من تحليل الصوت':'تقديري بحسب الوقفات'}؛ راجع المعاينة.`, 'success');
}

async function busy(fn){if(state.busy)return;state.busy=true;state.abort=new AbortController();$('production-cancel').disabled=false;try{await fn();}catch(e){await saveCheckpoint('interrupted');status(e.message||String(e),'error');productionReport({error:e.message||String(e)});}finally{state.busy=false;state.abort=null;state.replaceFromSource=false;$('production-cancel').disabled=true;}}
async function ensureVideoScenes(){
 if(topics[activeTikTokTopic]?.slides?.length)return false;
 const material=source();
 if(!material)throw Error('ألصق مادة التقرير في المادة الأصلية أو موزع السكريبت أولاً، ثم أنشئ المعاينة.');
 const input=$('ai-command-input'),previous=input.value;
 const command='حوّل المادة الأصلية إلى فيديو تقرير عربي من '+requestedVideoSeconds()+' ثانية. أنشئ مشاهد فعلية متتابعة مع voiceover لكل مشهد وعنوان قصير وvisualQuery مناسب. اعتمد المادة المرفقة ولا تخترع معلومات. لا تقرأ تعليمات الإنتاج ضمن التعليق.';
 state.replaceFromSource=true;
 status('تحويل المادة المدخلة إلى مشاهد قبل تجهيز المعاينة…');
 input.value=command;
 try{await originalCommand();check();}finally{input.value=previous;state.replaceFromSource=false;}
 const slides=topics[activeTikTokTopic]?.slides||[];
 if(!slides.length){const reason=$('ai-status-text')?.textContent||$('ai-status')?.textContent||'';throw Error('تعذر تحويل المادة إلى مشاهد. '+reason);}
 invalidateGeneratedVoiceover();
 state.checkpointId=null;
 await saveCheckpoint('plan');
 updateTikTokInputs();renderCanvas();
 return true;
}
async function produce(){
 window.StudioFouad?.assertReady();
 await ensureVideoScenes();
 invalidatePreview();const slides=topics[activeTikTokTopic]?.slides||[];if(!slides.length)throw Error('لا توجد مشاهد.');
 // Establish the real visual base before spending TTS quota or fitting narration repeatedly.
 let media;try{media=await mediaFor(slides,true);}catch(e){await saveCheckpoint('media-interrupted');throw e;}await saveCheckpoint(media.missing?'media-partial':'media');productionReport();
 if(media.missing){status('المشاهد محفوظة؛ '+media.missing+' مشاهد ناقصة ستظهر كمساحات قابلة للاستبدال في المعاينة.','info');if(!window.StudioEditorMedia?.enabled)return;}
 const baseline=reportBaselineError(slides);if(baseline)return status(baseline,'info');
 if(getActiveVoiceover()?.source==='human')status('التسجيل البشري محفوظ؛ سيُفحص طوله عند التصدير.','info');
 else if(!(getActiveVoiceover()&&window.aiSpeechSignature===JSON.stringify([$('ai-tts-voice')?.value,narrationStyle(),window.StudioSpeech?.signature()||''])&&window.aiNarrationText===slides.map(s=>String(s.voiceover||'').trim()).join('\n\n')&&($('video-sync-mode')?.value!=='fit-audio'||Math.abs(Number(getActiveVoiceover().duration)-requestedVideoSeconds())<=Math.max(1,requestedVideoSeconds()*.03))))await narration(slides,requestedVideoSeconds());
 await saveCheckpoint('voice');productionReport();if($('video-sync-mode')?.value==='fit-audio'&&Math.abs(Number(getActiveVoiceover()?.duration||0)-requestedVideoSeconds())>Math.max(1,requestedVideoSeconds()*.03))return status('الوسائط والصوت محفوظة؛ مدة التعليق لا تطابق المدة المطلوبة. راجع تقرير المدة قبل التصدير.','info');status(`تجهيز الإنتاج مكتمل؛ صوت ${Number(getActiveVoiceover()?.duration||0).toFixed(1)} ثانية من مدة ${requestedVideoSeconds()} ثانية. راجع الوسائط والصوت ثم صدّر الفيديو.`,'success');
}

function applyCreativeCommand(command){
 const request=window.StudioMotion?.parseCreativeCommand(command);if(!request)return false;
 const slides=topics[activeTikTokTopic]?.slides||[],s=slides[request.sceneIndex];
 if(!Number.isInteger(request.sceneIndex)||!s)throw Error('رقم المشهد غير موجود؛ لم يُغير العمل.');
 if(request.creative&&!window.StudioMotion.creativePlan({...s,creative:request.creative}))throw Error('بيانات القالب غير صالحة أو الاقتباس غير موجود في التعليق؛ لم يُغير العمل.');
 invalidatePreview();if(request.creative)s.creative=request.creative;else delete s.creative;
 productionReport();status('طُبّق الأمر الإبداعي على المشهد '+(request.sceneIndex+1)+'؛ الصوت والوسائط محفوظة. أنشئ معاينة جديدة.','success');return true;
}

runGeminiStudioCommand=async function(){await busy(async()=>{invalidatePreview();const command=$('ai-command-input').value;if(window.StudioEditorMedia?.previewCommand(command)&&String(command).trim().length<120&&!/حوّل|حول|أنشئ تقرير|انشئ تقرير|سوي تقرير|اصنع|المادة التالية/.test(command)){if(!getActiveVoiceover())await produce();await render();return;}if(applySoundCommand(command)||applyCinemaCommand(command)||applyCreativeCommand(command))return;const commandDuration=C.requestedDuration(command);if(commandDuration!==null){$('video-total-duration').value=String(commandDuration);$('video-sync-mode').value='fit-audio';}state.replaceFromSource=Boolean(source()&&/حوّل|حول|أنشئ|انشئ|سوي|اصنع|convert|create/i.test(command));$('production-orientation').value=C.output(command);$('ai-command-input').value=command+(commandDuration!==null?'\nقيد إنتاج ملزم: مدة '+commandDuration+' ثانية لكل الفيديو، ومجموع التعليق لجميع المشاهد نحو '+Math.floor(commandDuration*2)+' كلمة فقط، لا لكل مشهد. النص الظاهر قصير. لا تحول تعليمات الإخراج إلى تعليق.':'')+(/فيديو|ريلز|ريل|تقرير|مونتاج|video|reel/i.test(command)?'\nخطة المونتاج: وزّع السرد إلى أفكار بصرية متتابعة: افتتاح يجذب، سياق، تفاصيل ملموسة، أثر، ثم خلاصة. كل مشهد يصف فعلاً أو مكاناً أو تفصيلاً قابلاً للتصوير مرتبطاً مباشرة بتعليقه. visualQuery وصف بحث إنجليزي محدد، وليس عنوان التقرير ولا كلمات infographic أو abstract. تنوّع بين لقطة عامة وتفصيل قريب وفعل بشري عندما يناسب الموضوع. لا تخترع وثيقة أو دليلاً أو وجهاً لشخص. اجعل الجرافيك فوق المادة الفعلية، ولا تحول كل فكرة إلى بطاقة بيانات. لا تكرر الفكرة بين المشاهد. حافظ على الهوية الحالية.':'');try{await originalCommand();}finally{$('ai-command-input').value=command;}check();if($('ai-status-dot')?.textContent==='خطأ'||$('ai-status-dot')?.classList.contains('bg-red-500'))return;if(['video','reel','story','tiktok'].includes(activeGeneratedOutputType)){const topic=topics[activeTikTokTopic];applyReportBaseline(topic,command);const preservedCinema=new Map(topic.slides.filter(s=>window.StudioCinema?.settings(s)).map(s=>[s,{...s.cinema}]));topic.soundscape=window.StudioSoundscape.fromCommand(command);window.StudioSoundscape.applyVisuals(topic.slides,topic.soundscape);applyBroadcastDirection(topic,command,preservedCinema);syncSoundControls();}window.StudioDesignPack?.sync(topics[activeTikTokTopic]?.slides?.[0]);syncSoundControls();if($('production-typography'))$('production-typography').value=topics[activeTikTokTopic]?.slides?.[0]?.typography==='kinetic'?'kinetic':'standard';invalidateGeneratedVoiceover();const label=command.match(/بشارة\s+(إرشادات|ارشادات|تقرير|خبر|عاجل|تحقيق)/)?.[1];if(label){for(const slide of topics[activeTopic]?.slides||[])slide.badge=label;renderCanvas();}window.StudioGeography?.apply(topics[activeTikTokTopic]?.slides||[],source()+' '+command);if(!$('production-auto').checked)return;
 if($('ai-status-dot')?.classList.contains('bg-red-500'))return;const video=['video','reel','story','tiktok'].includes(activeGeneratedOutputType);if(video){state.checkpointId=null;await saveCheckpoint('plan');await produce();}else{await mediaFor(topics[activeTopic]?.slides||[],false);if(activeGeneratedOutputType==='post')await populatePost(topics[activeTopic]);}});};
async function populatePost(topic){const s=topic?.slides?.[0];if(!s)return;$('news-body').value=source()||topic.slides.map(s=>s.subtitle||s.caption||'').join('\n');$('news-headline').value=s.title||topic.title||'';$('news-summary').value=s.subtitle||s.caption||'';const label=String(s.badge||'')+' '+$('ai-command-input').value;$('news-badge').value=/تحقيق/.test(label)?'تحقيق':/تقرير/.test(label)?'تقرير':/عاجل/.test(label)?'عاجل':/نصيح|نصائح|إرشاد|ارشاد|شرح/.test(label)?'بلا شارة':'خبر';const m=getSceneMedia(s).find(x=>x.kind!=='video');newsImg=null;$('news-credit').value='';if(m){const im=new Image();im.crossOrigin='anonymous';await new Promise((resolve,reject)=>{im.onload=()=>{newsImg=im;$('news-credit').value=(m.illustrative?'صورة توضيحية · ':'')+(m.credit||'');resolve();};im.onerror=()=>reject(Error('تعذر تحميل صورة البوست؛ لم يُستخدم بديل قديم.'));im.src=m.url;});}switchTab('news');newsCaptionDirty=false;newsInput();}
generateAIVoiceover=async()=>busy(()=>narration(topics[activeTikTokTopic]?.slides||[],requestedVideoSeconds()));
async function primeVideo(asset){const v=asset.element;v.muted=true;v.loop=true;v.currentTime=Math.min(Math.max(0,Number(asset.meta.trimStart)||0),Math.max(0,v.duration-.1));await v.play();await new Promise(resolve=>{let done=false;const finish=()=>{if(!done){done=true;resolve();}};setTimeout(finish,1000);if(v.requestVideoFrameCallback)v.requestVideoFrameCallback(finish);else setTimeout(finish,80);});v.pause();}
async function drawAssets(slides,result){for(const s of slides){check();const items=getSceneMedia(s).slice(),out=[];result.push(out);for(const item of items){let asset;try{asset=await loadExportMedia(item,window.StudioEditorMedia?.enabled?{timeoutMs:item.local?15000:20000,attempts:item.local?1:2}:undefined);asset.meta=item;if(asset.kind==='video'){await primeVideo(asset);asset.element.loop=false;}item.loadStatus='ready';out.push(asset);}catch(e){if(asset?.kind==='video'){asset.element.pause();asset.element.removeAttribute('src');asset.element.load();}item.loadStatus='failed';item.loadError=e.message;if(!window.StudioEditorMedia?.enabled)throw e;}}}window.StudioEditorMedia?.refresh();return result;}
function cover(ctx,im,W,H){const w=im.videoWidth||im.naturalWidth||im.width,h=im.videoHeight||im.naturalHeight||im.height;if(!w||!h)return;const z=Math.max(W/w,H/h);ctx.drawImage(im,(W-w*z)/2,(H-h*z)/2,w*z,h*z);}
function wrap(ctx,text,max){const lines=[];let line='';for(const word of String(text||'').split(/\s+/)){const t=line?line+' '+word:word;if(ctx.measureText(t).width>max&&line){lines.push(line);line=word;}else line=t;}if(line)lines.push(line);return lines;}
function paint(ctx,slide,asset,W,H,localTime,sceneDuration){if(asset?.failed)asset=null;if(slide.newsroom&&window.StudioNewsroom?.draw(ctx,slide,asset,W,H,localTime||0))return;ctx.fillStyle='#071220';ctx.fillRect(0,0,W,H);if(asset){if(asset.meta?.referenceEvidence&&!asset.meta?.reusedReference){const im=asset.element,w=im.naturalWidth||im.width,h=im.naturalHeight||im.height,z=Math.min(W*.84/w,H*.76/h);ctx.drawImage(im,(W-w*z)/2,H*.1,w*z,h*z);}else if(!window.StudioCinema?.drawMedia(ctx,asset.element,slide,W,H,localTime,sceneDuration))cover(ctx,asset.element,W,H);window.StudioCinema?.drawFinish(ctx,slide,W,H,localTime);}else{const g=ctx.createLinearGradient(0,0,W,H);g.addColorStop(0,'#071220');g.addColorStop(1,'#102a46');ctx.fillStyle=g;ctx.fillRect(0,0,W,H);}
 const broadcast=asset&&slide.broadcast?.version===1;const fade=ctx.createLinearGradient(0,broadcast?H*.68:H*.4,0,H);fade.addColorStop(0,broadcast?'rgba(0,0,0,0)':'rgba(0,0,0,.35)');fade.addColorStop(.3,broadcast?'rgba(3,10,20,.12)':'rgba(3,10,20,.68)');fade.addColorStop(1,broadcast?'rgba(3,10,20,.7)':'rgba(3,10,20,.95)');ctx.fillStyle=fade;ctx.fillRect(0,0,W,H);const M=W*.055;if(!asset&&slide.illustration)window.StudioIllustration?.draw(ctx,slide,W,H,localTime||0);ctx.direction='rtl';ctx.textAlign='right';if(newsLogoImg||state.brandLogo){const logo=newsLogoImg||state.brandLogo,h=W*.065,w=logo.width/logo.height*h;ctx.drawImage(logo,W-M-w,M,w,h);}else{
 const radius=W*.022,cx=W-M-radius,cy=M+radius;ctx.fillStyle='#E31217';ctx.beginPath();ctx.arc(cx,cy,radius,0,Math.PI*2);ctx.fill();ctx.fillStyle='#fff';ctx.textAlign='center';ctx.font=`900 ${Math.round(radius*1.6)}px Cairo, Arial`;ctx.fillText('.',cx,cy+radius*.6);
 ctx.textAlign='right';ctx.font=`900 ${Math.round(W*.035)}px Cairo, Arial`;const right=W-M-radius*2-W*.013,baseline=cy+W*.011;ctx.fillText('النقطة',right,baseline);const width=ctx.measureText('النقطة').width;ctx.fillStyle='#E31217';ctx.direction='ltr';ctx.fillText('Media',right-width-W*.012,baseline);ctx.direction='rtl';
 }ctx.fillStyle='#fff';
 if(window.StudioMotion&&Number.isFinite(localTime)&&$('production-motion')?.checked!==false){window.StudioMotion.draw(ctx,broadcast&&slide.visualType!=='data'&&!slide.creative?{...slide,subtitle:'',caption:'',points:[]}:slide,{width:W,height:H,time:localTime,duration:slide.narrationSeconds||sceneDuration});}else{
 const details=[slide.subtitle||slide.caption||'',...(Array.isArray(slide.points)?slide.points:[])].filter(Boolean).map(x=>typeof x==='string'?x:String(x.text||x.title||'')).filter(Boolean).flatMap(x=>slide.visualType==='data'?x.split(/\s*[|｜]\s*/):[x]).filter((x,i,a)=>a.indexOf(x)===i&&x!==(slide.title||slide.header));
 const dataScene=slide.visualType==='data',lineHeight=dataScene?1.65:1.5;let size=Math.round(W*(dataScene?.065:.052)),titleLines,detailLines,detailSize;do{ctx.font=`900 ${size}px Cairo, Arial`;titleLines=wrap(ctx,slide.title||slide.header||'',W-2*M);detailSize=Math.max(16,Math.round(size*(dataScene?.82:.65)));ctx.font=`600 ${detailSize}px Tajawal, Arial`;detailLines=details.flatMap(t=>wrap(ctx,t,W-2*M));if(titleLines.length*size*1.35+detailLines.length*detailSize*lineHeight<H*.46)break;size-=1;}while(size>20);
 if(titleLines.length*size*1.35+detailLines.length*detailSize*lineHeight>H*.46)throw Error('تفاصيل المشهد لا تتسع؛ اختصر النص الظاهر قبل المعاينة.');
 let y=H*(dataScene?.32:.46);if(dataScene){ctx.fillStyle='rgba(3,10,20,.82)';ctx.fillRect(M*.65,y-size*1.15,W-M*1.3,titleLines.length*size*1.35+detailLines.length*detailSize*lineHeight+H*.05);ctx.fillStyle='#fff';}ctx.font=`900 ${size}px Cairo, Arial`;titleLines.forEach(l=>{ctx.fillText(l,W-M,y);y+=size*1.35;});y+=H*.02;ctx.font=`600 ${detailSize}px Tajawal, Arial`;detailLines.forEach(l=>{if(slide.visualType==='data'){ctx.fillStyle='rgba(10,33,55,.92)';ctx.fillRect(M,y-detailSize,W-2*M,detailSize*1.45);ctx.fillStyle='#fff';}ctx.fillText(l,W-M,y);y+=detailSize*(slide.visualType==='data'?1.65:1.5);});
 }
 if(asset?.meta?.illustrative&&asset.meta.editorialReview?.intent==='illustrative'){ctx.save();ctx.direction='rtl';ctx.textAlign='left';ctx.font=`700 ${Math.round(Math.min(W,H)*.024)}px Tajawal, Arial`;const label='لقطات توضيحية',w=ctx.measureText(label).width+W*.025,h=Math.min(W,H)*.045;ctx.fillStyle='rgba(7,20,38,.8)';ctx.fillRect(M,H*.075,w,h);ctx.fillStyle='#fff';ctx.fillText(label,M+W*.012,H*.075+h*.72);ctx.restore();}
 if(window.StudioEditorMedia?.enabled&&!asset&&needsMedia(slide)){ctx.save();ctx.fillStyle='rgba(227,18,23,.9)';ctx.fillRect(M,H*.12,W-2*M,H*.055);ctx.font=`700 ${Math.round(Math.min(W,H)*.028)}px Cairo, Arial`;ctx.fillStyle='#fff';ctx.textAlign='center';ctx.fillText('مشهد بلا وسائط — أضف صورة أو فيديو',W/2,H*.157);ctx.restore();}
 if(slide.broadcast?.version===1)drawBroadcastOverlay(ctx,slide,W,H,localTime||0,sceneDuration||1);
 ctx.font=`500 ${Math.round(Math.min(W*.028,H*.045))}px Tajawal, Arial`;ctx.fillStyle='#d1d5db';ctx.font=`700 ${Math.round(W*.022)}px Tajawal, Arial`;ctx.fillText([$('news-handle')?.value||'@ALNUQTAMEDIA',$('news-email')?.value,$('news-site')?.value].filter(Boolean).join(' · '),W-M,H*.98);}
function mediaChanged(){invalidatePreview();updateTikTokInputs();renderCanvas();productionReport();void saveCheckpoint('editor-media');}
function playbackFailed(asset){if(!window.StudioEditorMedia?.enabled)throw Error('تعذر تشغيل الفيديو');asset.failed=true;asset.meta.loadStatus='failed';asset.meta.loadError='تعذر تشغيل الفيديو؛ استبدله من قائمة المشاهد.';window.StudioEditorMedia.refresh();}
function durationResult(measured,audio,target,fit){const finite=Number.isFinite(measured)&&Number.isFinite(audio)&&audio>0;const syncPassed=finite&&Math.abs(measured-audio)<=.5,targetPassed=!fit||(finite&&Number.isFinite(target)&&Math.abs(audio-target)<=Math.max(1,target*.03));return {syncPassed,targetPassed,passed:syncPassed&&targetPassed};}
async function prepareBrandLogo(){if(newsLogoImg||state.brandLogo)return;state.brandLogo=await new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(Error('تعذر تحميل شعار المنصة الأصلي.'));image.src=new URL('public/newsroom-logo.png',document.baseURI).href;});}
async function updateReelCover(){if(!state.previewPassed||state.previewSignature!==projectSignature()||!socialVideo)return;const topic=topics[activeTikTokTopic],slides=topic?.slides||[],ds=state.ffmpegInput?.durations||slides.map(s=>Number(s.duration)||1);let index=slides.findIndex(s=>getSceneMedia(s).some(m=>m.loadStatus==='ready'));if(index<0)index=0;const time=ds.slice(0,index).reduce((a,b)=>a+b,0)+Math.min((ds[index]||1)*.35,2);await window.StudioReelCover?.ready({url:socialVideo.url,duration:socialVideo.duration||state.ffmpegInput?.duration||requestedVideoSeconds(),title:topic?.title||slides[0]?.title||'النقطة ميديا',time,logo:newsLogoImg||state.brandLogo,handle:$('news-handle')?.value||'@ALNUQTAMEDIA',site:$('news-site')?.value||''});}
async function render(){if(!topics[activeTikTokTopic]?.slides?.length){await produce();}invalidatePreview();state.renderedMedia=(topics[activeTikTokTopic]?.slides||[]).map(()=>new Set());state.renderedItems=(topics[activeTikTokTopic]?.slides||[]).map(()=>new Set());
 const slides=topics[activeTikTokTopic]?.slides||[],target=requestedVideoSeconds(),voice=getActiveVoiceover();if(!slides.length)throw Error('لا توجد مشاهد.');for(const s of slides)prepareLocalVisual(s,true);if(!window.StudioEditorMedia?.enabled&&slides.some(s=>['data','document'].includes(s.visualType)&&!(s.subtitle||s.caption||s.points?.length)))throw Error('مشهد حسابي أو وثائقي بلا تفاصيل؛ أكمله قبل المعاينة.');if(!window.StudioEditorMedia?.enabled&&slides.some(s=>s.editorialGeography?.countries?.length&&getSceneMedia(s).some(m=>!m.local&&!window.StudioGeography.check(s,m).allowed)))throw Error('توجد لقطات غير موثقة البلد؛ راجع مرشحات البلد في مكتبة المواد أو ارفع مادة مناسبة.');const visualError=visualReadinessError(slides);if(visualError)throw Error(visualError);if(!window.MediaRecorder)throw Error('المتصفح لا يدعم التصدير.');if(document.hidden)throw Error('أبقِ صفحة الاستوديو ظاهرة أثناء التصدير.');
 if(target>600)throw Error('حد النسخة التجريبية 600 ثانية لحماية ذاكرة الجهاز.');
 // Every frame paints an opaque background; avoid alpha encoding and flush the bitmap before capture.
 const horizontal=$('production-orientation').value==='landscape',q=Number($('video-quality').value),W=horizontal?(q===720?1280:1920):(q===720?720:1080),H=horizontal?(q===720?720:1080):(q===720?1280:1920),canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});let stream=null,ac=null,soundMix=null,rec=null,assets=[],cancelled=false;
 const mime=['video/mp4;codecs="avc1.42E01E,mp4a.40.2"','video/mp4;codecs="avc1.42001f,mp4a.40.2"','video/webm;codecs=vp8,opus','video/webm;codecs=vp8,opus','video/webm'].find(x=>MediaRecorder.isTypeSupported(x));if(!mime)throw Error('لا يوجد ترميز مدعوم.');
 let needsFinalization=false;const visibility=()=>{if(document.hidden){cancelled=true;state.abort?.abort();}};document.addEventListener('visibilitychange',visibility);let complete;
 try{
  // Unlock the audio context during the user gesture, before loading large media.
  ac=new AudioContext();await ac.resume();let buffer=null;if(!voice)throw Error('ولّد التعليق الكامل قبل إنشاء المعاينة.');if(voice.source==='gemini'&&window.aiNarrationText&&window.aiNarrationText!==slides.map(s=>String(s.voiceover||'').trim()).join('\n\n'))throw Error('نص التعليق تغيّر؛ أعد توليد الصوت قبل المعاينة.');if(voice){buffer=await ac.decodeAudioData(await (await fetch(voice.url,{signal:state.abort?.signal})).arrayBuffer());}
  const duration=buffer.duration,ds=exportSceneDurations(slides,voice,duration,buffer?.duration,window.aiSceneDurations),ends=[];ds.reduce((sum,d,i)=>(ends[i]=sum+d,sum+d),0);
  if(duration>600)throw Error('مدة الصوت تتجاوز حد الرندر المحلي 600 ثانية.');let signature;status('تحميل الوسائط المطلوبة بالتتابع…');await prepareBrandLogo();if(slides.some(s=>s.illustration))window.StudioIllustration.load();if(slides.some(s=>window.StudioDesignPack?.normalize(s)))await window.StudioDesignPack.load();await window.StudioNewsroom?.prepareMedia(slides);await drawAssets(slides,assets);signature=projectSignature();await document.fonts?.ready;if(slides.some(s=>s.illustration))await window.StudioIllustration.warm(slides,W,H,state.abort?.signal);check();paint(ctx,slides[0],assets[0][0],W,H,0,ds[0]);
  let preparedSound;try{preparedSound=await window.StudioSoundscape.prepare(ac,topics[activeTikTokTopic]?.soundscape,state.abort?.signal);}catch(e){check();preparedSound={settings:null,buffers:{},credits:[]};status('تعذر تحميل الموسيقى أو المؤثرات؛ تُستكمل المعاينة بالتعليق الأصلي.','info');}check();
  // Finish asynchronous sound preparation before either capture track is created.
  // Keep the source canvas in the visible rendering tree while recording.
  canvas.id='production-live-frame';canvas.setAttribute('aria-label','الإطار الجاري أثناء إنشاء الفيديو');canvas.style.cssText='display:block;width:100%;max-height:18rem;object-fit:contain';$('production-progress').after(canvas);canvas.scrollIntoView({block:'nearest'});
  await new Promise(resolve=>{let done=false;const finish=()=>{if(!done){done=true;clearTimeout(timer);resolve();}},timer=setTimeout(finish,150);requestAnimationFrame(finish);});check();stream=canvas.captureStream(30);
  const dest=ac.createMediaStreamDestination();const silence=ac.createConstantSource(),gain=ac.createGain();gain.gain.value=0;silence.connect(gain);gain.connect(dest);silence.start();dest.stream.getAudioTracks().forEach(t=>stream.addTrack(t));if(buffer){soundMix=window.StudioSoundscape.createMix(ac,{narration:buffer,slides,durations:ds,prepared:preparedSound,destination:dest});}
  const chunks=[];rec=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:q===720?5000000:8000000});complete=new Promise((resolve,reject)=>{rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};rec.onstop=resolve;rec.onerror=e=>reject(e.error||Error('تعذر التسجيل'));});complete.catch(()=>{});paint(ctx,slides[0],assets[0][0],W,H,0,ds[0]);if(assets[0][0]?.kind==='video'){await assets[0][0].element.play().catch(()=>playbackFailed(assets[0][0]));}
  let start=0,captureStartedAt=0,recorderStartupSeconds=0;const recorderRequestedAt=performance.now();await new Promise((resolve,reject)=>{const firstFrames=setInterval(()=>{paint(ctx,slides[0],assets[0][0],W,H,0,ds[0]);},1000/30);const timer=setTimeout(()=>{clearInterval(firstFrames);reject(Error('تعذر بدء المسجّل'));},6000);rec.onstart=()=>{clearTimeout(timer);clearInterval(firstFrames);start=ac.currentTime;captureStartedAt=performance.now();recorderStartupSeconds=(captureStartedAt-recorderRequestedAt)/1000;try{soundMix?.start(start);resolve();}catch(e){reject(e);}};try{rec.start(1000);paint(ctx,slides[0],assets[0][0],W,H,0,ds[0]);}catch(e){clearTimeout(timer);clearInterval(firstFrames);reject(e);}});let last=null;
  while(true){check();if(cancelled||ac.state!=='running')throw Error('توقف التصدير؛ أبقِ الصفحة ظاهرة وأعد المحاولة.');const frameStart=performance.now(),t=Math.min(duration,ac.currentTime-start);let i=ends.findIndex(x=>t<x);if(i<0)i=slides.length-1;const local=t-(i?ends[i-1]:0),list=assets[i],cue=C.mediaCue(list,local,ds[i]),j=cue?.index||0,a=list[j],key=i+':'+j;
   if(key!==last){for(const row of assets)for(const x of row)if(x.kind==='video'&&x!==a)x.element.pause();if(a?.kind==='video'){a.element.currentTime=Math.min(Math.max(0,Number(a.meta.trimStart)||0),Math.max(0,a.element.duration-.05));a.element.play().catch(()=>{if(window.StudioEditorMedia?.enabled)playbackFailed(a);else cancelled=true;});}last=key;}

   const currentFrame=()=>{if(a&&!a.failed)state.renderedItems[i].add(j+1);state.renderedMedia[i].add(a&&!a.failed?a.kind:needsMedia(slides[i])?'missing':'graphics');paint(ctx,slides[i],a,W,H,local,ds[i]);},transition=window.StudioCinema?.transitionFor(slides[i],ds[i])||{type:slides[i].transition==='cut'?'cut':'fade',seconds:Math.min(.25,ds[i]*.1)};if(i&&transition.seconds&&local<transition.seconds&&window.StudioCinema){window.StudioCinema.transition(ctx,currentFrame,()=>paint(ctx,slides[i-1],assets[i-1].at(-1),W,H,ds[i-1],ds[i-1]),{type:transition.type,progress:local/transition.seconds,width:W,height:H});}else currentFrame();ctx.getImageData(0,0,1,1);await new Promise(resolve=>{let done=false;const finish=()=>{if(!done){done=true;clearTimeout(timer);resolve();}},timer=setTimeout(finish,150);requestAnimationFrame(finish);});status(`رندر ${Math.min(100,Math.round(t/duration*100))}% · مشهد ${i+1}/${slides.length}`);if(t>=duration){await new Promise(resolve=>{let done=false;const finish=()=>{if(!done){done=true;clearTimeout(timer);resolve();}},timer=setTimeout(finish,120);requestAnimationFrame(()=>requestAnimationFrame(finish));});check();break;}await new Promise(r=>setTimeout(r,Math.max(0,1000/30-(performance.now()-frameStart))));
  }
  const captureWallSeconds=(performance.now()-captureStartedAt)/1000;
  // End audio at its measured boundary, then let pending canvas frames reach the asynchronous encoder.
  // No new frames or audio are generated during the drain. Container duration still comes from encoded samples.
  stream.getTracks().forEach(track=>track.stop());await new Promise(resolve=>setTimeout(resolve,1200));check();if(rec.state!=='inactive')rec.stop();await complete;const blob=new Blob(chunks,{type:rec.mimeType||mime}),measured=await measureExportedVideo(blob),ext=mime.startsWith('video/mp4')?'mp4':'webm';if(!blob.size)throw Error('الملف فارغ.');state.ffmpegInput={blob,buffer,prepared:preparedSound,slides:JSON.parse(JSON.stringify(slides)),durations:ds,duration,target,signature};if($('production-ffmpeg'))$('production-ffmpeg').disabled=false;retainSocialVideo(blob,ext,duration);$('production-video-preview').src=socialVideo.url;$('production-video-preview').classList.remove('hidden');const {syncPassed,targetPassed,passed}=durationResult(measured,duration,target,$('video-sync-mode')?.value==='fit-audio');window.lastExportDiagnostics={build:STUDIO_BUILD,requestedSeconds:target,audioSeconds:buffer.duration,targetSeconds:duration,actualSeconds:measured,passed,syncPassed,targetPassed,mimeType:blob.type,orientation:horizontal?'landscape':'portrait',source:'local-browser',renderedMedia:state.renderedMedia.map(x=>[...x]),mediaDiagnostics:state.mediaDiagnostics,captureWallSeconds,recorderStartupSeconds,soundscape:{settings:preparedSound.settings,events:soundMix?.plan.length||0,credits:preparedSound.credits},note:'التعليق متصل؛ طريقة توزيع المشاهد: '+(window.aiAlignmentMethod||'estimated')};
  state.soundMixReport={events:soundMix?.plan.length||0,credits:preparedSound.credits};state.previewSignature=signature;state.previewPassed=passed;productionReport({actual:measured,audio:duration,passed,mimeType:blob.type,bytes:blob.size});$('production-download').textContent='تنزيل المعاينة ('+(ext==='mp4'?'MP4':'WebM')+')';$('production-download').disabled=!passed;status(`المعاينة ${measured.toFixed(2)} ثانية؛ الصوت ${duration.toFixed(2)} ثانية؛ طلبك ${target} ثانية. ${passed?'شاهدها كاملة ثم نزّل نفس الملف.':!targetPassed?`القراءة خارج المدة المطلوبة بفارق ${Math.abs(duration-target).toFixed(2)} ثانية؛ أعد ضبط السرد قبل اعتماد النسخة.`:`فرق الملف عن الصوت ${Math.abs(measured-duration).toFixed(2)} ثانية (الحد 0.50)؛ أعد إنشاء المعاينة والصفحة ظاهرة. التنزيل محظور لتجنب فقد الصوت.`} لا يُختصر التعليق تلقائياً.`,passed?'success':'error');needsFinalization=targetPassed&&(!syncPassed||ext==='webm');
 }finally{soundMix?.stop();canvas.remove();document.removeEventListener('visibilitychange',visibility);if(rec&&rec.state!=='inactive'){rec.stop();await complete?.catch(()=>{});}stream?.getTracks().forEach(t=>t.stop());for(const row of assets)for(const a of row)if(a.kind==='video'){a.element.pause();a.element.removeAttribute('src');a.element.load();}await ac?.close();}
 if(needsFinalization&&window.StudioFFmpeg?.finalize){status('توحيد التوقيت وتجهيز MP4 تلقائياً مع الصوت والموسيقى الكاملين…');await finalizeMp4();}else if(state.previewPassed){await updateReelCover();}
}

async function finalizeMp4(){
 const input=state.ffmpegInput;if(!input||input.signature!==projectSignature())throw Error('أنشئ معاينة للعمل الحالي أولاً.');
 const offline=new OfflineAudioContext(1,input.buffer.length,input.buffer.sampleRate);
 const mix=window.StudioSoundscape.createMix(offline,{narration:input.buffer,slides:input.slides,durations:input.durations,prepared:input.prepared,destination:offline.destination,monitor:false});let audio;
 try{mix.start(0);audio=pcmWav(await offline.startRendering());}finally{mix.stop();}
 const finalized=await window.StudioFFmpeg.finalize(input.blob,audio,input.duration,{signal:state.abort?.signal,onProgress:status});check();
 const blob=finalized.blob,actual=finalized.probe.duration,result=durationResult(actual,input.duration,input.target,$('video-sync-mode')?.value==='fit-audio');
 if(input.signature!==projectSignature())throw Error('العمل تغير أثناء التصدير؛ المعاينة السابقة محفوظة');
 if(!result.passed)throw Error('لم يجتز MP4 فحص المدة والتزامن؛ لا يزال التنزيل محظوراً');
 retainSocialVideo(blob,'mp4',input.duration);$('production-video-preview').src=socialVideo.url;$('production-video-preview').classList.remove('hidden');state.previewPassed=true;state.previewSignature=input.signature;
 window.lastExportDiagnostics={...window.lastExportDiagnostics,...result,actualSeconds:actual,mimeType:'video/mp4',source:'ffmpeg-wasm-local',audioSeconds:input.duration};
 productionReport({actual,audio:input.duration,passed:true,mimeType:'video/mp4',bytes:blob.size});$('production-download').textContent='تنزيل المعاينة (MP4)';$('production-download').disabled=false;status('اكتمل MP4 واجتاز فحص المدة والتزامن؛ راجع المعاينة ثم نزّل الملف.','success');await updateReelCover();
}

exportVerticalVideo=async()=>busy(render);
function downloadReviewed(){if(!socialVideo||!state.previewPassed||state.previewSignature!==projectSignature()){invalidatePreview();return status('العمل تغيّر أو لا توجد معاينة مجتازة؛ أنشئ معاينة جديدة أولاً.','error');}const a=document.createElement('a');a.href=socialVideo.url;a.download=socialVideo.name;a.click();const credits=!window.StudioEditorMedia?.enabled&&window.StudioEditorialAssets?.attributions(topics[activeTikTokTopic]?.slides||[],getSceneMedia);if(credits){const url=URL.createObjectURL(new Blob(['أضف النص التالي إلى وصف المنشور عند النشر:\n\n'+credits],{type:'text/plain;charset=utf-8'}));const creditLink=document.createElement('a');creditLink.href=url;creditLink.download='alnuqta-publication-credits.txt';creditLink.click();setTimeout(()=>URL.revokeObjectURL(url),10000);status('نُزّل الفيديو مع نص حقوق الصورة لإضافته إلى وصف المنشور.','success');}}

function syncSoundControls(){const s=window.StudioSoundscape?.normalize(topics[activeTikTokTopic]?.soundscape);if(!$('sound-style'))return;$('sound-style').value=s?.style||'off';$('sound-music').checked=s?.music!==false;$('sound-sfx').checked=s?.sfx!==false;$('sound-music-level').value=Math.round((s?.musicLevel??.1)*100);$('sound-sfx-level').value=Math.round((s?.sfxLevel??.16)*100);}
function applySoundCommand(command){const m=String(command).trim().match(/^(?:فعّل |فعل |غيّر |غير )?(?:الموسيقى|موسيقى|الحزمة الصوتية) (وثائقية|اقتصادية|استقصائية|سينمائية|أكشن|اكشن|هادئة|إيقاف|ايقاف|بدون)\s*[.!؟]?$/);if(!m)return false;const topic=topics[activeTikTokTopic];if(!topic?.slides?.length)throw Error('لا يوجد فيديو لتعديل صوته');invalidatePreview();topic.soundscape=/إيقاف|ايقاف|بدون/.test(m[1])?null:window.StudioSoundscape.fromCommand(m[1]);syncSoundControls();productionReport();status('حُفظت الحزمة الصوتية؛ أنشئ معاينة جديدة لسماع المزيج.','success');return true;}
function soundEditor(host){
 const box=document.createElement('details');box.className='text-xs border rounded p-2';box.innerHTML=`<summary>الموسيقى والمؤثرات الصوتية التلقائية</summary><p>تُختار تلقائياً للفيديو الجديد حسب الأمر. خفض الخلفية أثناء الكلام، وتلاشي البداية والنهاية، والمؤثرات مع العناوين والانتقالات. التسجيلات المضافة تصميم صوتي وليست أصوات الحدث الأصلية.</p><label>الطابع <select id="sound-style" class="bg-navy p-1"><option value="off">تعليق فقط</option>${Object.entries(window.StudioSoundscape.names).map(([v,t])=>'<option value="'+v+'">'+t+'</option>').join('')}</select></label><label class="block"><input id="sound-music" type="checkbox" checked> موسيقى تصويرية</label><label class="block"><input id="sound-sfx" type="checkbox" checked> مؤثرات العناوين والانتقالات</label><label class="block">مستوى الموسيقى <input id="sound-music-level" type="range" min="0" max="20" value="10"></label><label class="block">مستوى المؤثرات <input id="sound-sfx-level" type="range" min="0" max="30" value="16"></label><p>أمر مباشر: «موسيقى سينمائية» أو «موسيقى إيقاف». اكتب «بدون موسيقى» أو «بدون مؤثرات» ضمن أمر إنشاء الفيديو حسب رغبتك.</p><a href="public/audio/catalog.json" target="_blank" rel="noopener">مصادر الحزمة وتراخيصها</a><p id="sound-status" role="status"></p>`;host.appendChild(box);
 for(const id of ['sound-style','sound-music','sound-sfx','sound-music-level','sound-sfx-level'])$(id).onchange=()=>{if(state.busy){syncSoundControls();return;}const topic=topics[activeTikTokTopic];if(!topic)return;invalidatePreview();topic.soundscape=window.StudioSoundscape.normalize({style:$('sound-style').value,music:$('sound-music').checked,sfx:$('sound-sfx').checked,musicLevel:Number($('sound-music-level').value)/100,sfxLevel:Number($('sound-sfx-level').value)/100,visuals:topic.soundscape?.visuals});productionReport();$('sound-status').textContent='حُفظ إعداد الصوت؛ أنشئ معاينة جديدة واحفظ المشروع للاحتفاظ به.';};syncSoundControls();
}

function creativeEditor(host){
 const box=document.createElement('details');box.className='text-xs border rounded p-2';
 box.innerHTML=`<summary>إخراج المشهد: اقتباس، مقارنة، إبراز وثيقة</summary>
 <p>أوامر محلية دون طلب توليد جديد: اقتباس للمشهد 2: &quot;النص الحرفي&quot; المصدر &quot;اسم المصدر&quot;؛ مقارنة للمشهد 2: &quot;2025&quot; 20 و &quot;2026&quot; 30 الوحدة &quot;مليون دينار&quot; المصدر &quot;التقرير&quot;؛ أزل القالب من المشهد 2.</p><p>اختر المشهد واضغط تحميل إعداداته. الإضافة تظهر عند تفعيل الرسوم المتحركة وإنشاء معاينة جديدة.</p>
 <label>رقم المشهد <input id="creative-scene" type="number" min="1" step="1" value="1" class="bg-navy p-1 w-20"></label>
 <button id="creative-load" type="button">تحميل إعدادات المشهد</button>
 <label class="block">القالب <select id="creative-kind" class="bg-navy p-1"><option value="">الإخراج المعتاد</option><option value="quote">اقتباس من التعليق</option><option value="comparison">مقارنة رقمين</option><option value="document-focus">إبراز منطقة في وثيقة</option></select></label>
 <div id="creative-fields">
 <label class="block">اسم المصدر <input id="creative-source" maxlength="100" class="w-full bg-navy p-1"></label>
 <div id="creative-quote-fields"><label>الاقتباس الحرفي من التعليق <textarea id="creative-quote" maxlength="180" rows="2" class="w-full bg-navy p-1"></textarea></label></div>
 <div id="creative-comparison-fields"><p>أدخل قيماً من المصدر نفسه وبالوحدة والفترة نفسيهما. لا تُستخرج الأرقام تلقائياً. عند تفعيل حزمة الجرافيك يظهر رسم Chart.js بمقياس موحد يبدأ من الصفر، وتبقى الأرقام كاملة مع الوحدة والمصدر.</p>
 <label>وحدة القياس <input id="creative-unit" maxlength="24" class="bg-navy p-1"></label>
 <label class="block">عنوان القيمة الأولى <input id="creative-label-1" maxlength="30" class="bg-navy p-1"> القيمة <input id="creative-value-1" type="number" min="0" max="1000000000000000" step="any" class="bg-navy p-1 w-28"></label>
 <label class="block">عنوان القيمة الثانية <input id="creative-label-2" maxlength="30" class="bg-navy p-1"> القيمة <input id="creative-value-2" type="number" min="0" max="1000000000000000" step="any" class="bg-navy p-1 w-28"></label></div>
 <div id="creative-document-fields"><p>لمشهد من نوع وثيقة فقط. حدّد منطقة الإبراز كنسب من الصورة النهائية، وراجع موضعها في الفيديو.</p>
 <label>من اليسار % <input id="creative-x" type="number" min="0" max="100" value="10" class="bg-navy w-16"></label>
 <label>من الأعلى % <input id="creative-y" type="number" min="0" max="100" value="25" class="bg-navy w-16"></label>
 <label>العرض % <input id="creative-width" type="number" min="1" max="100" value="80" class="bg-navy w-16"></label>
 <label>الارتفاع % <input id="creative-height" type="number" min="1" max="100" value="10" class="bg-navy w-16"></label></div>
 </div><button id="creative-apply" type="button" class="border rounded p-2">تطبيق على المشهد</button>
 <p id="creative-status" role="status"></p>`;
 host.appendChild(box);
 const visibility=()=>{const k=$('creative-kind').value;$('creative-fields').hidden=!k;$('creative-quote-fields').hidden=k!=='quote';$('creative-comparison-fields').hidden=k!=='comparison';$('creative-document-fields').hidden=k!=='document-focus';};
 const scene=()=>{const i=Number($('creative-scene').value)-1,slides=topics[activeTikTokTopic]?.slides||[];if(!Number.isInteger(i)||i<0||i>=slides.length)throw Error('اختر رقم مشهد موجود.');return slides[i];};
 $('creative-kind').onchange=visibility;
 $('creative-load').onclick=()=>{try{
  const s=scene(),c=s.creative||{};$('creative-kind').value=c.kind||'';$('creative-source').value=c.source||'';$('creative-quote').value=c.text||'';$('creative-unit').value=c.unit||'';
  for(let i=1;i<=2;i++){$('creative-label-'+i).value=c.items?.[i-1]?.label||'';$('creative-value-'+i).value=c.items?.[i-1]?.value??'';}
  for(const key of ['x','y','width','height'])$('creative-'+key).value=(c.rect?.[key]??({x:.1,y:.25,width:.8,height:.1}[key]))*100;
  visibility();$('creative-status').textContent='حُمّلت إعدادات المشهد: '+(s.title||s.header||'بلا عنوان');
 }catch(e){$('creative-status').textContent=e.message;}};
 $('creative-apply').onclick=()=>{try{
  if(state.busy)throw Error('انتظر انتهاء الإنتاج أولاً.');
  const s=scene(),kind=$('creative-kind').value;let c=null;
  if(kind){c={kind,source:$('creative-source').value.trim()};
   if(kind==='quote')c.text=$('creative-quote').value.trim();
   if(kind==='comparison'){c.unit=$('creative-unit').value.trim();c.items=[1,2].map(i=>({label:$('creative-label-'+i).value.trim(),value:$('creative-value-'+i).value.trim()===''?NaN:Number($('creative-value-'+i).value)}));}
   if(kind==='document-focus'){c.rect={};for(const key of ['x','y','width','height'])c.rect[key]=$('creative-'+key).value.trim()===''?NaN:Number($('creative-'+key).value)/100;}
   if(!window.StudioMotion?.creativePlan({...s,creative:c}))throw Error(kind==='quote'?'أدخل المصدر واقتباساً حرفياً موجوداً في تعليق هذا المشهد.':kind==='document-focus'?'اختر مشهداً من نوع وثيقة وأدخل المصدر ومنطقة ضمن حدود الصورة.':'أدخل المصدر والوحدة والعنوانين وقيمتين صالحتين غير سالبتين.');
  }
  invalidatePreview();if(c)s.creative=c;else delete s.creative;
  $('creative-status').textContent='طُبّق القالب على المشهد المحدد. أنشئ معاينة جديدة، واحفظ المشروع للاحتفاظ بالتعديل.';
  productionReport();
 }catch(e){$('creative-status').textContent=e.message;}};
 visibility();
}

function applyCinemaCommand(command){
 const request=window.StudioCinema?.parseCommand(command);if(!request)return false;
 const slides=topics[activeTikTokTopic]?.slides||[],scene=slides[request.sceneIndex];
 if(!Number.isInteger(request.sceneIndex)||!scene)throw Error('رقم المشهد غير موجود؛ لم يتغيّر العمل.');
 if(request.cinema&&!window.StudioCinema.settings({...scene,cinema:request.cinema}))throw Error('إعدادات السينما غير صالحة.');
 invalidatePreview();if(request.cinema)scene.cinema=window.StudioCinema.normalize({...scene,cinema:request.cinema});else delete scene.cinema;
 productionReport();status('طُبّقت إعدادات السينما على المشهد '+(request.sceneIndex+1)+(scene.visualType==='document'?'؛ تبقى الوثيقة بلا تلوين أو حركة.':'؛ أنشئ معاينة جديدة. الصوت والوسائط محفوظة.'),'success');return true;
}
function cinemaEditor(host){
 const box=document.createElement('details');box.className='text-xs border rounded p-2';
 box.innerHTML=`<summary>السينما: حركة الصورة، التلوين والانتقال</summary>
 <p>إعدادات اختيارية للمشهد المحدد. تبقى الوثائق وإطارات إبرازها بلا حركة أو تلوين للمحافظة على وضوح الدليل.</p>
 <label>رقم المشهد <input id="cinema-scene" type="number" min="1" step="1" value="1" class="bg-navy w-20"></label>
 <button id="cinema-load" type="button">تحميل إعدادات المشهد</button>
 <label class="block">التلوين <select id="cinema-look" class="bg-navy p-1"><option value="natural">طبيعي</option><option value="cinematic">سينمائي هادئ</option><option value="documentary">وثائقي</option><option value="mono">أبيض وأسود</option></select></label>
 <label class="block">حركة الصورة <select id="cinema-motion" class="bg-navy p-1"><option value="static">ثابتة</option><option value="zoom-in">تقريب تدريجي</option><option value="zoom-out">ابتعاد تدريجي</option><option value="pan-left">تحريك لليسار</option><option value="pan-right">تحريك لليمين</option></select></label>
 <label class="block">شدة التلوين % <input id="cinema-intensity" type="number" min="0" max="100" value="50" class="bg-navy w-20"></label>
 <label class="block">تظليل الأطراف % <input id="cinema-vignette" type="number" min="0" max="35" value="0" class="bg-navy w-20"></label>
 <label class="block"><input id="cinema-grain" type="checkbox"> حبيبات فيلم خفيفة</label>
 <label class="block">الانتقال إلى هذا المشهد <select id="cinema-transition" class="bg-navy p-1"><option value="cut">قطع</option><option value="fade">مزج</option><option value="dip-black">مرور بالسواد</option><option value="wipe-left">مسح لليسار</option><option value="wipe-right">مسح لليمين</option><option value="diagonal-wipe">كشف قطري</option><option value="circle-reveal">كشف دائري</option><option value="push-left">دفع أفقي</option></select></label>
 <label class="block">مدة الانتقال بالثواني <input id="cinema-seconds" type="number" min="0.1" max="1" step="0.05" value="0.4" class="bg-navy w-20"></label>
 <p>الانتقال لا يضيف مدة للفيديو، ويقتصر على ربع مدة المشهد. الأبيض والأسود مظهر بصري ولا يثبت أن المادة أرشيفية.</p>
 <div class="flex gap-2"><button id="cinema-apply" type="button" class="border p-2 rounded">تطبيق على المشهد</button><button id="cinema-remove" type="button" class="border p-2 rounded">إزالة إعدادات السينما</button></div>
 <p>مثال أمر: سينما للمشهد 2: سينمائي حركة تقريب انتقال سواد</p><p>للإلغاء: أزل السينما من المشهد 2</p>
 <p id="cinema-status" role="status"></p>`;
 host.appendChild(box);
 const scene=()=>{const index=Number($('cinema-scene').value)-1,s=topics[activeTikTokTopic]?.slides?.[index];if(!Number.isInteger(index)||!s)throw Error('اختر رقم مشهد موجود.');return s;};
 const readNumber=id=>{const raw=$(id).value.trim();return raw===''?NaN:Number(raw);};
 $('cinema-load').onclick=()=>{try{
  const s=scene(),c=window.StudioCinema?.normalize(s)||{motion:'static',look:'natural',intensity:.5,vignette:0,grain:false,transition:s.transition==='cut'?'cut':'fade',transitionSeconds:.4};
  $('cinema-look').value=c.look;$('cinema-motion').value=c.motion;$('cinema-intensity').value=c.intensity*100;$('cinema-vignette').value=c.vignette*100;$('cinema-grain').checked=c.grain;$('cinema-transition').value=c.transition;$('cinema-seconds').value=c.transitionSeconds;
  $('cinema-status').textContent='حُمّلت إعدادات: '+(s.title||s.header||'المشهد');
 }catch(e){$('cinema-status').textContent=e.message;}};
 $('cinema-apply').onclick=()=>{try{
  if(state.busy)throw Error('انتظر انتهاء الإنتاج أولاً.');const s=scene(),c={look:$('cinema-look').value,motion:$('cinema-motion').value,intensity:readNumber('cinema-intensity')/100,vignette:readNumber('cinema-vignette')/100,grain:$('cinema-grain').checked,transition:$('cinema-transition').value,transitionSeconds:readNumber('cinema-seconds')};
  if(!window.StudioCinema?.settings({...s,cinema:c})||!['cut','fade','dip-black','wipe-left','wipe-right','diagonal-wipe','circle-reveal','push-left'].includes(c.transition)||!Number.isFinite(c.transitionSeconds)||c.transitionSeconds<.1||c.transitionSeconds>1)throw Error('راجع الشدة والتظليل ومدة الانتقال؛ لم يتغيّر المشهد.');
  invalidatePreview();s.cinema=window.StudioCinema.normalize({...s,cinema:c});productionReport();
  $('cinema-status').textContent=s.visualType==='document'||s.creative?.kind==='document-focus'?'حُفظ الانتقال، والوثيقة تبقى بلا تلوين أو حركة. أنشئ معاينة جديدة.':'حُفظت إعدادات المشهد. أنشئ معاينة جديدة واحفظ نسخة المشروع.';
 }catch(e){$('cinema-status').textContent=e.message;}};
 $('cinema-remove').onclick=()=>{try{if(state.busy)throw Error('انتظر انتهاء الإنتاج أولاً.');const s=scene();invalidatePreview();delete s.cinema;productionReport();$('cinema-status').textContent='أُزيلت إعدادات السينما من المشهد؛ أنشئ معاينة جديدة.';}catch(e){$('cinema-status').textContent=e.message;}};
}

function init(){
 const input=$('ai-command-input'),panel=document.createElement('div');panel.className='space-y-2 border border-navy-light rounded p-2';panel.innerHTML=`<label class="text-[10px]">المادة الأصلية (تُرسل إلى Gemini عند التنفيذ)<textarea id="studio-source-text" rows="3" maxlength="40000" class="w-full bg-navy p-2 rounded text-xs" placeholder="الصق المادة هنا أو اختر PDF نصياً"></textarea></label><label class="block text-[10px]">تصحيح العمل الحالي<textarea id="production-correction" rows="2" class="w-full bg-navy p-2 rounded text-xs" placeholder="مثلاً: أظهر الحسابات في المشهد الثالث وبدّل اللقطة الثانية"></textarea></label><button id="production-correct" type="button" class="border rounded p-2 text-xs">تطبيق التصحيح وتحديث المعاينة</button><input id="studio-source-file" type="file" accept=".pdf,.txt,.md" class="text-[10px] w-full"><p id="studio-source-status" class="text-[10px] text-gray-400">قراءة PDF محلية؛ لا تُرسل ملفات سرية إلى Gemini المجاني.</p><label class="block text-[10px]"><input id="command-audio-consent" type="checkbox"> أوافق على إرسال تسجيل الأمر فقط إلى Gemini لتفريغه.</label><button id="command-mic" type="button" class="border border-brandRed rounded p-2 text-xs">🎙 تسجيل الأمر</button><label class="block text-[10px]"><input id="production-auto" type="checkbox" checked> تجهيز الوسائط والصوت بعد الأمر تلقائياً</label><select id="production-orientation" class="bg-navy p-2 rounded text-xs"><option value="portrait">عمودي 9:16</option><option value="landscape">أفقي 16:9</option></select><div class="flex gap-2"><button id="production-prepare" type="button" class="border border-brandRed rounded p-2 text-xs">تجهيز الإنتاج</button><button id="production-cancel" type="button" disabled class="border rounded p-2 text-xs">إلغاء</button><button id="production-new" type="button" class="border rounded p-2 text-xs">عمل جديد</button></div><label class="block text-[10px]">شكل العناوين <select id="production-typography" class="bg-navy p-1"><option value="standard">العرض المعتاد</option><option value="kinetic">عناوين حركية بارزة</option></select></label><label class="block text-[10px]"><input id="production-motion" type="checkbox" checked> عناوين وسبتايتل ورسوم متحركة</label><div class="flex gap-2"><button id="production-preview" type="button" class="border border-brandRed rounded p-2 text-xs">إنشاء معاينة الفيديو</button><button id="production-download" type="button" disabled class="border rounded p-2 text-xs">تنزيل النسخة المعاينة</button></div><details class="text-xs"><summary>ضبط توقيت انتقال المشاهد</summary><div id="production-timing" class="flex flex-col gap-2"></div><button id="production-timing-apply" type="button">حفظ حدود المشاهد</button></details><pre id="production-report" class="whitespace-pre-wrap text-[10px] bg-navy p-2" aria-label="تقرير إنجاز الفيديو"></pre><p id="production-progress" role="status" class="text-[10px] text-gray-300"></p><video id="production-video-preview" controls playsinline class="hidden w-full max-h-72" aria-label="معاينة الفيديو قبل التنزيل"></video>`;input.after(panel);
 window.StudioMediaLibrary?.mount(panel,{accept:acceptCandidate});
 creativeEditor(panel);
 cinemaEditor(panel);
 soundEditor(panel);
 window.StudioDesignPack?.mount(panel,{getSlides:()=>topics[activeTikTokTopic]?.slides||[],applyAll:preset=>{invalidatePreview();for(const s of topics[activeTikTokTopic]?.slides||[]){if(preset){s.design={...s.design,pack:'press-v1',preset};s.typography='kinetic';}else delete s.design;}if(preset&&$('production-typography'))$('production-typography').value='kinetic';productionReport();status('حُفظت حزمة الجرافيك؛ أنشئ معاينة جديدة.','success');},applyScene:(i,design)=>{invalidatePreview();const s=topics[activeTikTokTopic].slides[i];s.design=design;s.typography='kinetic';productionReport();}});

 window.StudioEditorMedia?.mount(panel,{getSlides:()=>topics[activeTikTokTopic]?.slides||[],getTiming:sceneAudioTiming,getSelected:()=>activeTikTokSlide,getMedia:getSceneMedia,checkItem:checkMediaItem,busy:()=>state.busy,changed:mediaChanged,search:()=>busy(()=>mediaFor(topics[activeTikTokTopic]?.slides||[],true)),preview:()=>busy(render),select:i=>{activeTikTokSlide=i;switchTab('tiktok');updateTikTokInputs();renderCanvas();}});
 $('production-motion').onchange=invalidatePreview;
 $('production-typography').onchange=()=>{invalidatePreview();for(const s of topics[activeTikTokTopic]?.slides||[]){if($('production-typography').value==='kinetic')s.typography='kinetic';else delete s.typography;}renderCanvas();productionReport();status('حُفظ شكل العناوين؛ أنشئ معاينة فيديو جديدة.','success');};
 const finalizeButton=document.createElement('button');finalizeButton.id='production-ffmpeg';finalizeButton.type='button';finalizeButton.className='border rounded p-2';finalizeButton.textContent='إصلاح التزامن / تصدير MP4';finalizeButton.disabled=true;finalizeButton.title='معالجة محلية؛ قد تستغرق وقتاً على الأجهزة القديمة. يحافظ على التعليق والموسيقى والمؤثرات.';$('production-preview').after(finalizeButton);finalizeButton.onclick=()=>busy(finalizeMp4);
 window.StudioReelCover?.mount($('production-video-preview'),()=>({title:topics[activeTikTokTopic]?.title||'',summary:(topics[activeTikTokTopic]?.slides||[]).map(s=>s.voiceover||s.title).join(' '),logo:newsLogoImg||state.brandLogo,handle:$('news-handle')?.value||'@ALNUQTAMEDIA',site:$('news-site')?.value||''}));
 $('production-preview').onclick=()=>busy(render);$('production-download').onclick=downloadReviewed;downloadSocialVideo=downloadReviewed;
 if($('production-sources'))$('production-sources').onclick=()=>{const slides=topics[activeTikTokTopic]?.slides||[];const text=slides.flatMap((s,i)=>getSceneMedia(s).map(m=>`مشهد ${i+1}: ${m.credit||''}\n${m.sourceUrl||''}\n${m.licenseUrl||''}`)).join('\n\n');const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='alnuqta-media-sources.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);};
 $('production-correct').onclick=()=>busy(async()=>{await correctCurrent();if(activeTab==='tiktok')await render();else if(activeTab==='news')await populatePost(topics[activeTikTokTopic]);});$('production-timing-apply').onclick=()=>{try{applyTiming()}catch(e){status(e.message,'error')}};
 $('studio-source-file').onchange=e=>loadSource(e.target);$('command-mic').onclick=commandMic;$('production-prepare').onclick=()=>busy(produce);$('production-cancel').onclick=()=>state.abort?.abort();$('production-new').onclick=reset;$('video-quality').value='720';
 if(window.StudioCheckpoints){const resume=document.createElement('button');resume.id='production-resume';resume.type='button';resume.className='border rounded p-2';resume.textContent='استرجاع آخر إنتاج محفوظ';resume.onclick=()=>busy(restoreLatestCheckpoint);$('production-prepare').after(resume);const note=document.createElement('small');note.id='production-resume-note';note.className='block text-xs p-2';note.textContent='الاستكمال محلي ومجاني؛ أبقِ الصفحة مفتوحة أثناء الإنتاج.';resume.after(note);}
 const fresh=$('ai-run-btn');fresh.title='تنفيذ الأمر ثم تجهيز الوسائط والصوت؛ راجع الناتج قبل التصدير';window.StudioProduction={ensureVideoScenes,mediaChanged,drawAssets,saveCheckpoint,restoreLatestCheckpoint,applySoundCommand,applyCinemaCommand,applyCreativeCommand,state,produce,boundedOutroSeconds,withMusicalEnding,finalizeMp4,reset,loadSource,mediaFor,narration,render,durationResult,commandMic,paint,downloadReviewed,projectSignature,productionReport,correctionTargets,prepareDataScene,mediaIndexAt,visualSearchQuery,localDataReady,needsMedia,prepareLocalVisual,missingVisuals,visualReadinessError,correctCurrent,fitScript,reviewCandidates,applyTiming,setVisualMode,requestedVisual,mediaKinds,applyReportBaseline,reportBaselineError,applyBroadcastDirection,broadcastTiming};
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
