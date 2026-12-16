// Conservative document-status recognition. Unknown or ambiguous means pending.
export const normalizeStatus=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
export function classifyStatus(value){
 const s=normalizeStatus(value);
 if(!s||/\b(?:nao|solicitad[oa]|pendente|aguardando|em analise|indefinid[oa]|desconhecid[oa])\b/.test(s))return 'Pendente';
 if(/\b(?:cancelad[oa]|cancelamento efetivado|cancelamento confirmado)\b/.test(s))return 'Cancelada';
 if(/\bsubstituid[oa]\b/.test(s))return 'Substituída';
 if(/\binutilizad[oa]\b/.test(s))return 'Inutilizada';
 if(/^(?:ativa|ativo|normal|emitida|emitido|valida|valido|autorizada|autorizado|regular|ok)$/.test(s))return 'Ativa';
 return 'Pendente';
}
export const excludedStatus=s=>['Cancelada','Substituída','Inutilizada'].includes(classifyStatus(s));
// Status text is extracted only after values, or from an explicit status label;
// never infer from a company name such as "Ativa Serviços Ltda".
export function extractTextStatus(tail){
 const text=String(tail??'');
 const explicit=text.match(/\b(?:situa[cç][aã]o|status)\s*[:=]\s*(.+)$/i);
 const tailWord=text.match(/\b(?:n[aã]o\s+)?(?:cancelad[oa]|substitu[ií]d[oa]|inutilizad[oa]|ativ[oa]|normal|autorizad[oa]|emitid[oa]|regular|v[aá]lid[oa])\b/i);
 const candidate=explicit?.[1]||tailWord?.[0]||'';
 if(/\b(?:solicitad[oa]|pendente|aguardando|em an[aá]lise)\b/i.test(text))return 'Pendente';
 const s=classifyStatus(candidate);return s==='Pendente'?'':s;
}

// Only identify colored document badges in the recognized Portal Nacional NFS-e
// layout. Other municipal designs may use different meanings for the same colors.
function nationalHeader(line){
 const text=normalizeStatus(line.text);
 if(!/emiss/.test(text)||!/compet/.test(text)||!/(?:emitida por|emitido por|tomador|destinatario|prestador|municipio)/.test(text)||!/(?:pre[cg]o|valor)/.test(text))return null;
 return line.segments.find(s=>/situ[a-z]{2,5}o\b/.test(normalizeStatus(s.text)))||null;
}
function pixelKind(r,g,b){
 if(g>75&&g-r>30&&g-b>35&&g>r*1.13&&g>b*1.2)return 1;
 if(r>110&&r-g>38&&r-b>38&&r>g*1.2&&r>b*1.2)return 2;
 return 0;
}
function components(image,box){
 const {data,width,height}=image,x0=Math.max(0,Math.floor(box.x0)),x1=Math.min(width,Math.ceil(box.x1)),y0=Math.max(0,Math.floor(box.y0)),y1=Math.min(height,Math.ceil(box.y1)),w=x1-x0,h=y1-y0;
 if(w<3||h<3||w*h>250000)return [];
 const mask=new Uint8Array(w*h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=((y+y0)*width+x+x0)*4;mask[y*w+x]=pixelKind(data[i],data[i+1],data[i+2]);}
 const groups=[];
 for(let i=0;i<mask.length;i++){
  const color=mask[i];if(!color)continue;
  const queue=[i];mask[i]=0;let minX=w,maxX=0,minY=h,maxY=0;
  for(let p=0;p<queue.length;p++){
   const j=queue[p],x=j%w,y=Math.floor(j/w);minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=w||ny>=h)continue;const n=ny*w+nx;if(mask[n]===color){mask[n]=0;queue.push(n)}}
  }
  groups.push({color,count:queue.length,x0:x0+minX,x1:x0+maxX,y0:y0+minY,y1:y0+maxY});
 }
 return groups;
}
function grayDocumentNearby(image,g,h){
 const {data,width,height}=image;let count=0;
 // The status badge overlays the bottom-right of the gray document.
 const left=Math.max(0,Math.floor(g.x0-h*1.1)),right=Math.min(width,Math.ceil(g.x0+h*.25)),top=Math.max(0,Math.floor(g.y0-h*1.1)),bottom=Math.min(height,Math.ceil(g.y0+h*.35));
 for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){const i=(y*width+x)*4,r=data[i],gg=data[i+1],b=data[i+2],max=Math.max(r,gg,b),min=Math.min(r,gg,b);if(max-min<38&&min>=45&&max<=205)count++}
 return count>=Math.max(6,h*h*.11);
}
/** Return one visual status per OCR line. The image is ImageData in the exact
 * coordinate space used by OCR. Never infer when headings/row positions or
 * icon colors are missing, or when ambiguity is detected. */
export function detectPortalStatuses(lines,image){
 const result=lines.map(()=>({status:'Pendente',source:'não identificado'}));
 if(!image?.data||!image.width||!image.height||image.data.length!==image.width*image.height*4)return result;
 let header=null;
 for(let i=0;i<lines.length;i++){
  const line=lines[i],found=nationalHeader(line);
  if(found){header=found;continue}
  if(!header||!line.height||!/[0-9]{1,2}[/.][0-9]{1,2}[/.][0-9]{2,4}/.test(line.text))continue;
  const h=line.height,cx=(header.x+header.end)/2,half=Math.max(h*2.1,(header.end-header.x)*.49);
  const prev=lines[i-1],next=lines[i+1];
  const y0=Math.max(line.y-h*1.08,prev?(prev.y+line.y)/2:0),y1=Math.min(line.y+h*1.22,next?(line.y+next.y)/2:image.height);
  const candidates=components(image,{x0:cx-half,x1:cx+half,y0,y1}).filter(g=>{
   const w=g.x1-g.x0+1,b=g.y1-g.y0+1,ratio=w/b,fill=g.count/(w*b);
   return w>=h*.32&&b>=h*.32&&w<=h*1.45&&b<=h*1.45&&ratio>=.55&&ratio<=1.8&&fill>=.28&&g.count>=Math.max(8,h*h*.12)&&grayDocumentNearby(image,g,h);
  });
  if(candidates.length!==1)continue;
  const c=candidates[0];result[i]={status:c.color===2?'Cancelada':'Ativa',source:c.color===2?'ícone vermelho do Portal Nacional':'ícone verde do Portal Nacional'};
 }
 return result;
}
