import {fields,suggestMapping} from './saam-municipal.mjs?v=20261216-status';
import {classifyStatus,excludedStatus,extractTextStatus,detectPortalStatuses} from './saam-status.mjs?v=20261216';

// A draft is always reviewed by the operator before any fiscal records are created.
const keys=['date','month','number','participant','name','amount','city','uf','municipality','status','description','street','addressNumber','district','complement'];
const headers=keys.map(key=>fields.find(([k])=>k===key)[1]);
const mapping=Object.fromEntries(fields.map(([k])=>[k,keys.indexOf(k)]));
const DATE=/\b(?:\d{1,2}[/.]\d{1,2}[/.](?:\d{4}|\d{2})|\d{4}-\d{2}-\d{2})\b/;
const PERIOD=/(?<![\d/.])(?:0[1-9]|1[0-2])\/\d{4}(?![\d/.])/;
const TIME=/\b(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?\b/;
const DOC=/(?<![\dA-Z])(?:[\dA-Z]{2}\.[\dA-Z]{3}\.[\dA-Z]{3}\/[\dA-Z]{4}-\d{2}|[\dA-Z]{12}\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2}|\d{11})(?![\dA-Z])/;
const MONEY=/(?<![\d.,])(?:R\$\s*)?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}(?!\d)/g;
const toRow=obj=>keys.map(k=>String(obj[k]??''));
export function createRestDraft(notes=[]){
 return {headers:[...headers],rows:notes.map(n=>toRow(n)),mapping:{...mapping},isPdf:true,isDraft:true};
}
export function draftFromLegacy(parsed){return createRestDraft(parsed.notes.map(n=>({date:n.date,number:n.number,participant:n.id,name:n.name,amount:n.amount.toFixed(2).replace('.',','),status:n.status||'',description:'NFS-e '+n.number,...n.address})));}

// Recognize positional text from OCR TSV, without assuming a municipality or tax rate.
export function readOcrTsv(tsv){
 const words=String(tsv??'').split(/\r?\n/).slice(1).flatMap(line=>{const c=line.split('\t');if(c[0]!=='5'||!c[11]?.trim())return [];const [left,top,width,height,conf]=c.slice(6,11).map(Number);return Number.isFinite(left+top+width+height+conf)&&height>0&&width>0?[{text:c.slice(11).join('\t'),left,top,width,height,conf}]:[]});
 const lines=[];
 for(const w of words.sort((a,b)=>(a.top+a.height/2)-(b.top+b.height/2)||a.left-b.left)){
  const center=w.top+w.height/2;let line=lines.find(l=>Math.abs(l.center-center)<=Math.max(3,Math.min(l.height,w.height)*0.5));
  if(!line){line={center,height:w.height,words:[]};lines.push(line)}line.words.push(w);
 }
 return lines.sort((a,b)=>a.center-b.center).map(l=>{
  const words=l.words.sort((a,b)=>a.left-b.left),segments=[];
  const widths=words.map(w=>w.width/Math.max(1,w.text.length)).sort((a,b)=>a-b),char=widths[Math.floor(widths.length/2)]||8;
  for(const w of words){const p=segments.at(-1);if(p&&w.left-p.end<Math.max(8,2.15*char)){p.text+=' '+w.text;p.end=w.left+w.width;p.conf=Math.min(p.conf,w.conf)}else segments.push({text:w.text,x:w.left,end:w.left+w.width,conf:w.conf});}
  return {text:words.map(w=>w.text).join(' '),segments,y:l.center,height:l.height};
 });
}
export function draftFromPositioned(lines,direction='tomados'){
 const values=[],sourceLines=[];let header, map;
 for(const [sourceIndex,line] of lines.entries()){
  const candidate=suggestMapping(line.segments.map(s=>s.text),direction);
  if(['date','number','participant','name','amount'].every(k=>candidate[k]>=0)){header=line.segments;map=candidate;continue}
  if(!header||(!DATE.test(line.text)&&!DOC.test(line.text)))continue;
  const cells=header.map(()=>[]);
  for(const span of line.segments){let col=0;for(let j=1;j<header.length;j++){const cutoff=(header[j-1].end+header[j].x)/2;if(span.x>=cutoff)col=j;else break}cells[col].push(span.text)}
  const obj=Object.fromEntries(keys.map(k=>[k,map[k]>=0?cells[map[k]].join(' '):'']));
  // If a wide OCR span straddled columns, retain free-text fallback rather than silently invent values.
  if(!DATE.test(obj.date)||!DOC.test(obj.participant))continue;
  values.push(obj);sourceLines.push(sourceIndex);
 }
 return values.length?{...createRestDraft(values),sourceLines}:null;
}

