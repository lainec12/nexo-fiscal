// OCR is lazy loaded: recognition is performed locally in a browser worker.
// The public CDN serves the pinned OCR engine and language model, not report files.
const version='6.0.1', base=`https://cdn.jsdelivr.net/npm/tesseract.js@${version}`;
let engine;
function loadEngine(){
 if(globalThis.Tesseract?.createWorker)return Promise.resolve(globalThis.Tesseract);
 return engine??=new Promise((resolve,reject)=>{
  const script=document.createElement('script');script.src=base+'/dist/tesseract.min.js';script.async=true;script.crossOrigin='anonymous';
  const timeout=setTimeout(()=>{script.remove();engine=null;reject(Error('Não foi possível carregar o leitor de imagens. Confira a conexão ou use a revisão manual.'))},25000);
  script.onload=()=>{clearTimeout(timeout);if(globalThis.Tesseract?.createWorker)resolve(globalThis.Tesseract);else{engine=null;reject(Error('Leitor de imagens indisponível.'))}};
  script.onerror=()=>{clearTimeout(timeout);engine=null;script.remove();reject(Error('Não foi possível carregar o OCR. Use a revisão manual ou tente novamente.'))};document.head.append(script);
 });
}
export async function createRestOcr(onProgress=()=>{}){
 const lib=await loadEngine();
 let timer,expired=false;
 const pending=lib.createWorker('por',1,{workerPath:base+'/dist/worker.min.js',corePath:'https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0',logger:m=>onProgress(m)}).then(w=>{if(expired){void w.terminate();throw Error('Tempo de preparação do OCR excedido.')}return w});
 const worker=await Promise.race([pending,new Promise((_,reject)=>{timer=setTimeout(()=>{expired=true;reject(Error('Tempo de preparação do OCR excedido. Confira a conexão e tente novamente.'))},90000)})]).finally(()=>clearTimeout(timer));
 try{await worker.setParameters({tessedit_pageseg_mode:lib.PSM.AUTO,preserve_interword_spaces:'1'})}catch(err){await worker.terminate();throw err}
 return {async read(image){const {data}=await worker.recognize(image,{}, {text:true,tsv:true});return data},close:()=>worker.terminate()};
}
export async function prepareImage(file){
 const bitmap=await createImageBitmap(file);try{
  const longest=Math.max(bitmap.width,bitmap.height),scale=Math.min(2,Math.max(0.1,Math.min(1,3600/longest)*Math.max(1,1800/longest)));
  const canvas=document.createElement('canvas');canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);const ctx=canvas.getContext('2d',{alpha:false});ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);return canvas;
 }finally{bitmap.close()}
}
