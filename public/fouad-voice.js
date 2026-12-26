/* Fouad uses HeyGen's real voice ID; Gemini voices remain unchanged. */
(() => {
  const VOICE = 'heygen:fouad';
  const select = document.getElementById('ai-tts-voice');
  if (!select) return;
  const option = document.createElement('option');
  option.value = VOICE; option.textContent = 'فؤاد — وثائقي عربي عميق'; select.append(option);
  const panel = document.createElement('div');
  panel.hidden = true;
  panel.className = 'space-y-2 border border-brandRed/50 rounded p-3';
  panel.innerHTML = `<p class="text-xs">فؤاد — نفس خامة HeyGen المختارة. التوليد من النص مباشرة بعد ربط حساب HeyGen. استيراد التسجيل اختياري.</p><button type="button" class="text-xs underline" data-preview>سماع خامة فؤاد</button><audio controls class="hidden w-full" data-preview-player></audio><label class="block text-xs">ربط HeyGen لهذا التبويب<input type="password" autocomplete="off" data-key class="block w-full bg-navy p-2" placeholder="HeyGen API key"></label><button type="button" data-connect>ربط الصوت</button><button type="button" data-disconnect>فصل الربط</button><p class="text-xs">المفتاح في ذاكرة التبويب فقط ولا يُحفظ بالمشروع. يُرسل لخادم الاستوديو وHeyGen للتوليد بالنموذج المجاني؛ يخضع لحصة الخدمة.</p><details><summary>تسجيل جاهز اختياري</summary><label class="block text-xs">استيراد تعليق فؤاد الكامل<input type="file" accept="audio/*" class="block w-full mt-2" data-import></label></details><p class="text-xs" data-status>جاري فحص اتصال HeyGen…</p>`;
  select.closest('label').parentElement.after(panel);
  let ready = false, imported = null, previewUrl = '', sessionKey = '', inFlight = false;
  const status = panel.querySelector('[data-status]');
  const statusText = () => status.textContent = imported ? 'تم استيراد الصوت. سيُستخدم الملف الكامل مع المشاهد؛ راجع مطابقته للنص.' : (ready || sessionKey) ? 'الربط متاح؛ يُفحص المفتاح عند التوليد.' : 'اربط HeyGen هنا لتوليد صوت فؤاد من النص؛ الاستيراد غير مطلوب.';
  fetch('/api/fouad-tts').then(r => r.json()).then(d => { ready = d.ready === true; statusText(); }).catch(statusText);
  panel.querySelector('[data-connect]').onclick=()=>{const input=panel.querySelector('[data-key]');sessionKey=input.value.trim();input.value='';imported=null;panel.querySelector('[data-import]').value='';statusText();};
  panel.querySelector('[data-disconnect]').onclick=()=>{sessionKey='';statusText();};
  window.StudioFouad={assertReady(){if(select.value===VOICE&&!imported&&!ready&&!sessionKey)throw Error('اربط HeyGen من لوحة فؤاد أولاً؛ لم يبدأ التوليد.');}};
  const sync = () => { panel.hidden = select.value !== VOICE; };
  select.addEventListener('change', sync); window.addEventListener('studio-project-restored', sync); sync();
  panel.querySelector('[data-preview]').onclick = () => {
    const player = panel.querySelector('[data-preview-player]');
    player.src = 'https://resource2.heygen.ai/voice_preview/JmSCele4T2VcJB4iNfCO.mp3';
    player.classList.remove('hidden');
    player.play().catch(() => { status.textContent = 'معاينة المكتبة غير متاحة الآن؛ يمكنك سماع فؤاد من مكتبة HeyGen.'; });
  };
  panel.querySelector('[data-import]').onchange = async event => {
    const file = event.target.files?.[0]; if (!file) return;
    if (file.size > 50 * 1024 * 1024) { status.textContent = 'الحد الأقصى للملف 50 ميغابايت.'; return; }
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      try { const decoded = await ctx.decodeAudioData(await file.arrayBuffer()); if (!decoded.duration) throw Error(); } finally { await ctx.close(); }
      imported = file; statusText();
    } catch { status.textContent = 'تعذر قراءة الملف الصوتي. استخدم WAV أو MP3 صالحاً.'; }
  };
  const baseRequest = window.requestNarrationTts;
  const asAudio = blob => new Promise((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve({audio: String(reader.result).split(',')[1], mimeType: blob.type || 'audio/wav', provider:'heygen', voice:'dc4ee8e4f0bc4099ad5be2a8431ca556'}); reader.onerror = reject; reader.readAsDataURL(blob);
  });
  window.requestNarrationTts = async function(text, hint) {
    if (select.value !== VOICE) return baseRequest(text, hint);
    if (imported) return asAudio(imported);
    window.StudioFouad.assertReady();
    if(inFlight)throw Error('فؤاد قيد التوليد؛ انتظر اكتماله.');
    let access = sessionKey ? '' : sessionStorage.getItem('studio-fouad-access') || prompt('رمز الوصول الخاص بتوليد صوت فؤاد (ليس مفتاح API):');
    if (!access && !sessionKey) throw Error('لم يُرسل طلب توليد.');
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 110000);
    inFlight=true;
    try {
      const response = await fetch('/api/fouad-tts', {method:'POST',headers:{'Content-Type':'application/json',...(sessionKey?{'x-heygen-key':sessionKey}:{Authorization:'Bearer '+access})},body:JSON.stringify({text}),signal:controller.signal});
      if (!response.ok) { const d = await response.json(); if(response.status === 401)sessionStorage.removeItem('studio-fouad-access'); throw Error(d.error || 'تعذر توليد فؤاد؛ لا توجد إعادة محاولة تلقائية.'); }
      if(access)sessionStorage.setItem('studio-fouad-access',access); return asAudio(await response.blob());
    } catch(e) { if(e.name==='AbortError')throw Error('انتهت مهلة فؤاد؛ قد يكون الطلب وصل. لا تُعد التوليد قبل التحقق من HeyGen.'); throw e; }
    finally { inFlight=false;clearTimeout(timer); }
  };
})();
