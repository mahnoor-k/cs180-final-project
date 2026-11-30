let estimator;
self.onmessage=async({data:{id,blob}})=>{
  try{
    if(!estimator){
      self.postMessage({id,type:'progress',label:'Loading depth model',progress:null});
      const {pipeline,env}=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js');
      env.allowLocalModels=false;
      env.backends.onnx.wasm.numThreads=1;
      estimator=await pipeline('depth-estimation','onnx-community/depth-anything-v2-small',{
        device:'wasm',dtype:'q8',progress_callback:event=>{
          if(event.status==='progress'&&event.file?.endsWith('.onnx'))self.postMessage({id,type:'progress',label:'Downloading depth model',progress:event.progress,loaded:event.loaded,total:event.total});
        }
      });
    }
    self.postMessage({id,type:'progress',label:'Estimating photo depth',progress:null});
    const url=URL.createObjectURL(blob);let result;
    try{result=await estimator(url);}finally{URL.revokeObjectURL(url);}
    const depth=result.depth;
    self.postMessage({id,type:'result',width:depth.width,height:depth.height,channels:depth.channels,data:depth.data},[depth.data.buffer]);
  }catch(error){estimator=null;self.postMessage({id,type:'error',message:error.message||'Depth processing failed.'});}
};
