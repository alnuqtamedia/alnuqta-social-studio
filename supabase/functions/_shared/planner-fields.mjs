// Normalize representation only; never invent narration, facts, or timings.
export function normalizePlannerFields(plan) {
 if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return plan;
 if (typeof plan.outputType === 'string') {
  const type=plan.outputType.trim().toLowerCase();
  plan.outputType=({youtube:'video',youtube_video:'video',report:'video',shorts:'video'})[type]||type;
 }
 if (plan.subtitle == null) plan.subtitle='';
 if (!Array.isArray(plan.slides)) return plan;
 const slides=[];
 for (const scene of plan.slides) {
  if (!scene || typeof scene !== 'object' || Array.isArray(scene)) { slides.push(scene); continue; }
  if (typeof scene.duration==='string' && /^\d+(?:\.\d+)?$/.test(scene.duration.trim())) scene.duration=Number(scene.duration);
  if (typeof scene.visualType==='string') scene.visualType=scene.visualType.trim().toLowerCase();
  if (scene.visualQuery==null) scene.visualQuery='';
  // A longer editorial scene can contain several visual scenes. Preserve every
  // word and the total requested duration, rather than clipping either one.
  const n=Math.ceil(scene.duration/30), words=typeof scene.voiceover==='string'?scene.voiceover.trim().split(/\s+/).filter(Boolean):[];
  if (Number.isFinite(scene.duration) && scene.duration>30 && scene.duration<=600 && words.length>=n && n<=20) {
   for(let i=0;i<n;i++) {
    const from=Math.floor(i*words.length/n), to=Math.floor((i+1)*words.length/n);
    const part={...scene,duration:i===n-1?scene.duration-scene.duration/n*(n-1):scene.duration/n,voiceover:words.slice(from,to).join(' ')};
    if(Array.isArray(scene.graphics))part.graphics=scene.graphics.filter(g=>typeof g.anchor==='string'&&part.voiceover.includes(g.anchor));
    slides.push(part);
   }
  } else slides.push(scene);
 }
 plan.slides=slides;
 return plan;
}

export function plannerFieldErrors(plan, schema) {
 const errors=[];
 if(!schema.properties.outputType.enum.includes(plan?.outputType))errors.push('outputType');
 for(const key of ['title','subtitle'])if(typeof plan?.[key]!=='string')errors.push(key);
 if(!Array.isArray(plan?.slides)||!plan.slides.length||plan.slides.length>20)return [...errors,'slides.count'];
 plan.slides.forEach((s,i)=>{
  for(const key of ['title','voiceover','visualQuery'])if(typeof s?.[key]!=='string')errors.push(`slides[${i}].${key}`);
  if(!Number.isFinite(s?.duration)||s.duration<1||s.duration>30)errors.push(`slides[${i}].duration`);
  if(!schema.properties.slides.items.properties.visualType.enum.includes(s?.visualType))errors.push(`slides[${i}].visualType`);
 });
 return errors;
}
