import {resolveMunicipality} from './municipios.mjs';
import {classifyStatus,excludedStatus} from './saam-status.mjs?v=20261216';
const norm=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const id=v=>String(v??'').trim().toUpperCase().replace(/[.\/-]/g,'');
const validDoc=v=>/^(?:\d{11}|[A-Z0-9]{12}\d{2})$/.test(v);
export const fields=[
 ['date','Data da operação'],['month','Competência (MM/AAAA)'],['number','Número da NFS-e'],['participant','CPF/CNPJ da contraparte'],['name','Nome da contraparte'],['amount','Valor bruto do serviço'],['company','CNPJ da empresa declarante (opcional)'],['city','Município da contraparte'],['uf','UF da contraparte'],['municipality','Código IBGE da contraparte'],['status','Situação da nota'],['description','Descrição'],['street','Endereço'],['addressNumber','Número do imóvel'],['district','Bairro'],['complement','Complemento']
];
export function suggestMapping(headers,direction='tomados'){
 const side=direction==='prestados'?'tomador':'prestador',other=direction==='prestados'?'prestador':'tomador';
 const match={
 date:/^(?:data (?:de )?(?:competencia|emissao|operacao)|dt (?:competencia|emissao|operacao)|competencia|emissao|data|data nfse|data nfs e)$/,
 month:/^(?:mes de referencia|mes competencia|competencia mm aaaa|competencia mes ano)$/,
 number:/^(?:n(?:umero)? (?:da )?(?:nfse|nfs e|nota|documento)|n[oº]? nota|numero|nfse|nfs e|nota fiscal|numero nota fiscal|nfs e numero|n doc|no doc|numero doc|numero documento)$/,
 participant:new RegExp('^(?:cpf cnpj|cnpj cpf|cnpj|cpf|documento)(?: (?:do |da )?'+side+')$|^(?:'+side+') (?:cpf cnpj|cnpj cpf|cnpj|cpf|documento)$'),
 name:new RegExp('^(?:nome|razao social)(?: (?:do |da )?'+side+')$|^'+side+'$|^'+side+' (?:nome|razao social)$'),
 amount:/^(?:valor (?:bruto(?: do servico| dos servicos)?|dos servicos|do servico|servicos|servico|total (?:dos servicos|do servico))|vl (?:bruto|servicos|servico|dos servicos)|vlr (?:bruto|servicos|servico|dos servicos)|total bruto|valor doc|valor documento|preco servico(?: r)?|preco do servico(?: r)?)$/,
 company:new RegExp('^(?:cnpj (?:da )?(?:empresa|declarante)|cnpj (?:do |da )?'+other+'|'+other+' cnpj)$'),
 city:new RegExp('^(?:municipio|cidade) (?:do |da )?'+side+'$'),
 uf:new RegExp('^uf (?:do |da )?'+side+'$'),
 municipality:new RegExp('^(?:cod(?:igo)? (?:ibge|municipio)|ibge) (?:do |da )?'+side+'$'),
 status:/^(?:situacao(?: da nota)?|status|cancelamento)$/,description:/^(?:descricao(?: do servico)?|discriminacao(?: dos servicos)?|servico)$/,street:new RegExp('^(?:endereco|logradouro) '+side+'$'),addressNumber:/^numero do imovel$/,district:new RegExp('^bairro '+side+'$'),complement:/^complemento$/
 };
 const fallback={participant:/^(?:cpf cnpj|cnpj cpf|cpf|cnpj|documento|cpf cnpj da contraparte|documento participante)$/,name:/^(?:nome|razao social|nome da contraparte|participante|razao social nome|nome razao|nome razao social)$/,city:/^(?:municipio da contraparte|cidade da contraparte)$/,uf:/^uf da contraparte$/,municipality:/^(?:codigo ibge da contraparte|codigo ibge do participante)$/};
 return Object.fromEntries(fields.map(([k])=>{const primary=headers.flatMap((h,i)=>match[k]?.test(norm(h))?[i]:[]);const list=primary.length?primary:headers.flatMap((h,i)=>fallback[k]?.test(norm(h))?[i]:[]);return[k,list.length===1?list[0]:-1]}))
}
function date(v){if(v instanceof Date&&Number.isFinite(+v))return date(v.toISOString().slice(0,10));const raw=String(v??'').trim();let d,m,y;const br=raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/),iso=raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/);if(br)[,d,m,y]=br;else if(iso)[,y,m,d]=iso;else return '';const t=new Date(Date.UTC(+y,+m-1,+d));return t.getUTCFullYear()===+y&&t.getUTCMonth()+1===+m&&t.getUTCDate()===+d?String(d).padStart(2,'0')+'/'+String(m).padStart(2,'0')+'/'+y:''}
function money(v){if(typeof v==='number')return Number.isFinite(v)&&v>=0?v:null;const x=String(v??'').trim().replace(/^R\$\s*/,'').replace(/\s+/g,'');if(!/^(?:\d{1,3}(?:\.\d{3})*|\d+)(?:,\d{1,2})?$/.test(x)&&!/^\d+\.\d{1,2}$/.test(x))return null;const n=Number(x.includes(',')?x.replace(/\./g,'').replace(',','.'): /^\d{1,3}(?:\.\d{3})+$/.test(x)?x.replace(/\./g,''):x);return Number.isFinite(n)&&n>=0?n:null}
export function parseMunicipalRows(rows,{company,direction='tomados',mapping,catalog={municipalities:[]},allowMissingNumber=false}={}){
 const ownId=id(company);if(!/^[A-Z0-9]{12}\d{2}$/.test(ownId))throw Error('Informe o CNPJ declarante e confirme o movimento.');
 const required=['date',...(!allowMissingNumber?['number']:[]),'participant','name','amount'];
 for(const k of required)if(!Number.isInteger(mapping?.[k])||mapping[k]<0)throw Error('Mapeie todos os campos obrigatórios: '+required.join(', ')+'.');
 const columns=Object.values(mapping).filter(x=>Number.isInteger(x)&&x>=0);if(new Set(columns).size!==columns.length)throw Error('Não use a mesma coluna em dois campos.');
 const notes=[],seen=new Map(),errors=[],negativeKeys=new Set();let duplicates=0,cancelled=0,outside=0,unknownCities=0;
 // If a note is present both as active and cancelled, the negative evidence takes precedence.
 for(const row of rows){const get=k=>mapping[k]>=0?row[mapping[k]]:'',number=String(get('number')??'').trim(),doc=id(get('participant')),d=date(get('date'));if(mapping.company>=0&&id(get('company'))!==ownId)continue;if(number&&doc&&d&&excludedStatus(get('status')))negativeKeys.add([doc,number,d].join('|'))}
 for(const [i,row] of rows.entries()){
  if(!row.some(v=>String(v??'').trim()))continue;
  const get=k=>mapping[k]>=0?row[mapping[k]]:'',line=i+2,d=date(get('date')),number=String(get('number')??'').trim(),period=String(get('month')??'').trim(),doc=id(get('participant')),name=String(get('name')??'').trim(),amount=money(get('amount')),status=classifyStatus(get('status')),other=id(get('company'));
  if(mapping.company>=0&&other!==ownId){outside++;continue;}
  if(excludedStatus(status)||(number&&negativeKeys.has([doc,number,d].join('|')))){cancelled++;continue;}
  if(status!=='Ativa'){errors.push('Linha '+line+': situação pendente; confirme como ativa, cancelada, substituída ou inutilizada.');continue}
  if(!d||(!number&&!allowMissingNumber)||(period&&!/^(?:0[1-9]|1[0-2])\/\d{4}$/.test(period))||!validDoc(doc)||doc===ownId||!name||amount===null){errors.push('Linha '+line+': data, número, participante, nome ou valor inválido.');continue}
  const address={city:String(get('city')||''),uf:String(get('uf')||'').toUpperCase(),municipality:String(get('municipality')||''),street:String(get('street')||''),number:String(get('addressNumber')||''),district:String(get('district')||''),complement:String(get('complement')||''),country:'1058'};
  address.municipality=resolveMunicipality(address,catalog).code;if(!address.municipality)unknownCities++;
  const key=number?[doc,number,d].join('|'):null,old=key?seen.get(key):null;
  if(old){if(old.amount!==amount||old.name!==name||old.address.municipality!==address.municipality)errors.push('Linha '+line+': possível duplicidade conflitante.');else duplicates++;continue}
  const note={date:d,month:period||d.slice(3),number,id:doc,name,amount,operation:direction==='prestados'?'1':'0',provider:direction==='prestados'?{id:ownId}:{id:doc,name},address,description:String(get('description')||(number?'NFS-e '+number:'NFS-e — número não exibido no relatório'))};
  if(key)seen.set(key,note);notes.push(note);
 }
 if(errors.length)throw Error('Importação interrompida para evitar lançamentos incorretos. '+errors.slice(0,8).join(' ')+(errors.length>8?' +'+(errors.length-8)+' linhas.':''));
 if(!notes.length)throw Error('Nenhum lançamento ativo com os campos mapeados.');
 return {notes,ownId,cents:notes.reduce((s,n)=>s+Math.round(n.amount*100),0),duplicates,cancelled,outside,unknownCities};
}
// Recognize only table PDFs with a visibly clear, mappable header. Otherwise use XLS/XML or manual transcription.
export function extractPdfTable(pages,direction='tomados'){
 const lines=[];for(const items of pages){const groups=[];for(const i of items){if(!i.str?.trim())continue;const x=i.transform[4],y=i.transform[5];let line=groups.find(r=>Math.abs(r.y-y)<2);if(!line)groups.push(line={y,items:[]});line.items.push({x,text:i.str.trim()})}lines.push(...groups.sort((a,b)=>b.y-a.y).map(r=>r.items.sort((a,b)=>a.x-b.x)))}
 let header=null,mapping=null;
 for(const line of lines){const suggested=suggestMapping(line.map(c=>c.text),direction);if(['date','number','participant','name','amount'].every(k=>suggested[k]>=0)){header=line;mapping=suggested;break}}
 if(!header)throw Error('Este PDF não tem uma tabela com colunas reconhecíveis. Use o XML, XLS/CSV da prefeitura ou o modelo de planilha. Não serão presumidos valores ou participantes.');
 const rows=[];
 for(const line of lines.slice(lines.indexOf(header)+1)){
  const r=Array(header.length).fill('');for(const cell of line){let index=header.findLastIndex(h=>cell.x>=h.x-3);if(index<0)continue;r[index]+=(r[index]?' ':'')+cell.text}
  if(!date(r[mapping.date]))continue;
  rows.push(r);
 }
 if(!rows.length)throw Error('Nenhuma linha de dados reconhecida no PDF. Utilize a exportação XML/planilha.');
 return {headers:header.map(c=>c.text),rows};
}
