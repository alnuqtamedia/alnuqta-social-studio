/* Speech-only diacritics: never rewrite the report, captions or evidence. */
(function(root){
 'use strict';
 const strip=s=>s.replace(/[\u064B-\u065F\u0670\u0640]/g,'');
 function prepare(text,rules=''){
  let result=String(text||'').replace(/\*\*|__|`/g,'').replace(/\r\n/g,'\n').trim();
  const entries=String(rules).split('\n').map(line=>line.split('=')).filter(row=>row.length===2).map(([a,b])=>[a.trim(),b.trim()]).filter(([a,b])=>a&&b&&strip(a)===strip(b)).sort((a,b)=>b[0].length-a[0].length);
  for(const [word,spoken] of entries){const escaped=word.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');result=result.replace(new RegExp('(^|[^\\p{L}\\p{M}])'+escaped+'(?=$|[^\\p{L}\\p{M}])','gu'),(_,boundary)=>boundary+spoken);}
  return result;
 }
 const api={prepare,signature:()=>'',preserveText:()=>true};root.StudioSpeech=api;if(!root.document)return;
 const select=document.getElementById('ai-tts-voice');if(!select)return;
 let rules='';try{rules=localStorage.getItem('studio-pronunciation')||'';}catch{}
 const panel=document.createElement('details');panel.className='text-xs border rounded p-2';
 panel.innerHTML='<summary>ضبط نطق الأسماء ومعاينة الصوت</summary><p>اكتب الاسم ثم = ثم نفس الاسم بالتشكيل في كل سطر. التعديل للصوت فقط. لا نفترض نطقاً للأسماء من دون اختيارك.</p><textarea data-rules rows="3" class="w-full bg-navy p-2" placeholder="الاسم = الاسم بالتشكيل"></textarea><label class="block">نص التجربة<input data-sample class="w-full bg-navy p-2" value="نصيف الخطابي، محافظ كربلاء. نراجع الوقائع ونبحث عن الإجابات."></label><button type="button" data-test>سماع النص بالصوت المختار</button><audio data-player controls class="hidden w-full"></audio><p data-status role="status"></p><label class="block"><input type="checkbox" data-preserve checked> الحفاظ على النص كاملاً وجعل طول الفيديو يتبع الصوت</label>';
 select.closest('label').parentElement.after(panel);const field=panel.querySelector('[data-rules]');field.value=rules;
 field.oninput=()=>{rules=field.value;try{localStorage.setItem('studio-pronunciation',rules);}catch{}};
 api.signature=()=>rules;api.preserveText=()=>panel.querySelector('[data-preserve]').checked;
 const baseRequest=root.requestNarrationTts;root.requestNarrationTts=(text,hint='')=>baseRequest(prepare(text,rules),hint);
 root.narrationStyle=()=>{const style=document.getElementById('ai-tts-style')?.value||'';return 'تعليق وثائقي بالعربية الفصحى، واضح ودافئ، بسرعة طبيعية وتنغيم يتبع المعنى. انطق الحروف والحركات المكتوبة بدقة، دون مبالغة في مخارج الحروف أو افتعال خشونة. '+(/أجش/.test(style)?'خامة رجالية عميقة بخشونة خفيفة.':/إخباري|مذيع/.test(style)?'أداء إخباري رصين.':'أداء سردي طبيعي.');};
 const preserve=panel.querySelector('[data-preserve]'),sync=()=>{const mode=document.getElementById('video-sync-mode');if(preserve.checked&&mode)mode.value='extend-visuals';};preserve.onchange=sync;sync();
 let previewUrl='';panel.querySelector('[data-test]').onclick=async()=>{const button=panel.querySelector('[data-test]'),status=panel.querySelector('[data-status]');button.disabled=true;try{const sample=panel.querySelector('[data-sample]').value.trim();if(!sample)throw Error('اكتب جملة التجربة.');status.textContent='جارٍ تجهيز العينة بالصوت المختار…';const data=await root.requestNarrationTts(sample),blob=/l16/i.test(data.mimeType||'')?root.pcm16ToWavBlob(data.audio,24000):new Blob([Uint8Array.from(atob(data.audio),x=>x.charCodeAt(0))],{type:data.mimeType||'audio/wav'});if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=URL.createObjectURL(blob);const player=panel.querySelector('[data-player]');player.src=previewUrl;player.classList.remove('hidden');player.load();status.textContent='العينة جاهزة؛ تسجيل المشروع لم يتغير.';}catch(error){status.textContent=error.message;}finally{button.disabled=false;}};
})(typeof window==='undefined'?globalThis:window);
