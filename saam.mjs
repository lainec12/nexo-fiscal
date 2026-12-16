import {fields as municipalFields,suggestMapping,parseMunicipalRows,extractPdfTable} from './saam-municipal.mjs';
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
  const notes = lines.map(line => line.trim().match(pattern)).filter(Boolean).map(([, date, number, document, name, value]) => {
    const id=cleanDocument(document);
    return {date,number,id,name,operation:'0',provider:{id,name},amount:Number(value.replace(/\./g,'').replace(',','.'))};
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

  get('saam-pdf').onchange = event => action(async () => {
    const file = event.target.files[0];
    if (!file) return;
    // Load the workbook library while the user imports and reviews the PDF.
    void xlsx().catch(() => {});
    records = []; selected = []; participants = [];
    companyCnpj = '';
    get('saam-company').textContent = '';
    get("saam-confirm").checked = false;
    grids.f100.replaceChildren(); grids.p150.replaceChildren();
    get('saam-prestadores').replaceChildren();
    get('saam-xml-errors').textContent='';
    status.textContent = 'Lendo o PDF no navegador…';
    const lib = await import('./vendor/pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs',import.meta.url).href;
    const pdf = await lib.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false}).promise;
    let parsed;
    try {
      const lines = [];
      for (let i=1;i<=pdf.numPages;i++) {
        const content = await (await pdf.getPage(i)).getTextContent();
        lines.push(...groupLines(content.items));
      }
      parsed = parseServices(lines);
      const selectedCompany=cleanDocument(get('saam-xml-company').value.trim());if(selectedCompany&&selectedCompany!==parsed.ownId)throw Error('O CNPJ do PDF não corresponde à empresa selecionada.');
    } finally { await pdf.destroy(); }
    applyParsed(parsed,'PDF');
  });

  // Municipal layouts: explicit mapping and confirmation, never guessing gross values or fiscal eligibility.
  const municipalStatus=get('saam-municipal-status'),municipalMap=get('saam-municipal-map');
  let municipalData=null;
  get('saam-municipal-model').onclick=()=>{
    const header='Data de competência;Número da NFSe;CNPJ do prestador;Nome do prestador;Valor bruto do serviço;CNPJ declarante;Município do prestador;UF do prestador;Código IBGE do prestador;Situação;Descrição';
    const url=URL.createObjectURL(new Blob(['\ufeff'+header+'\n'],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='modelo-municipal-f100.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  get('saam-municipal-file').onchange=async e=>{
    municipalMap.replaceChildren();municipalData=null;municipalStatus.textContent='Lendo arquivo…';
    try{
      const f=e.target.files[0];if(!f)return;if(f.size>40*1024*1024)throw Error('O arquivo excede 40 MiB.');
      if(/\.pdf$/i.test(f.name)){
        const lib=await import('./vendor/pdf.min.mjs');lib.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdf.worker.min.mjs',import.meta.url).href;
        const pdf=await lib.getDocument({data:new Uint8Array(await f.arrayBuffer()),isEvalSupported:false}).promise;
        try{const pages=[];if(pdf.numPages>300)throw Error('Divida o PDF em lotes de até 300 páginas.');for(let i=1;i<=pdf.numPages;i++)pages.push((await(await pdf.getPage(i)).getTextContent()).items);municipalData={...extractPdfTable(pages,get('saam-xml-direction').value),isPdf:true}}finally{await pdf.destroy()}
      }else{
        const lib=await xlsx(),book=lib.read(await f.arrayBuffer(),{type:'array',cellDates:true,raw:true}),rows=lib.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{header:1,defval:'',blankrows:false,raw:true});
        if(rows.length<2||rows.length>50001)throw Error('Use uma planilha de até 50.000 linhas, com cabeçalhos na primeira linha.');
        municipalData={headers:rows[0].map(String),rows:rows.slice(1)};
      }
      drawMunicipalMap();
      municipalStatus.textContent=municipalData.rows.length+' linha(s) extraída(s). Mapeie as colunas, compare a amostra com o relatório original e revise o escopo.';
    }catch(err){municipalStatus.textContent=err.message}
  };
  get('saam-xml-direction').addEventListener('change',()=>{if(municipalData)drawMunicipalMap()});
  function drawMunicipalMap(){
    const {headers,rows}=municipalData;municipalMap.replaceChildren();
    const preview=document.createElement('details'),sum=document.createElement('summary');sum.textContent='Amostra das primeiras 5 linhas';preview.append(sum);const t=document.createElement('table'),h=t.createTHead().insertRow();for(const x of headers){const th=document.createElement('th');th.textContent=x;h.append(th)}for(const r of rows.slice(0,5)){const tr=t.insertRow();for(const v of r)tr.insertCell().textContent=v??''}const scroll=document.createElement('div');scroll.className='saam-grid';scroll.append(t);preview.append(scroll);municipalMap.append(preview);
    const grid=document.createElement('div');grid.className='grid grid-3';const mapping=suggestMapping(headers,get('saam-xml-direction').value),controls={};
    for(const [k,label] of municipalFields){const wrap=document.createElement('label'),s=document.createElement('select');s.className='field';s.setAttribute('aria-label',label);s.add(new Option('Não informado','-1'));headers.forEach((x,i)=>s.add(new Option(x||'Coluna '+(i+1),String(i))));s.value=String(mapping[k]);wrap.textContent=label+(['date','number','participant','name','amount'].includes(k)?' *':'');wrap.append(s);controls[k]=s;grid.append(wrap)}
    const controlCount=document.createElement('input'),controlTotal=document.createElement('input');controlCount.type='number';controlCount.min='0';controlCount.placeholder='Quantidade de notas ativas';controlCount.setAttribute('aria-label','Quantidade de notas ativas no relatório');controlTotal.type='text';controlTotal.placeholder='Ex.: 1234,50';controlTotal.setAttribute('aria-label','Total bruto das notas ativas no relatório');const controlsWrap=document.createElement('div');controlsWrap.className='grid grid-2';const lCount=document.createElement('label'),lTotal=document.createElement('label');lCount.textContent='Quantidade de notas ativas do relatório'+(municipalData.isPdf?' *':'');lTotal.textContent='Total bruto ativo do relatório (R$)'+(municipalData.isPdf?' *':'');lCount.append(controlCount);lTotal.append(controlTotal);controlsWrap.append(lCount,lTotal);const confirmed=document.createElement('input');confirmed.type='checkbox';const label=document.createElement('label');label.append(confirmed,document.createTextNode(' Confirmei empresa, contraparte, movimento, competência, valor bruto e o escopo integral do relatório original.'));const p=document.createElement('p');p.append(label);const run=document.createElement('button');run.type='button';run.className='primary';run.textContent='Importar linhas mapeadas';run.onclick=async()=>{try{if(!confirmed.checked)throw Error('Confirme os dados antes da importação.');const selected=Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,Number(v.value)]));if(!selected||selected.status<0){if(!confirm('Não há coluna de situação. Confira manualmente cancelamentos e substituições no relatório antes de continuar.'))return}
      const catalog=await loadMunicipalities(),parsed=parseMunicipalRows(rows,{company:get('saam-xml-company').value,direction:get('saam-xml-direction').value,mapping:selected,catalog});if(municipalData.isPdf&&(!controlCount.value||!controlTotal.value.trim()))throw Error('Para PDF, informe a quantidade e o total bruto das notas ativas do relatório, para evitar importações parciais.');if(controlCount.value&&Number(controlCount.value)!==parsed.notes.length)throw Error('Quantidade ativa extraída diverge do relatório.');if(controlTotal.value.trim()){const v=controlTotal.value.trim();const n=Number(v.includes(',')?v.replace(/\./g,'').replace(',','.'):v);if(!Number.isFinite(n)||Math.round(n*100)!==parsed.cents)throw Error('Total bruto extraído diverge do relatório.')}applyParsed(parsed,'Relatório municipal');municipalStatus.textContent=parsed.notes.length+' notas ativas importadas; '+parsed.unknownCities+' sem município IBGE validado. Complete os participantes na aba 0150.';
    }catch(err){municipalStatus.textContent=err.message}};municipalMap.append(grid,controlsWrap,p,run);
  }

  function applyParsed({notes,ownId,cents,duplicates=0,cancelled=0,outside=0},source){
    companyCnpj = ownId;
    get('saam-xml-company').value=ownId;
    get('saam-company').textContent = 'Empresa declarante (CNPJ): '+companyCnpj;
    get('saam-confirm').checked=false;
    const byId = new Map(notes.map(note => [note.date.slice(3)+'|'+note.id,{basic:[note.id,note.name,note.id],month:note.date.slice(3),address:note.address}]));
    participants = [...byId.values()];
    records = notes.map(note => {
      const row = [note.date.slice(3),ownId,note.operation||'0',note.id,'',note.date,note.amount,'',note.amount,'','','',note.amount,'','','','','','',note.description||'NFS-e '+note.number+(note.name?' - '+note.name:'')];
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
