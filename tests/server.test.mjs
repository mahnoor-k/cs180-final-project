import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createApp,imageInput} from '../server/server.mjs';
const drawing='data:image/png;base64,aGVsbG8=';
const input={kind:'image',prompt:'A vase',style:'object',strength:.8,image:drawing};
async function withApp(options,run){
  const app=createApp(options);await new Promise(r=>app.listen(0,'127.0.0.1',r));
  try{await run(`http://127.0.0.1:${app.address().port}`);}finally{await new Promise(r=>app.close(r));}
}
const post=body=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
test('sketch guidance and optional compatible LoRA reach provider input',()=>{
  const out=imageInput(input,'https://example.com/style.safetensors');assert.equal(out.easycontrols[0].image_url,drawing);assert.equal(out.easycontrols[0].control_method_url,'hedsketch');assert.equal(out.loras.length,1);assert.equal(out.enable_safety_checker,true);
  assert.throws(()=>imageInput({...input,strength:Infinity}));assert.throws(()=>imageInput({...input,prompt:''}));assert.throws(()=>imageInput({...input,image:'https://localhost/private'}));
});
test('missing credentials reported without pretending generation succeeded',async()=>withApp({},async base=>{
  assert.equal((await (await fetch(base+'/api/config')).json()).configured,false);
  assert.equal((await fetch(base+'/api/jobs',post(input))).status,503);
}));
test('static server serves public assets safely and refuses secrets and foreign origins',async()=>withApp({key:'secret'},async base=>{
  assert.equal((await fetch(base+'/')).status,200);
  assert.equal((await fetch(base+'/css/style.css')).status,200);
  assert.equal((await fetch(base+'/js/app.js')).status,200);
  assert.equal((await fetch(base+'/style.css')).status,200);
  assert.equal((await fetch(base+'/.env')).status,404);
  assert.equal((await fetch(base+'/server.mjs')).status,404);
  assert.equal((await fetch(base+'/../server/server.mjs')).status,404);
  assert.equal((await fetch(base+'/api/jobs',{...post(input),headers:{Origin:'https://foreign.example'}})).status,403);
}));
test('image to mesh queue lifecycle and same-origin asset download',async()=>{
  const calls=[];
  await withApp({key:'secret',fetcher:async(url,opts)=>{
    calls.push([url,opts]);
    if(url.startsWith('https://v3.fal.media/'))return new Response('generated-bytes');
    if(opts.method==='POST')return Response.json({status_url:'https://queue.fal.run/app/requests/a/status',response_url:'https://queue.fal.run/app/requests/a'});
    if(url.endsWith('/status'))return Response.json({status:'COMPLETED'});
    const isMesh=calls.some(([u])=>u.includes('hunyuan3d'));
    return Response.json(isMesh?{model_mesh:{url:'https://v3.fal.media/model.glb'}}:{images:[{url:'https://v3.fal.media/image.png'}]});
  }},async base=>{
    const image=await (await fetch(base+'/api/jobs',post(input))).json();assert.ok(image.id);
    assert.equal((await fetch(base+'/api/jobs',post(input))).status,409);
    const ready=await (await fetch(base+'/api/jobs/'+image.id)).json();assert.equal(ready.status,'COMPLETED');
    assert.equal(await (await fetch(base+ready.asset)).text(),'generated-bytes');
    const mesh=await (await fetch(base+'/api/jobs',post({kind:'mesh',imageJobId:image.id,textured:false}))).json();
    assert.equal((await (await fetch(base+'/api/jobs/'+mesh.id)).json()).status,'COMPLETED');
    const meshCall=calls.find(([u])=>u.includes('hunyuan3d'));assert.equal(JSON.parse(meshCall[1].body).input_image_url,'https://v3.fal.media/image.png');
  });
});
test('provider failures surface and allow a subsequent retry',async()=>withApp({key:'secret',fetcher:async()=>new Response('',{status:401})},async base=>{
  const r=await fetch(base+'/api/jobs',post(input));assert.equal(r.status,502);assert.match((await r.json()).error,/API key/);
  assert.equal((await fetch(base+'/api/jobs',post(input))).status,502);
}));
test('blocked output fails without exposing a media asset',async()=>withApp({key:'secret',fetcher:async(url,o)=>{
  if(o.method==='POST')return Response.json({status_url:'https://queue.fal.run/x/status',response_url:'https://queue.fal.run/x/result'});
  return Response.json(url.endsWith('status')?{status:'COMPLETED'}:{has_nsfw_concepts:[true],images:[{url:'https://v3.fal.media/blocked.png'}]});
}},async base=>{const j=await (await fetch(base+'/api/jobs',post(input))).json();const r=await (await fetch(base+'/api/jobs/'+j.id)).json();assert.equal(r.status,'FAILED');assert.equal(r.asset,undefined);}));