// Generic report lines (or pasted text): only unambiguous fields are suggested.
// In particular, a row with multiple monetary columns is not treated as gross by default.
export function extractRestHeader(text){
 const lines=String(text??'').split(/\r?\n/),first=lines.findIndex(line=>DATE.test(line)&&DOC.test(line)),header=lines.slice(0,first<0?lines.length:first).join('\n');
 const candidates=[...header.matchAll(new RegExp('(?:CNPJ(?:\\s+(?:da empresa|declarante|do contribuinte))?)\\s*[:=]\\s*('+DOC.source+')','gi'))].map(m=>m[1].replace(/[.\/-]/g,''));
 const countText=String(text??'');const count=countText.match(/Total\s+de\s+(\d+)\s+(?:registros|notas)\b/i)?.[1]||countText.match(/Total\s+Registros\s*:\s*(\d+)\b/i)?.[1];
 const totals=[...String(text??'').matchAll(/Total\s+(?:Geral|bruto(?:\s+ativo)?)\s*:\s*R\$\s*([\d.]+,\d{2})/gi)].map(m=>m[1]);
 return {company:new Set(candidates).size===1?candidates[0]:'',count:count||'',total:new Set(totals).size===1?totals[0]:''};
}
function expandedDate(date,period){
 const d=date.replace(/\./g,'/');if(!/\/\d{2}$/.test(d))return d;
 const yy=d.slice(-2);if(!period)return '';const base=Number(period.slice(3)),years=[base-1,base,base+1].filter(y=>String(y).slice(-2)===yy);return years.length===1?d.slice(0,-2)+years[0]:'';
}
export function draftFromText(text){
 const notes=[],sourceLines=[],national=/notas\s+(?:recebidas|emitidas)|emitida\s+por|pre[cçg]o\s+servi[cçg]o/i.test(text);
 for(const [sourceIndex,original] of String(text??'').split(/\r?\n/).entries()){
  const line=original.trim();if(!line)continue;
  const date=line.match(DATE),doc=line.match(DOC);if(!date||!doc)continue;const docs=[...line.matchAll(new RegExp(DOC.source,'g'))];
  if(/^(?:cnpj|cpf|empresa|declarante|contribuinte)\s*[:\-]/i.test(line))continue;
  const period=line.match(PERIOD)?.[0]||'',time=line.match(TIME)?.[0]||'';const between=line.slice(date.index+date[0].length,doc.index),before=line.slice(0,Math.min(date.index,doc.index));
  const explicit=line.match(/\b(?:n(?:[º°o.]|[uú]mero)?\s*(?:da\s*)?(?:nfs[\s-]?e|nota)|n[º°])\s*[:#-]?\s*(\d[\w/-]*)\b/i);
  let candidates=(date.index<doc.index?before+' '+between:before).replace(DATE,'').replace(PERIOD,'').replace(TIME,'').match(/\b\d{1,12}\b/g)||[];
  const number=explicit?.[1]||(!national&&candidates.length===1?candidates[0]:'');
  const after=line.slice(doc.index+doc[0].length),money=[...after.matchAll(MONEY)],gross=after.match(/\b(?:valor\s+(?:bruto|dos servi[cç]os|do servi[cç]o)|vl\.?\s*bruto)\s*[:=]?\s*(?:R\$\s*)?((?:\d{1,3}(?:\.\d{3})+|\d+),\d{2})/i);
  const amount=gross?.[1]||(money.length===1?money[0][0].replace(/^R\$\s*/,''):'');
  const nameEnd=money.length?money[0].index:after.length;
  let name=after.slice(0,nameEnd).replace(/\b(?:valor\s+(?:bruto|dos servi[cç]os|do servi[cç]o)|vl\.?\s*bruto)\s*[:=]?\s*$/i,'').replace(/^[\s:;-]+|[\s:;-]+$/g,'');
  // Only split a city explicitly labeled; location of the issuing municipality is not the participant's city.
  const cityMatch=name.match(/\b(?:munic[ií]pio|cidade)\s*:\s*([^;|]+?)\s*[-/]\s*([A-Z]{2})\b/i);
  if(cityMatch)name=name.replace(cityMatch[0],'').trim();
  if(!/[A-Za-zÀ-ÿ]/.test(name)||name.length>180)name='';
  notes.push({date:expandedDate(date[0],period),month:period,number,participant:docs.length===1?doc[0]:'',name,amount,status:extractTextStatus(money.length?after.slice(money.at(-1).index+money.at(-1)[0].length):''),description:!number&&national?'NFS-e — emissão em '+expandedDate(date[0],period)+(time?' às '+time:'')+' (número não exibido)':'',city:cityMatch?.[1]||'',uf:cityMatch?.[2]?.toUpperCase()||''});sourceLines.push(sourceIndex);
 }
 return {...createRestDraft(notes),sourceLines};
}

export function draftFromOCR(data,direction='tomados',image=null){
 const lines=readOcrTsv(data.tsv),positioned=draftFromPositioned(lines,direction);
 const text=lines.length?lines.map(l=>l.text).join('\n'):String(data.text??'');
 const draft=positioned||draftFromText(text),visual=detectPortalStatuses(lines,image);
 const statusSources=draft.rows.map((row,index)=>{
   const fromText=classifyStatus(row[draft.mapping.status]),fromIcon=visual[draft.sourceLines[index]]||{status:'Pendente'};
   // Explicit negative evidence always wins over positive evidence.
   if(excludedStatus(fromText)){row[draft.mapping.status]=fromText;return 'texto do relatório';}
   if(excludedStatus(fromIcon.status)){row[draft.mapping.status]=fromIcon.status;return fromIcon.source;}
   if(fromText==='Ativa'){row[draft.mapping.status]=fromText;return 'texto do relatório';}
   if(fromIcon.status==='Ativa'&&fromText==='Pendente'&&!String(row[draft.mapping.status]||'').trim()){row[draft.mapping.status]='Ativa';return fromIcon.source;}
   row[draft.mapping.status]='Pendente';return 'a conferir';
 });
 return {...draft,statusSources,text,header:extractRestHeader(text),confidence:Number.isFinite(data.confidence)?data.confidence:null};
}
