import {shareToReality} from './realityShare.js';
const $=id=>document.getElementById(id);
let busy=false, configured=false, lastRequest=null, currentImage=null;
function message(text){$('generationStatus').textContent=text;}
function controls(){
  $('generate').disabled=busy||!configured;
  $('retry').disabled=busy||!configured||!lastRequest;
  $('accept').disabled=busy||!currentImage;
  $('make3d').disabled=busy||!configured||!currentImage;
  $('sendGenerated').disabled=busy||!currentImage;
}
async function api(url,options){
  const response=await fetch(url,options);let data;
  try{data=await response.json();}catch{throw new Error('AI server unavailable. Run npm run dev and open port 8002.');}
  if(!response.ok)throw new Error(data.error||`Request failed (${response.status}).`);
  return data;
}
async function run(input){
  busy=true;controls();message('Submitting generation… You can keep drawing.');
  try{
    const {id}=await api('/api/jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
    const started=Date.now();
    for(;;){
      await new Promise(resolve=>setTimeout(resolve,2000));
      const job=await api(`/api/jobs/${id}`);
      if(job.status==='FAILED')throw new Error(job.error||'Generation failed.');
      if(job.status==='COMPLETED')return job;
      message(`${job.status==='IN_QUEUE'?'Waiting for a GPU':'Generating'}. ${Math.round((Date.now()-started)/1000)} seconds. Keep this page open.`);
    }
  }finally{busy=false;controls();}
}
async function generate(request){
  try{
    const result=await run(request);
    const image=new Image();image.src=result.asset;await image.decode();
    currentImage=result;
    $('generatedImage').src=result.asset;$('imageResult').hidden=false;$('meshResult').hidden=true;
    $('accept').textContent='Accept image';$('imageDownload').href=result.asset;
    message('Preview ready. Accept it, retry the same sketch, or convert it to 3D.');
  }catch(error){message(error.message);}
  finally{controls();}
}
export function setupGeneration(snapshot){
  $('generate').onclick=()=>{
    if(busy)return;
    const prompt=$('generationPrompt').value.trim();if(!prompt){message('Describe what your drawing represents first.');$('generationPrompt').focus();return;}
    const image=snapshot();if(!image){message('Draw something on the canvas first.');return;}
    lastRequest={kind:'image',image,prompt,style:$('generationStyle').value,strength:Number($('sketchStrength').value)};
    generate(lastRequest);
  };
  $('retry').onclick=()=>{if(!busy&&lastRequest)generate(lastRequest);};
  $('accept').onclick=()=>{
    $('accept').textContent='Accepted ✓';
    message('Image accepted. Download PNG to keep it. Your original drawing remains editable above.');
  };
  $('sendGenerated').onclick=async()=>{
    if(!currentImage)return;
    try{
      await shareToReality(fetch(currentImage.asset).then(response=>{
        if(!response.ok)throw new Error('Could not download the generated image from AirPen.');
        return response.blob();
      }),'airpen-generated.png',true);
      message('Generated image sent to Reality Studio. Pinch it to move, or use two hands to resize and rotate.');
    }catch(error){message(error.message);}
  };
  $('make3d').onclick=async()=>{
    if(busy||!currentImage)return;
    try{
      const result=await run({kind:'mesh',imageJobId:currentImage.id,textured:$('textured').checked});
      $('meshResult').hidden=false;$('meshDownload').href=result.asset;
      const viewer=$('modelViewer');
      viewer.setAttribute('src',result.asset);
      message('3D model ready. Drag to rotate, scroll to zoom, or download GLB.');
    }catch(error){message(error.message);}finally{controls();}
  };
  $('modelViewer').addEventListener('error',()=>message('The 3D preview could not load. Try downloading the GLB and opening it in Blender.'));
  api('/api/config').then(config=>{
    configured=config.configured;
    message(configured?'Ready. Generation sends your sketch and prompt to fal.ai and uses account credits.':'Setup needed: copy .env.example to .env, add FAL_KEY, then refresh this page. Drawing works without a key.');controls();
  }).catch(()=>{message('Start the AI server with npm run dev, then open http://127.0.0.1:8002.');controls();});
  controls();
}
