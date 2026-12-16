import {fields as municipalFields,suggestMapping,parseMunicipalRows,extractPdfTable} from './saam-municipal.mjs?v=20261216-status';
import {createRestDraft,draftFromLegacy,draftFromText,draftFromOCR,extractRestHeader} from './saam-rest.mjs?v=20261216-status';
import {classifyStatus,excludedStatus,extractTextStatus} from './saam-status.mjs?v=20261216';
import {mostrarPrestadores} from './prestadores.mjs?v=pdf1';
import {loadMunicipalities,resolveMunicipality} from './municipios.mjs?v=20261111-ibge';
import {parseSaamXml,prepareSaamXml} from './saam-xml.mjs?v=20261111-cnpj';
const f100Headers = [
  'Mês de Referência','Empresa Declarante','Ind. Operação','Código do Participante','Cód. Produto',
  'Data da Operação','Valor Operação','CST PIS','Valo BC PIS','Alíq. PIS','Valor Pis',
  'CST COFINS','Valor BC COFINS','Alíq. COFINS','Valor COFINS','Natureza BC','Origem Crédito',
  'Cód. Conta Analitica','Cód. Centro Custos','Descrição Operação'
];

const cnpjPattern = /[0-9A-Z]{2}\.[0-9A-Z]{3}\.[0-9A-Z]{3}\/[0-9A-Z]{4}-\d{2}|[0-9A-Z]{12}\d{2}/i;
const documentId = new RegExp(cnpjPattern.source + '|\\d{3}\\.\\d{3}\\.\\d{3}-\\d{2}|\\d{11}', 'i');
const cleanDocument = value => value.toUpperCase().replace(/[./-]/g,'');
const digits = value => String(value ?? '').replace(/\D/g, '');
const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const standardColumns = [4,7,9,11,13,15,16,17,18];

export function templateDefaults(rows) {
  const defaults = new Map();
  if (!rows.length) return defaults;
  for (const column of standardColumns) {
    const value = String(rows[0][column] ?? '').trim();
    if (value && rows.every(row => String(row[column] ?? '').trim() === value)) defaults.set(column,value);
  }
  return defaults;
}

function companyFromBook(lines) {
  const header = lines.join('\n').split(/Dt\.\s*(?:Compet[eê]ncia|Emiss[aã]o)/i)[0].split('\n');
  const candidates = new Set();
  for (const [index,line] of header.entries()) {
    const label = line.match(/\bCNPJ\b(?!\s*(?:do\s+)?(?:prestador|tomador))/i);
    if (!label) continue;
    const nearby = [line.slice(label.index+label[0].length),...header.slice(index+1,index+4)].join(' ');
    const id = nearby.match(new RegExp('\\b(?:'+cnpjPattern.source+')\\b','i'))?.[0];
    if (id) candidates.add(cleanDocument(id));
  }
  if (candidates.size!==1) throw new Error('Não consegui identificar um único CNPJ da empresa declarante no cabeçalho do Livro.');
  return [...candidates][0];
}

export function parseServices(lines) {
  const text = lines.join('\n');
  if (!/servi[cç]os contratados/i.test(text)) throw new Error('Selecione o Livro de ISSQN de Serviços Contratados.');
  const ownId = companyFromBook(lines);
  const pattern = new RegExp('^(\\d{2}/\\d{2}/\\d{4})\\s+(?:NFS-e|Nota Fiscal de S).*?\\s+(\\d+)\\s+(' + documentId.source + ')\\s+(.+?)\\s+R\\$\\s*([\\d.,]+)', 'i');
  const notes = lines.map(line => line.trim()).flatMap(line=>{
    const match=line.match(pattern);if(!match)return [];const [, date, number, document, name, value]=match,id=cleanDocument(document);
    return [{date,number,id,name,operation:'0',provider:{id,name},amount:Number(value.replace(/\./g,'').replace(',','.')),status:extractTextStatus(line.slice(match[0].length))}];
  });
  const expected = text.match(/Total Registros\s*:\s*(\d+)/i)?.[1];
  const expectedTotal = text.match(/Total Geral\s*:\s*R\$\s*([\d.,]+)/i)?.[1];
  const cents = notes.reduce((sum, note) => sum + Math.round(note.amount * 100), 0);
  if (!notes.length || (expected && notes.length !== Number(expected)) ||
      (expectedTotal && cents !== Number(digits(expectedTotal)))) {
    throw new Error('A leitura não fechou com o relatório. Confira se o PDF tem texto selecionável e se é o modelo de Goiânia.');
  }
  return {notes, ownId, cents};
}

const pisPercent = 1.65;
const cofinsPercent = 7.6;
const defaultRates = [{divisor:100,places:2},{divisor:100,places:2}];
const saved0150Key = 'nexofiscal-saam-0150-layout-v1';
const standard0150Headers = [
  'Mês de Referência','Empresa Declarante','Código do Participante','Nome','Código do País',
  'CNPJ','CPF','IE','Suframa','Endereço','Número do Imóvel','Complemento','Bairro','Código do Munícipio'
];
export function templateRateOptions(rows) {
  return [[8,9,10],[12,13,14]].map(([base,rate,tax])=>{
    const samples=rows.filter(row=>[base,rate,tax].every(i=>String(row[i]??'').trim()&&Number.isFinite(Number(row[i])))&&Number(row[base])*Number(row[rate])!==0);
    const matches=divisor=>samples.filter(row=>Math.abs(Number(row[base])*Number(row[rate])/divisor-Number(row[tax]))<=0.010001).length;
    const places=Math.min(5,Math.max(2,...samples.map(row=>String(row[tax]).split('.')[1]?.length||0)));
    return {divisor:matches(1)>matches(100)?1:100,places};
  });
}

