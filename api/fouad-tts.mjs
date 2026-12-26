import { timingSafeEqual } from 'node:crypto';
export const maxDuration = 120;
export const FOuAD_VOICE = 'dc4ee8e4f0bc4099ad5be2a8431ca556';
const ORIGIN = 'https://alnuqta-social-studio.vercel.app';
export function makeHandler({env=process.env,fetcher=fetch}={}) {
 return async (req,res) => {
  res.setHeader('Cache-Control','no-store');
  const ready=Boolean(env.HEYGEN_API_KEY && env.STUDIO_PRESENTER_ACCESS_TOKEN);
  if(req.method==='GET')return res.status(200).json({ready,sessionKeySupported:true,provider:'heygen',voice:FOuAD_VOICE});
  if(req.method!=='POST')return res.status(405).json({error:'method_not_allowed'});
  if(req.headers.origin!==ORIGIN)return res.status(403).json({error:'origin_not_allowed'});
  // Session keys are never logged, persisted, or included in responses.
  const sessionKey=typeof req.headers['x-heygen-key']==='string'?req.headers['x-heygen-key'].trim():'';
  if(sessionKey.length>1024||/[\r\n]/.test(sessionKey))return res.status(400).json({error:'مفتاح الربط غير صالح.'});
  if(!sessionKey){
   if(!ready)return res.status(503).json({error:'اربط HeyGen من لوحة فؤاد لتوليد التعليق مباشرة.'});
   const got=Buffer.from(req.headers.authorization||''),expected=Buffer.from('Bearer '+env.STUDIO_PRESENTER_ACCESS_TOKEN);
   if(got.length!==expected.length||!timingSafeEqual(got,expected))return res.status(401).json({error:'رمز الوصول غير صحيح.'});
  }
  let body=req.body;try{if(typeof body==='string')body=JSON.parse(body);}catch{return res.status(400).json({error:'invalid_body'});}
  const text=typeof body?.text==='string'?body.text.trim():'';
  if(!text||text.length>10000)return res.status(400).json({error:'النص مطلوب وبحد أقصى عشرة آلاف محرف.'});
  try{
   // Free model only: never silently incur paid synthesis or retry an uncertain submission.
   const r=await fetcher('https://api.heygen.com/v3/models/audio/tts',{method:'POST',headers:{'x-api-key':sessionKey||env.HEYGEN_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({voice_id:FOuAD_VOICE,text,language:'ar',model:'heygen-voice-1-turbo-free'}),signal:AbortSignal.timeout(85000)});
   if(!r.ok)return res.status([401,402,403,429].includes(r.status)?r.status:502).json({error:r.status===402?'انتهى رصيد HeyGen المجاني. لم يُستخدم توليد مدفوع.':r.status===429?'بلغت خدمة HeyGen حد الطلبات؛ لم تتم إعادة المحاولة.':'تعذر توليد فؤاد من HeyGen؛ لم تتم إعادة المحاولة.'});
   const data=await r.json(), url=new URL((data.data||data).audio_url);
   if(url.protocol!=='https:'||!(/(^|\.)heygen\.(ai|com)$/.test(url.hostname)||/^heygen-[a-z0-9-]+\.s3(?:\.[a-z0-9-]+)?\.amazonaws\.com$/.test(url.hostname)))throw Error('invalid_audio_url');
   const audio=await fetcher(url,{signal:AbortSignal.timeout(15000),redirect:'error'});
   if(!audio.ok)throw Error('audio_download_failed');
   const bytes=Buffer.from(await audio.arrayBuffer());if(bytes.length>25*1024*1024)throw Error('audio_too_large');
   const mime=(audio.headers.get('content-type')||'').split(';')[0];
   if(!/^audio\//.test(mime)||!bytes.length)throw Error('invalid_audio');
   res.setHeader('Content-Type',mime);return res.status(200).send(bytes);
  }catch{return res.status(502).json({error:'لم يكتمل استلام صوت فؤاد. قد يكون الطلب وصل إلى HeyGen؛ تحقق قبل إعادة التوليد.'});}
 };
}
export default makeHandler();
