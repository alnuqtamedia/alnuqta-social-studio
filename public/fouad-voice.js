/* Fouad uses HeyGen's real voice ID; Gemini voices remain unchanged. */
(() => {
  const VOICE = 'heygen:fouad';
  const select = document.getElementById('ai-tts-voice');
  if (!select) return;
  const option = document.createElement('option');
  option.value = VOICE; option.textContent = 'فؤاد — وثائقي عميق (HeyGen)'; select.append(option);
  const panel = document.createElement('div');
  panel.hidden = true;
  panel.className = 'space-y-2 border border-brandRed/50 rounded p-3';
  panel.innerHTML = `<p class="text-xs">فؤاد — نفس خامة HeyGen المختارة. يمكن استيراد التعليق المولد بصوته، أو التوليد المباشر عند تهيئة الخدمة.</p><button type="button" class="text-xs underline" data-preview>سماع خامة فؤاد</button><audio controls class="hidden w-full" data-preview-player></audio><label class="block text-xs">استيراد تعليق فؤاد الكامل<input type="file" accept="audio/*" class="block w-full mt-2" data-import></label><p class="text-xs" data-status>جاري فحص اتصال HeyGen…</p>`;
  select.closest('label').parentElement.after(panel);
  let ready = false, imported = null, previewUrl = '';
  const status = panel.querySelector('[data-status]');
  const statusText = () => status.textContent = imported ? 'تم استيراد الصوت. سيُستخدم الملف الكامل مع المشاهد؛ راجع مطابقته للنص.' : ready ? 'التوليد المباشر متاح برمز الوصول الخاص بالاستوديو.' : 'التوليد المباشر يحتاج تهيئة HeyGen على الخادم. حالياً استورد التعليق المولد بصوت فؤاد هنا.';
  fetch('/api/fouad-tts').then(r => r.json()).then(d => { ready = d.ready === true; statusText(); }).catch(statusText);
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
    if (!ready) throw Error('اختر ملف تعليق فؤاد الكامل من خانة الاستيراد. خدمة HeyGen المباشرة غير مهيأة؛ لم يُستخدم صوت بديل.');
    let access = sessionStorage.getItem('studio-fouad-access') || prompt('رمز الوصول الخاص بتوليد صوت فؤاد (ليس مفتاح API):');
    if (!access) throw Error('لم يُرسل طلب توليد.');
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 110000);
    try {
      const response = await fetch('/api/fouad-tts', {method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+access},body:JSON.stringify({text}),signal:controller.signal});
      if (!response.ok) { const d = await response.json(); if(response.status === 401)sessionStorage.removeItem('studio-fouad-access'); throw Error(d.error || 'تعذر توليد فؤاد؛ لا توجد إعادة محاولة تلقائية.'); }
      sessionStorage.setItem('studio-fouad-access',access); return asAudio(await response.blob());
    } catch(e) { if(e.name==='AbortError')throw Error('انتهت مهلة فؤاد؛ قد يكون الطلب وصل. لا تُعد التوليد قبل التحقق من HeyGen.'); throw e; }
    finally { clearTimeout(timer); }
  };
})();
