import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {parseEnv} from 'node:util';

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SERVER_DIR, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const IMAGE_MODEL = 'fal-ai/flux-general';
const MESH_MODEL = 'fal-ai/hunyuan3d/v2/mini/turbo';
const MIME = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.glb': 'model/gltf-binary'
};
const styles={watercolor:'watercolor painting, textured paper, delicate pigment',realistic:'realistic photograph, detailed materials, natural lighting',clay:'3D clay render, soft studio lighting',object:'one isolated object, centered, plain white background, no text, no extra objects'};
export function imageInput(body, lora=''){
  if(typeof body.prompt!=='string'||!body.prompt.trim()||body.prompt.length>1500)throw new Error('Describe your drawing in 1–1500 characters.');
  if(typeof body.image!=='string'||!/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(body.image)||body.image.length>6_000_000)throw new Error('A PNG drawing smaller than 4 MB is required.');
  const strength=Number(body.strength??.8);
  if(!Number.isFinite(strength)||strength<.1||strength>1.5)throw new Error('Sketch strength must be between 0.1 and 1.5.');
  if(!styles[body.style])throw new Error('Choose a supported style.');
  return {prompt:`${body.prompt.trim()}. ${styles[body.style]}`,image_size:{width:1024,height:576},num_images:1,num_inference_steps:28,enable_safety_checker:true,output_format:'png',easycontrols:[{control_method_url:'hedsketch',image_url:body.image,image_control_type:'spatial',scale:strength}],...(lora?{loras:[{path:lora,scale:.8}]}:{})};
}
function trustedQueue(url){const u=new URL(url);if(u.origin!=='https://queue.fal.run')throw new Error('Unexpected provider URL.');return u.href;}
function trustedMedia(url){const u=new URL(url);if(u.protocol!=='https:'||!u.hostname.endsWith('.fal.media'))throw new Error('Unexpected output host.');return u.href;}
export function createApp({key='',keyProvider=()=>key,lora='',fetcher=fetch,root=PUBLIC_DIR}={}){
  const jobs=new Map();let submitting=false;
  async function provider(url,method='GET',body){
    const r=await fetcher(trustedQueue(url),{method,headers:{Authorization:`Key ${await keyProvider()}`,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(45000),redirect:'error'});
    if(!r.ok){const e=new Error(r.status===401||r.status===403?'Provider rejected the API key. Check fal.ai access and credits.':`Generation provider returned HTTP ${r.status}. Check credits, model availability, or try again.`);e.status=502;throw e;}
    return r.json();
  }
  return http.createServer(async(req,res)=>{
    const send=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
    try{
      // Bind locally and reject foreign browser origins, including DNS rebinding hosts.
      const host=req.headers.host||'';
      if(!/^(localhost|127\.0\.0\.1):\d+$/.test(host))return send(403,{error:'Local access only.'});
      const url=new URL(req.url,`http://${host}`);
      if(req.headers.origin && req.headers.origin!==url.origin)return send(403,{error:'Use the app from its own localhost address.'});
      if(req.method==='GET'&&url.pathname==='/api/config')return send(200,{configured:Boolean(await keyProvider()),provider:'fal.ai',imageModel:IMAGE_MODEL,meshModel:MESH_MODEL});
      if(req.method==='POST'&&url.pathname==='/api/jobs'){
        if(!await keyProvider())return send(503,{error:'Generation needs a fal.ai API key. Set FAL_KEY in .env, then refresh this page.'});
        if(submitting||[...jobs.values()].some(j=>!j.done))return send(409,{error:'A generation is already running. Wait for it to finish.'});
        if(jobs.size>=50)return send(429,{error:'Session limit reached. Save your results, then restart the server.'});
        let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>8_000_000)return send(413,{error:'Drawing is too large.'});}
        let b;try{b=JSON.parse(raw);}catch{return send(400,{error:'Invalid JSON request.'});}
        let input,model;
        if(b.kind==='image'){input=imageInput(b,lora);model=IMAGE_MODEL;}
        else if(b.kind==='mesh'){
          const image=jobs.get(b.imageJobId);
          if(!image?.done||image.kind!=='image'||!image.asset)return send(400,{error:'Generate an image before making a 3D model.'});
          input={input_image_url:image.asset,textured_mesh:Boolean(b.textured),num_inference_steps:30,octree_resolution:256};model=MESH_MODEL;
        }else return send(400,{error:'Unknown generation type.'});
        if(submitting||[...jobs.values()].some(j=>!j.done))return send(409,{error:'A generation is already running.'});
        submitting=true;
        let upstream;try{upstream=await provider(`https://queue.fal.run/${model}`,'POST',input);}finally{submitting=false;}
        const id=randomUUID();jobs.set(id,{kind:b.kind,statusUrl:trustedQueue(upstream.status_url),responseUrl:trustedQueue(upstream.response_url),created:Date.now(),done:false});
        return send(202,{id,status:'IN_QUEUE'});
      }
      const match=url.pathname.match(/^\/api\/jobs\/([a-f0-9-]+)(\/asset)?$/);
      if(match&&req.method==='GET'){
        const job=jobs.get(match[1]);if(!job)return send(404,{error:'Generation not found. Server may have restarted.'});
        if(match[2]){
          if(!job.asset)return send(409,{error:'Result is not ready.'});
          const r=await fetcher(trustedMedia(job.asset),{signal:AbortSignal.timeout(60000),redirect:'error'});
          if(!r.ok)return send(502,{error:'Could not download generated file.'});
          const bytes=Buffer.from(await r.arrayBuffer());
          res.writeHead(200,{'Content-Type':job.kind==='image'?'image/png':'model/gltf-binary','Cache-Control':'no-store','Content-Disposition':`inline; filename="painting.${job.kind==='image'?'png':'glb'}"`});return res.end(bytes);
        }
        if(!job.done){
          if(Date.now()-job.created>20*60*1000){job.done=true;job.error='Generation timed out. Check your fal.ai dashboard before retrying; the remote job may still be running.';}
          else{
            try{
              const state=await provider(job.statusUrl);
              if(state.status==='COMPLETED'){
                const out=await provider(job.responseUrl);
                if(out.has_nsfw_concepts?.some(Boolean))throw new Error('The provider blocked this result. Try a different drawing or description.');
                const asset=job.kind==='image'?out.images?.[0]?.url:out.model_mesh?.url;
                if(!asset)throw new Error('Provider did not return a generated file.');
                job.asset=trustedMedia(asset);job.done=true;
              }else if(['FAILED','CANCELED'].includes(state.status)){job.done=true;job.error='Provider could not finish this generation.';}
              else return send(200,{id:match[1],status:state.status||'IN_PROGRESS'});
            }catch(error){job.done=true;job.error=error.message;}
          }
        }
        return send(200,{id:match[1],status:job.error?'FAILED':'COMPLETED',...(job.error?{error:job.error}:{asset:`/api/jobs/${match[1]}/asset`})});
      }
      if(req.method!=='GET')return send(405,{error:'Method not allowed.'});
      let pathname = url.pathname === '/' ? '/index.html' : ['/floorprint', '/floorprint/'].includes(url.pathname) ? '/floorprint/index.html' : url.pathname;
      const safePath = path.normalize(pathname).replace(/^(\.\.[\/\\])+/, '');
      let targetPath = path.join(root, safePath);
      let rel = path.relative(root, targetPath);
      if(rel.startsWith('..') || path.isAbsolute(rel)) return send(404, {error: 'Not found.'});

      let data;
      try {
        data = await readFile(targetPath);
      } catch (err) {
        // Fallback for root-level alias requests like /style.css -> /css/style.css, /app.js -> /js/app.js
        const ext = path.extname(pathname);
        const sub = ext === '.css' ? 'css' : (['.js', '.mjs'].includes(ext) ? 'js' : '');
        if (sub) {
          const fallback = path.join(root, sub, path.basename(pathname));
          try {
            data = await readFile(fallback);
            targetPath = fallback;
          } catch {
            return send(404, {error: 'Not found.'});
          }
        } else {
          return send(404, {error: 'Not found.'});
        }
      }
      res.writeHead(200, {'Content-Type': MIME[path.extname(targetPath)] || 'text/plain', 'Cache-Control': 'no-store'});
      res.end(data);
    }catch(error){send(error.status||400,{error:error.message==='fetch failed'?'Could not reach fal.ai. Check internet access.':error.message});}
  });
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{process.loadEnvFile(path.join(ROOT,'.env'));}catch(error){if(error.code!=='ENOENT')throw error;}
  const port=Number(process.env.PORT||8002);
  const keyProvider=async()=>{
    try{return parseEnv(await readFile(path.join(ROOT,'.env'),'utf8')).FAL_KEY||process.env.FAL_KEY||'';}
    catch(error){if(error.code!=='ENOENT')throw error;return process.env.FAL_KEY||'';}
  };
  const server=createApp({keyProvider,lora:process.env.FAL_LORA_PATH||''});
  server.requestTimeout=120000;
  server.on('error',e=>{console.error(`Could not start server: ${e.message}`);process.exitCode=1;});
  server.listen(port,'127.0.0.1',()=>console.log(`AirPen: http://127.0.0.1:${port}\nGeneration ${process.env.FAL_KEY?'configured':'needs FAL_KEY in .env'}. Keep this window open.`));
}