export function contributionValues(amount, pisRate=pisPercent, cofinsRate=cofinsPercent, options=defaultRates) {
  const cents = Math.round(amount * 100);
  const calculate = (rate,{divisor,places}) => {
    const value = Number(String(rate).replace(',','.'));
    const scale=10**places;
    return String(rate).trim() && Number.isFinite(value) ? Math.round(cents*value*scale/(divisor*100))/scale : '';
  };
  return [calculate(pisRate,options[0]),calculate(cofinsRate,options[1])];
}

function setup(root) {
  const get = id => root.querySelector('#'+id);
  const status = get('saam-status');
  const grids = {f100:get('saam-f100-grid'), p150:get('saam-0150-grid')};
  let records = [];
  let selected = [];
  let participants = [];
  let template = {
    name:'Sheet0',headers:standard0150Headers,defaults:new Map([[4,1058]]),rows:[]
  };
  // Shared fields from the reference model, without its transactions.
  let f100Defaults = new Map([
    [7,'50'],[9,pisPercent],[11,'50'],[13,cofinsPercent],
    [15,'03'],[16,'0'],[17,'1']
  ]);
  let rateOptions = [{divisor:100,places:5},{divisor:100,places:4}];
  let companyCnpj = '';
  let f100Name = 'Sheet0';
  let f100Columns = f100Headers;
  let workbookLibrary;
  const modelStatus = get('saam-template-0150-status');
  try {
    const saved = JSON.parse(globalThis.localStorage.getItem(saved0150Key));
    if (saved) {
      template = {...saved,defaults:new Map(saved.defaults),rows:[]};
      modelStatus.textContent = 'Modelo 0150 salvo neste navegador.';
    }
  } catch {
    // The file can still be loaded when browser storage is unavailable.
  }

  function xlsx() {
    if (globalThis.XLSX) return Promise.resolve(globalThis.XLSX);
    if (!workbookLibrary) workbookLibrary = new Promise((resolve,reject) => {
      const script = document.createElement('script');
      script.src = './vendor/xlsx.full.min.js';
      script.onload = () => resolve(globalThis.XLSX);
      script.onerror = () => { workbookLibrary = null; reject(new Error('Não foi possível abrir o componente de planilhas.')); };
      document.head.append(script);
    });
    return workbookLibrary;
  }

  async function action(callback) {
    try { await callback(); } catch (error) { status.textContent = error.message; }
  }

  const derived = [8,10,12,14];
  function recalculate(row) {
    const value = String(row[6] ?? '');
    const amount = Number(value.includes(',') ? value.replace(/\./g,'').replace(',','.') : value);
    const base = value && Number.isFinite(amount) ? amount : '';
    const [pis,cofins] = base === '' ? ['',''] : contributionValues(base,row[9],row[13],rateOptions);
    [row[8],row[10],row[12],row[14]] = [base,pis,base,cofins];
  }
  function render(grid, headers, rows, selection) {
    const table = document.createElement('table');
    const title = table.createTHead().insertRow();
    for (const label of selection ? ['Incluir', ...headers] : headers) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = label;
      title.append(th);
    }
    const body = table.createTBody();
    rows.forEach((row,index) => {
      const tr = body.insertRow();
      if (selection) {
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = selection[index];
        checkbox.setAttribute('aria-label', 'Incluir linha '+(index+1));
        checkbox.onchange = () => { selection[index] = checkbox.checked; };
        tr.insertCell().append(checkbox);
      }
      headers.forEach((header,column) => {
        const input = document.createElement('input');
        input.value = row[column] ?? '';
        input.setAttribute('aria-label', header+', linha '+(index+1));
        input.readOnly = grid === grids.f100 ? column === 1 || derived.includes(column) : /empresa declarante|cnpj.*declarante/.test(normalize(header));
        input.onchange = () => {
          row[column] = input.value.trim();
          if (grid !== grids.f100 || ![6,9,13].includes(column)) return;
          recalculate(row);
          for (const index of [8,10,12,14]) tr.cells[index+1].firstElementChild.value = row[index];
        };
        input.oninput = input.onchange;
        tr.insertCell().append(input);
      });
    });
    grid.replaceChildren(table);
  }

  function fields0150() {
    return template.headers.map(header => {
      const label = normalize(header);
      if (/empresa declarante|cnpj.*declarante/.test(label)) return 'company';
      if (/mes.*referencia/.test(label)) return 'month';
      if (/cod.*part|^codigo$/.test(label)) return 'code';
      if (/razao|nome/.test(label)) return 'name';
      if (/cnpj.*cpf|cpf.*cnpj/.test(label)) return 'id';
      if (/cnpj/.test(label)) return 'cnpj';
      if (/cpf/.test(label)) return 'cpf';
      if (/cod.*pais/.test(label)) return 'country';
      if (/cod.*munic/.test(label)) return 'municipality';
      if (/^ie$|inscricao.*estadual/.test(label)) return 'ie';
      if (/complemento/.test(label)) return 'complement';
      if (/bairro/.test(label)) return 'district';
      if (/numero.*imovel|^numero$/.test(label)) return 'number';
      if (/endereco|logradouro/.test(label)) return 'street';
      return '';
    });
  }

  function renderParticipants() {
    const fields = fields0150();
    const nameIndex=fields.indexOf('name');
    const sourceById=new Map(template.rows.map(row=>{
      const id=fields.map((field,i)=>['id','cnpj','cpf'].includes(field)?String(row[i]??'').trim().toUpperCase().replace(/[.\/-]/g,''):'').find(Boolean);
      return [id,row];
    }).filter(([id])=>id));
    for (const p of participants) {
      const source=sourceById.get(p.basic[2]);
      p.row ??= fields.map((field,i) => ({
        company:companyCnpj, month:p.month||'', code:p.basic[0], name:(p.address?p.basic[1]:'')||source?.[nameIndex]||p.basic[1], id:p.basic[2],
        cnpj:p.basic[2].length===14?p.basic[2]:'', cpf:p.basic[2].length===11?p.basic[2]:'',...p.address, municipality:p.verifiedMunicipality||p.address?.municipality
      })[field] ?? (source?.[i]||(field==='municipality'?'':template.defaults.get(i))||''));
    }
    render(grids.p150,template.headers,participants.map(p => p.row));
  }

  async function readTemplate(file, kind) {
    const lib = await xlsx();
    const book = lib.read(await file.arrayBuffer(),{type:'array'});
    const name = book.SheetNames[0];
    const sheet = book.Sheets[name];
    const rows = lib.utils.sheet_to_json(sheet,{header:1,defval:'',blankrows:false});
    const headers = rows[0]?.map(String) || [];
    const valid = kind === 'f100'
      ? headers.length === f100Headers.length && headers.every((h,i) => normalize(h.trim()) === normalize(f100Headers[i]))
      : headers.some(h => /cnpj|cpf/i.test(h)) && headers.some(h => /nome|raz[aã]o/i.test(h));
    if (!valid) throw new Error('O cabeçalho não corresponde ao modelo '+(kind === 'f100'?'F100':'0150')+' do SAAM.');
    const data=rows.slice(1);
    const defaults=kind==='f100'?templateDefaults(data):new Map(headers.flatMap((header,i)=>{
      if(!/cod.*(pais|munic)/.test(normalize(header)))return [];
      const value=data[0]?.[i];
      return String(value??'').trim()&&data.every(row=>String(row[i])===String(value))?[[i,value]]:[];
    }));
    return {headers,name,defaults,rows:data};
  }

  get('saam-pdf').onchange = event => {const files=[...event.target.files];event.target.value='';void importRest(files)};

  // Universal municipal import: all extraction produces reviewable draft records.
  const municipalStatus=get('saam-municipal-status'),municipalMap=get('saam-municipal-map'),restSource=get('saam-rest-source'),restDrop=get('saam-rest-drop');
  let municipalData=null,restBusy=false,sourceURLs=[];
  const clearSources=()=>{for(const url of sourceURLs)URL.revokeObjectURL(url);sourceURLs=[];restSource.replaceChildren()};
  const isImage=f=>f.type.startsWith('image/')||/\.(?:jpe?g|png|webp|bmp)$/i.test(f.name);
  function showText(text,allowReextract=true){
    if(!text)return;
    const details=document.createElement('details'),summary=document.createElement('summary');summary.textContent='Texto reconhecido (conferência)';
    const area=document.createElement('textarea');area.className='field';area.rows=8;area.style.width='100%';area.value=text;area.readOnly=!allowReextract;area.setAttribute('aria-label','Texto reconhecido do relatório REST');
    const btn=document.createElement('button');btn.type='button';btn.className='field';btn.textContent='Reextrair do texto editado';btn.onclick=()=>{municipalData={...draftFromText(area.value),isPdf:true};if(!municipalData.rows.length)municipalData.rows.push(municipalData.headers.map(()=>''));drawMunicipalMap();municipalStatus.textContent='Rascunho atualizado. Confira as linhas contra o original.'};details.append(summary,area);if(allowReextract)details.append(btn);else{const note=document.createElement('p');note.className='fine';note.textContent='Corrija os campos na tabela abaixo para preservar a situação reconhecida na imagem.';details.append(note)}restSource.append(details);
  }
  function showImages(files){
    if(!files.length)return;const details=document.createElement('details'),summary=document.createElement('summary');summary.textContent='Ver fotos originais ('+files.length+')';details.append(summary);
    for(const file of files){const url=URL.createObjectURL(file);sourceURLs.push(url);const img=document.createElement('img');img.src=url;img.alt='Relatório enviado: '+file.name;img.style.cssText='display:block;max-width:100%;max-height:650px;object-fit:contain;margin:12px 0;border-radius:8px';details.append(img)}
    restSource.append(details);
  }
  get('saam-municipal-model').onclick=()=>{
    const side=get('saam-xml-direction').value==='prestados'?'tomador':'prestador';
    const header='Data de competência;Número da NFSe;CNPJ do '+side+';Nome do '+side+';Valor bruto do serviço;CNPJ declarante;Município do '+side+';UF do '+side+';Código IBGE do '+side+';Situação;Descrição';
    const url=URL.createObjectURL(new Blob(['\ufeff'+header+'\n'],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='modelo-municipal-f100.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  function manualDraft(message='Preencha os campos visíveis no relatório e confira os dados.'){
    municipalData=createRestDraft();municipalData.rows.push(municipalData.headers.map(()=>''));drawMunicipalMap();municipalStatus.textContent=message;
  }
  get('saam-rest-manual').onclick=()=>{if(!restBusy){clearSources();manualDraft()}};
  async function importRest(files){
    if(restBusy||!files.length)return;
    if(files.length>25||files.some(f=>f.size>40*1024*1024)){municipalStatus.textContent='Use até 25 imagens ou um arquivo de até 40 MiB por vez.';return}
    const images=files.every(isImage);
    if(files.length>1&&!images){municipalStatus.textContent='Envie uma planilha ou PDF por vez; várias fotos podem ser enviadas juntas.';return}
    restBusy=true;municipalMap.replaceChildren();municipalData=null;clearSources();municipalStatus.textContent='Lendo o arquivo…';
    const direction=get('saam-xml-direction').value,force=get('saam-rest-force-ocr').checked;
    let engine=null,recognized=[],confidence=[],draftRows=[],statusSources=[],ocrLabel='';
    const readImage=async (canvas,label)=>{
      ocrLabel=label;municipalStatus.textContent='Preparando leitor OCR · '+label+'…';
      const {createRestOcr}=await import('./saam-ocr.mjs?v=20261216');
      engine??=await createRestOcr(m=>{municipalStatus.textContent=ocrLabel+' · '+(m.status==='recognizing text'?'reconhecendo texto': 'carregando leitor OCR')+' '+Math.round((m.progress||0)*100)+'%';});
      const data=await engine.read(canvas),draft=draftFromOCR(data,direction,canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height));
      recognized.push(draft.text);draftRows.push(...draft.rows);statusSources.push(...draft.statusSources);if(draft.confidence!==null)confidence.push(draft.confidence);
    };
    try{
      const f=files[0];
      if(images){
        showImages(files);const {prepareImage}=await import('./saam-ocr.mjs?v=20261216');
        for(const [i,file] of files.entries()){const canvas=await prepareImage(file);try{await readImage(canvas,'Imagem '+(i+1)+'/'+files.length)}finally{canvas.width=canvas.height=0}}
        municipalData=createRestDraft();municipalData.rows=draftRows;municipalData.statusSources=statusSources;municipalData.control=extractRestHeader(recognized.join('\n\n'));showText(recognized.join('\n\n'),false);
      }else if(/\.pdf$/i.test(f.name)||f.type==='application/pdf'){
        const lib=await import('./vendor/pdf.min.mjs');lib.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdf.worker.min.mjs',import.meta.url).href;
        const pdf=await lib.getDocument({data:new Uint8Array(await f.arrayBuffer()),isEvalSupported:false}).promise;
        try{
          if(pdf.numPages>300)throw Error('Divida o PDF em lotes de até 300 páginas.');
          const pages=[];for(let i=1;i<=pdf.numPages;i++){municipalStatus.textContent='Lendo PDF · página '+i+'/'+pdf.numPages;pages.push((await(await pdf.getPage(i)).getTextContent()).items)}
          const lines=pages.flatMap(groupLines),scan=force||pages.some(items=>items.map(i=>i.str||'').join('').trim().length<35);
          if(scan){
            if(pdf.numPages>25)throw Error('Para PDFs escaneados, divida o relatório em lotes de até 25 páginas.');
            for(let i=1;i<=pdf.numPages;i++){const page=await pdf.getPage(i),base=page.getViewport({scale:1}),viewport=page.getViewport({scale:Math.min(3,3000/Math.max(base.width,base.height))}),canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);try{await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;await readImage(canvas,'Página '+i+'/'+pdf.numPages)}finally{canvas.width=canvas.height=0;page.cleanup()}}
            municipalData=createRestDraft();municipalData.rows=draftRows;municipalData.statusSources=statusSources;municipalData.control=extractRestHeader(recognized.join('\n\n'));showText(recognized.join('\n\n'),false);
          }else{
            // Preserve specialized extraction whenever the original Goiânia report is recognized.
            if(direction==='tomados')try{const parsed=parseServices(lines),own=cleanDocument(get('saam-xml-company').value.trim());if(!own)get('saam-xml-company').value=parsed.ownId;else if(own!==parsed.ownId)throw Error('Empresa diferente');if(!own||own===parsed.ownId)municipalData=draftFromLegacy(parsed)}catch{}
            if(!municipalData)try{municipalData={...extractPdfTable(pages,direction),isPdf:true}}catch{municipalData=draftFromText(lines.join('\n'))}
            municipalData.control=extractRestHeader(lines.join('\n'));showText(lines.join('\n'));
          }
        }finally{await pdf.destroy()}
      }else if(/\.(xlsx?|csv|tsv)$/i.test(f.name)){
        const lib=await xlsx(),book=lib.read(await f.arrayBuffer(),{type:'array',cellDates:true,raw:true}),rows=lib.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{header:1,defval:'',blankrows:false,raw:true});
        if(rows.length<2||rows.length>50001)throw Error('Use uma planilha de até 50.000 linhas, com cabeçalhos e pelo menos um lançamento.');
        let first=rows.slice(0,30).findIndex(r=>{const m=suggestMapping(r.map(String),direction);return ['date','number','participant','name','amount'].every(k=>m[k]>=0)});if(first<0)first=0;
        municipalData={headers:rows[first].map(String),rows:rows.slice(first+1).map(r=>r.map(v=>v instanceof Date?v.toISOString().slice(0,10):v))};
      }else throw Error('Formato não reconhecido. Use PDF, foto, print ou planilha.');
      if(municipalData.control?.company){const current=cleanDocument(get('saam-xml-company').value.trim());if(!current)get('saam-xml-company').value=municipalData.control.company;else if(current!==municipalData.control.company)municipalData.companyMismatch=true;}
      if(!municipalData.rows.length){manualDraft('Não consegui identificar linhas automaticamente. Confira a imagem ou o texto reconhecido e complete os campos.');return}
      drawMunicipalMap();
      municipalStatus.textContent=municipalData.rows.length+' linha(s) sugerida(s). '+(confidence.length?'Confiança média do OCR: '+Math.round(confidence.reduce((a,b)=>a+b,0)/confidence.length)+'%. ':'')+'Confira todas as linhas, documentos, valores e situação no original.';
    }catch(err){if(!municipalData){if(recognized.length)showText(recognized.join('\n\n'),false);manualDraft('Não foi possível completar a leitura: '+err.message+' Preencha manualmente ou tente outro arquivo.')}else municipalStatus.textContent=err.message}
    finally{if(engine)await engine.close().catch(()=>{});restBusy=false}
  }
  get('saam-municipal-file').onchange=e=>{const files=[...e.target.files];e.target.value='';void importRest(files)};
  restDrop.addEventListener('dragover',e=>{e.preventDefault()});
  restDrop.addEventListener('drop',e=>{e.preventDefault();void importRest([...e.dataTransfer.files])});
  restDrop.addEventListener('paste',e=>{const files=[...e.clipboardData.files].filter(isImage);if(files.length){e.preventDefault();void importRest(files)}});
  get('saam-xml-direction').addEventListener('change',()=>{if(municipalData)drawMunicipalMap()});
  function drawMunicipalMap(){
    const {headers,rows}=municipalData;municipalMap.replaceChildren();
    const detectedMapping=municipalData.mapping||suggestMapping(headers,get('saam-xml-direction').value);
    if(detectedMapping.status<0){const idx=headers.length;headers.push('Situação conferida');for(const row of rows)row[idx]='';municipalData.mapping={...detectedMapping,status:idx};}
    municipalData.statusSources??=rows.map(()=> 'texto ou conferência');
    const grid=document.createElement('div');grid.className='grid grid-3';const mapping=municipalData.mapping||suggestMapping(headers,get('saam-xml-direction').value),controls={};
    const required=['date',...(!municipalData.isDraft?['number']:[]),'participant','name','amount'];
    for(const [k,label] of municipalFields){const wrap=document.createElement('label'),s=document.createElement('select');s.className='field';s.setAttribute('aria-label',label);s.add(new Option('Não informado','-1'));headers.forEach((x,i)=>s.add(new Option(x||'Coluna '+(i+1),String(i))));s.value=String(mapping[k]??-1);if(k==='status')s.disabled=true;wrap.textContent=label+(required.includes(k)?' *':'');wrap.append(s);controls[k]=s;grid.append(wrap)}
    const mapDetails=document.createElement('details'),mapSummary=document.createElement('summary');mapSummary.textContent='Mapear colunas do relatório';mapDetails.open=!municipalData.isDraft;mapDetails.append(mapSummary,grid);
    const reviewHeading=document.createElement('h3');reviewHeading.textContent='Revisão dos lançamentos';const instruction=document.createElement('p');instruction.className='fine';instruction.textContent='Confira a coluna Situação. Apenas notas ativas são lançadas; canceladas, substituídas e inutilizadas ficam fora do F100. Notas pendentes precisam de confirmação individual antes de gerar os arquivos.';
    let page=0;const size=30,scroll=document.createElement('div');scroll.className='saam-grid';scroll.setAttribute('tabindex','0');scroll.setAttribute('aria-label','Prévia editável do relatório REST');const nav=document.createElement('div');nav.style.cssText='display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0';
    const prev=document.createElement('button'),next=document.createElement('button'),add=document.createElement('button'),counter=document.createElement('span');
    for(const [btn,label] of [[prev,'Anterior'],[next,'Próxima'],[add,'Adicionar linha']]){btn.type='button';btn.className='field';btn.textContent=label}nav.append(prev,counter,next,add);
    const confirmed=document.createElement('input');confirmed.type='checkbox';
    const summary=document.createElement('div');summary.style.cssText='display:flex;gap:12px;flex-wrap:wrap;margin:12px 0';summary.setAttribute('role','status');
    const statusIndex=mapping.status,states=['Pendente','Ativa','Cancelada','Substituída','Inutilizada'];
    function updateSummary(){
      const stats={Ativa:0,Pendente:0,excluidas:0};let cents=0;
      rows.forEach(r=>{if(!r.some(v=>String(v??'').trim()))return;const st=classifyStatus(r[statusIndex]);if(st==='Ativa'){stats.Ativa++;const raw=String(r[Number(controls.amount.value)]??'').replace(/^R\$\s*/,'').trim();const n=Number(raw.includes(',')?raw.replace(/\./g,'').replace(',','.'):raw);if(Number.isFinite(n))cents+=Math.round(n*100)}else if(excludedStatus(st))stats.excluidas++;else stats.Pendente++});
      summary.replaceChildren();for(const [title,val,color,bg] of [['Ativas',stats.Ativa,'#12834e','#12834e16'],['Excluídas do F100',stats.excluidas,'#c13b43','#c13b4316'],['Pendentes',stats.Pendente,'#a36c1c','#a36c1c16']]){const item=document.createElement('span');item.style.cssText='padding:8px 12px;border:1px solid '+color+';background:'+bg+';border-radius:8px;font-weight:700';item.textContent=title+': '+val;summary.append(item)}
      const total=document.createElement('span');total.style.cssText='padding:8px 12px;font-weight:700';total.textContent='Total ativo: '+(cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});summary.append(total);
      return stats;
    }
    function renderRows(){
      const totalPages=Math.max(1,Math.ceil(rows.length/size));page=Math.max(0,Math.min(page,totalPages-1));
      const table=document.createElement('table'),head=table.createTHead().insertRow();for(const h of ['Linha',...headers,'Ações']){const th=document.createElement('th');th.scope='col';th.textContent=h;head.append(th)}
      const body=table.createTBody();rows.slice(page*size,(page+1)*size).forEach((r,i)=>{
        const index=page*size+i,tr=body.insertRow();tr.insertCell().textContent=String(index+1);
        const st=classifyStatus(r[statusIndex]);if(excludedStatus(st))tr.style.background='rgba(193,59,67,.08)';else if(st==='Pendente')tr.style.background='rgba(163,108,28,.08)';
        headers.forEach((h,col)=>{
          if(col===statusIndex){
            const td=tr.insertCell(),select=document.createElement('select');select.className='field';select.setAttribute('aria-label','Situação da nota, linha REST '+(index+1));
            for(const value of states)select.add(new Option(value,value));select.value=st;
            const source=document.createElement('small');source.style.cssText='display:block;margin:4px 0;white-space:normal;max-width:185px';source.textContent=municipalData.statusSources[index]||'a conferir';source.title=String(r[col]??'');
            select.onchange=()=>{if(excludedStatus(st)&&!excludedStatus(select.value)&&!confirm('A nota estava marcada como excluída. Você confirmou no documento original que a situação correta é outra?')){select.value=st;return}r[col]=select.value;municipalData.statusSources[index]='conferência manual';confirmed.checked=false;renderRows()};
            td.append(select,source);return;
          }
          const input=document.createElement('input');input.value=r[col]??'';input.setAttribute('aria-label',(h||'Coluna '+(col+1))+', linha REST '+(index+1));input.oninput=()=>{r[col]=input.value;confirmed.checked=false;updateSummary()};tr.insertCell().append(input)
        });
        const del=document.createElement('button');del.type='button';del.className='field';del.textContent=excludedStatus(st)?'Excluída':'Remover';del.disabled=excludedStatus(st);del.setAttribute('aria-label','Remover linha REST '+(index+1));del.onclick=()=>{rows.splice(index,1);municipalData.statusSources.splice(index,1);confirmed.checked=false;renderRows()};tr.insertCell().append(del)
      });
      scroll.replaceChildren(table);counter.textContent='Página '+(page+1)+' de '+totalPages+' · '+rows.length+' linha(s)';prev.disabled=page===0;next.disabled=page>=totalPages-1;updateSummary();
    }
    prev.onclick=()=>{page--;renderRows()};next.onclick=()=>{page++;renderRows()};add.onclick=()=>{rows.push(headers.map(()=>''));municipalData.statusSources.push('a conferir');page=Math.floor((rows.length-1)/size);confirmed.checked=false;renderRows()};
    for(const s of Object.values(controls))s.onchange=()=>{confirmed.checked=false;updateSummary()};
    renderRows();
    const controlCount=document.createElement('input'),controlTotal=document.createElement('input');controlCount.type='number';controlCount.min='1';controlCount.step='1';controlCount.className='field';controlCount.placeholder='Quantidade ativa';controlCount.setAttribute('aria-label','Quantidade de notas ativas no relatório');controlTotal.type='text';controlTotal.className='field';controlTotal.placeholder='Ex.: 1234,50';controlTotal.setAttribute('aria-label','Total bruto das notas ativas no relatório');const initial=updateSummary();if(!initial.excluidas&&!initial.Pendente){controlCount.value=municipalData.control?.count||'';controlTotal.value=municipalData.control?.total||'';}
    const controlsWrap=document.createElement('div');controlsWrap.className='grid grid-2';const lCount=document.createElement('label'),lTotal=document.createElement('label');lCount.textContent='Quantidade de notas ativas conferidas'+(municipalData.isPdf?' *':'');lTotal.textContent='Total bruto ativo conferido (R$)'+(municipalData.isPdf?' *':'');lCount.append(controlCount);lTotal.append(controlTotal);controlsWrap.append(lCount,lTotal);
    const scope=document.createElement('p');scope.className='fine';scope.textContent='Informe apenas quantidade e valor das notas ativas, sem as excluídas. Se o original mostrar somente o total geral (inclusive canceladas), confirme a conferência individual do lote.';
    const missingNumber=document.createElement('input');missingNumber.type='checkbox';const missingLabel=document.createElement('label');missingLabel.append(missingNumber,document.createTextNode(' O relatório não exibe o número de algumas NFS-e. Autorizo usar somente os dados visíveis, sem inventar números.'));const missingP=document.createElement('p');missingP.append(missingLabel);missingP.hidden=!municipalData.isDraft;
    const noTotal=document.createElement('input');noTotal.type='checkbox';const noTotalLabel=document.createElement('label');noTotalLabel.append(noTotal,document.createTextNode(' O original não apresenta quantidade ou total bruto ativo. Conferi cada lançamento visível neste lote.'));const noTotalP=document.createElement('p');noTotalP.append(noTotalLabel);noTotalP.hidden=!municipalData.isPdf;
    const label=document.createElement('label');label.append(confirmed,document.createTextNode(' Conferi todas as linhas deste lote no original, inclusive empresa, contraparte, movimento, datas, valores, cancelamentos e possíveis notas ausentes.'));const p=document.createElement('p');p.append(label);
    const run=document.createElement('button');run.type='button';run.className='primary';run.textContent='Gerar F100 e 0150 com as linhas revisadas';run.onclick=async()=>{try{
      if(!confirmed.checked)throw Error('Confirme a revisão dos dados antes da importação.');
      if(updateSummary().Pendente)throw Error('Há notas com situação pendente. Confirme a situação de cada uma antes de gerar F100/0150.');
      const selected=Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,Number(v.value)]));
      if(municipalData.companyMismatch&&cleanDocument(get('saam-xml-company').value.trim())!==municipalData.control.company)throw Error('O CNPJ no cabeçalho do relatório não corresponde à empresa declarada. Revise a empresa.');
      if(municipalData.isPdf&&(!controlCount.value||!controlTotal.value.trim())&&!noTotal.checked)throw Error('Informe os totais do original ou confirme que não estão disponíveis.');
      const catalog=await loadMunicipalities(),parsed=parseMunicipalRows(rows,{company:get('saam-xml-company').value,direction:get('saam-xml-direction').value,mapping:selected,catalog,allowMissingNumber:municipalData.isDraft&&missingNumber.checked});
      if(controlCount.value&&Number(controlCount.value)!==parsed.notes.length)throw Error('Quantidade ativa extraída diverge do lote conferido.');
      if(controlTotal.value.trim()){const v=controlTotal.value.trim().replace(/^R\$\s*/,'').replace(/\s/g,'');const n=Number(v.includes(',')?v.replace(/\./g,'').replace(',','.'):v);if(!Number.isFinite(n)||Math.round(n*100)!==parsed.cents)throw Error('Total bruto extraído diverge do lote conferido.')}
      if(records.length&&!confirm('A importação substituirá a grade atual de F100 e 0150. Deseja continuar?'))return;
      applyParsed(parsed,'REST municipal');municipalStatus.textContent=parsed.notes.length+' notas ativas importadas; '+parsed.cancelled+' canceladas/substituídas/inutilizadas excluídas; '+parsed.unknownCities+' sem município IBGE validado. Complete os participantes na aba 0150.';get('saam-company').scrollIntoView({behavior:'smooth',block:'start'});
    }catch(err){municipalStatus.textContent=err.message}};municipalMap.append(mapDetails,reviewHeading,instruction,summary,scroll,nav,scope,controlsWrap,missingP,noTotalP,p,run);
  }

  function applyParsed({notes,ownId,cents,duplicates=0,cancelled=0,outside=0},source){
    companyCnpj = ownId;
    get('saam-xml-company').value=ownId;
    get('saam-company').textContent = 'Empresa declarante (CNPJ): '+companyCnpj;
    get('saam-confirm').checked=false;
    const byId = new Map(notes.map(note => [(note.month||note.date.slice(3))+'|'+note.id,{basic:[note.id,note.name,note.id],month:note.month||note.date.slice(3),address:note.address}]));
    participants = [...byId.values()];
    records = notes.map(note => {
      const row = [note.month||note.date.slice(3),ownId,note.operation||'0',note.id,'',note.date,note.amount,'',note.amount,'','','',note.amount,'','','','','','',note.description||('NFS-e'+(note.number?' '+note.number:' — número não exibido')+(note.name?' - '+note.name:''))];
      for (const [column,value] of f100Defaults) row[column] = value;
      recalculate(row);return row;
    });
    selected=records.map(()=>true);
    const providerParticipants=new Set(notes.filter(n=>n.operation==='0' && n.id===n.provider?.id).map(n=>n.id));
    mostrarPrestadores(get('saam-prestadores'),notes,get('saam-auto-cnpj').checked,(id,code)=>{
      if(!providerParticipants.has(id))return;
      const fields=fields0150(),column=fields.indexOf('municipality'),doc=fields.findIndex(f=>f==='cnpj'||f==='id');
      if(column<0||doc<0)return;
      for(const [i,p] of participants.entries()){
        if(p.basic[2]!==id || !p.row || String(p.row[doc]).replace(/[.\/-]/g,'')!==id || p.row[column])continue;
        p.row[column]=code;
        p.verifiedMunicipality=code;
        const cell=grids.p150.querySelector('tbody')?.rows[i]?.cells[column]?.firstElementChild;
        if(cell)cell.value=code;
      }
    });
    render(grids.f100,f100Columns,records,selected);renderParticipants();
    status.textContent=source+': '+notes.length+' notas · '+participants.length+' participantes · '+(cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})+'. '+duplicates+' duplicada(s), '+cancelled+' cancelada(s) e '+outside+' de outra empresa/movimento desconsideradas. Confira datas, códigos e classificação fiscal antes de exportar.';
  }

  get('saam-import-xml').onclick=()=>action(async()=>{
    const files=[...get('saam-xml').files];if(!files.length)throw new Error('Selecione os arquivos XML ou ZIP.');
    const button=get('saam-import-xml');button.disabled=true;const notes=[],cancellations=[],errors=[];let read=0;
    get('saam-xml-errors').textContent='';
    const consume=(text,name)=>{try{const parsed=parseSaamXml(text);notes.push(...parsed.notes);cancellations.push(...parsed.cancellations);if(!parsed.notes.length&&!parsed.cancellations.length)errors.push(name+': XML sem NF-e/NFS-e ou cancelamento reconhecido.')}catch(e){errors.push(name+': '+e.message)}};
    try{
      for(const file of files){
        if(/\.zip$/i.test(file.name)){
          const unzip=globalThis.portalSheetBridge?.readXmlZip;if(!unzip)throw new Error('O leitor ZIP não carregou. Atualize a página e tente novamente.');
          try{for await(const item of unzip(file)){if(item.error)errors.push(item.name+': '+item.error);else consume(item.text,item.name);read++;if(read%20===0){status.textContent='Lendo XMLs: '+read+' arquivos…';await new Promise(r=>setTimeout(r,0))}}}catch(e){errors.push(file.name+': '+e.message)}
        }else if(/\.xml$/i.test(file.name)){
          if(file.size>20*1024*1024){errors.push(file.name+': XML excede 20 MiB.');continue}
          consume(await file.text(),file.name);read++;
        }else errors.push(file.name+': formato não aceito.');
      }
      const catalog=await loadMunicipalities();
      for(const note of notes)for(const side of ['emit','toma']){
        const address=note[side]?.address;if(!address)continue;
        const match=resolveMunicipality(address,catalog);address.municipality=match.code;
      }
      const parsed=prepareSaamXml(notes,{company:get('saam-xml-company').value,direction:get('saam-xml-direction').value,cancellations});
      const missingCities=parsed.notes.filter(n=>!n.address?.municipality).length;
      if(missingCities)errors.push(missingCities+' linha(s) de nota sem município IBGE confirmado. Confira o resultado da consulta cadastral ou complete o código na aba 0150.');
      applyParsed(parsed,'XML/ZIP');
      if(errors.length)status.textContent+=' '+errors.length+' aviso(s) de importação; veja os detalhes abaixo.';
    }finally{button.disabled=false;get('saam-xml-errors').textContent=errors.join('\n')}
  });

  const bulkField = get('saam-bulk-field');
  for (const column of [2,...standardColumns]) {
    bulkField.add(new Option(f100Headers[column],String(column)));
  }
  get('saam-bulk-apply').onclick = () => {
    if (!selected.some(Boolean)) { status.textContent = 'Selecione pelo menos uma nota.'; return; }
    const column = Number(bulkField.value);
    const value = get('saam-bulk-value').value.trim();
    records.forEach((row,index) => { if (selected[index]) { row[column] = value; recalculate(row); } });
    render(grids.f100,f100Columns,records,selected);
    status.textContent = f100Headers[column]+' atualizado nas notas selecionadas.';
  };

  get('saam-template-f100').onchange = event => action(async () => {
    if (!event.target.files[0]) return;
    const model = await readTemplate(event.target.files[0],'f100');
    f100Name = model.name;
    f100Columns = model.headers;
    rateOptions = templateRateOptions(model.rows);
    model.defaults.set(9,pisPercent * rateOptions[0].divisor / 100);
    model.defaults.set(13,cofinsPercent * rateOptions[1].divisor / 100);
    for (const row of records) {
      for (const column of standardColumns) {
        const current = String(row[column] ?? '');
        if (!current || current === String(f100Defaults.get(column) ?? '')) row[column] = model.defaults.get(column) ?? '';
      }
      recalculate(row);
    }
    f100Defaults = model.defaults;
    if (records.length) render(grids.f100,f100Columns,records,selected);
    status.textContent = f100Defaults.size+' campo(s) padrão do modelo F100 identificado(s).';
  });
  get('saam-template-0150').onchange = event => action(async () => {
    if (!event.target.files[0]) return;
    const next = await readTemplate(event.target.files[0],'0150');
    template = next;
    try {
      globalThis.localStorage.setItem(saved0150Key,JSON.stringify({
        name:next.name,headers:next.headers,defaults:[...next.defaults]
      }));
      modelStatus.textContent = 'Modelo 0150 salvo neste navegador.';
    } catch {
      modelStatus.textContent = 'Modelo carregado para esta sessão. O navegador não permitiu salvá-lo.';
    }
    for(const p of participants)delete p.row;
    renderParticipants();
    status.textContent = 'Modelo 0150 carregado. Revise os nomes e complete os dados de cadastro.';
  });
  get('saam-add-0150').onclick = () => {
    participants.push({basic:['','',''],month:records[0]?.[0]||''});
    renderParticipants();
  };

  async function download(headers,rows,name,filename) {
    const lib = await xlsx();
    const book = lib.utils.book_new();
    lib.utils.book_append_sheet(book,lib.utils.aoa_to_sheet([headers,...rows],{dateNF:"dd/mm/yyyy"}),name);
    lib.writeFile(book,filename,{bookType:'biff8'});
  }
  function bindDownload(id, exportWorkbook) {
    const button = get(id);
    const message = get(id+'-status');
    button.onclick = async () => {
      button.disabled = true;
      message.textContent = 'Preparando a planilha…';
      try {
        await exportWorkbook();
        message.textContent = 'Planilha gerada. Confira os downloads do navegador.';
      } catch (error) {
        message.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    };
  }

  bindDownload('saam-download-f100', async () => {
    const rows = records.filter((row,index) => selected[index]);
    if (!rows.length) throw new Error('Selecione pelo menos uma nota.');
    if (!get('saam-confirm').checked || !/^[A-Z0-9]{12}\d{2}$/.test(companyCnpj) || rows.some(row => [1,2,3,6,7,9,11,13].some(i => String(row[i]??'').trim()===''))) {
      throw new Error('Confira a empresa declarante, o enquadramento no F100 e os indicadores, participantes, valores, CSTs e alíquotas das linhas selecionadas.');
    }
    const outputRows = rows.map(row => row.map((value,index) => {
      if (index === 5) {
        const date = String(value).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
        if (!date) throw new Error('Use DD/MM/AAAA nas datas da operação.');
        const [,day,month,year] = date;
        const utc = new Date(Date.UTC(+year,+month-1,+day));
        if (utc.getUTCDate() !== +day || utc.getUTCMonth()+1 !== +month) {
          throw new Error('Há uma data de operação inválida.');
        }
        return utc;
      }
      if ([6,8,9,10,12,13,14].includes(index) && value !== '') {
        const text = String(value);
        const number = Number(text.includes(',') ? text.replace(/\./g,'').replace(',','.') : text);
        if (!Number.isFinite(number)) throw new Error('Confira os valores e as alíquotas do F100.');
        return number;
      }
      return value;
    }));
    await download(f100Columns,outputRows,f100Name,'registro_piscofins_f100.xls');
  });
  bindDownload('saam-download-0150', async () => {
    if (!participants.length) throw new Error('Importe o PDF, XML/ZIP ou adicione um participante.');
    const fields = fields0150();
    if (fields.includes('company')&&!/^[A-Z0-9]{12}\d{2}$/.test(companyCnpj)) throw new Error('Importe o REST ou XMLs para identificar a empresa declarante.');
    const nameIndex = fields.indexOf('name');
    const incomplete = participants.flatMap((p,index) =>
      !String(p.row[nameIndex] || '').trim() ? [index+1] : []);
    if (incomplete.length) {
      throw new Error('Complete o nome ou a razão social nas linhas '+incomplete.join(', ')+'.');
    }
    const municipalityIndex=fields.indexOf('municipality');
    if(municipalityIndex>=0){
      const catalog=await loadMunicipalities();
      const invalid=participants.flatMap((p,i)=>resolveMunicipality({municipality:p.row[municipalityIndex]},catalog).code?[]:[i+1]);
      if(invalid.length)throw new Error('Informe um código IBGE válido de 7 dígitos nas linhas '+invalid.join(', ')+'. Consulte a cidade e UF no IBGE.');
    }
    await download(template.headers,participants.map(p => p.row),template.name,'registro_piscofins_0150.xls');
  });

  for (const button of root.querySelectorAll('[data-saam-panel]')) button.onclick = () => {
    for (const tab of root.querySelectorAll('[data-saam-panel]')) {
      const active = tab === button;
      tab.setAttribute('aria-pressed',String(active));
      get(tab.dataset.saamPanel).hidden = !active;
    }
  };
}

export function groupLines(items) {
  const lines = [];
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const [x,y] = item.transform.slice(4);
    let line = lines.find(candidate => Math.abs(candidate.y-y)<2);
    if (!line) lines.push(line = {y,items:[]});
    line.items.push({x,text:item.str.trim()});
  }
  return lines.sort((a,b) => b.y-a.y).map(line =>
    line.items.sort((a,b) => a.x-b.x).map(item => item.text).join(' '));
}

const section = typeof document === 'undefined' ? null : document.querySelector('#saam-f100');
if (section) setup(section);
