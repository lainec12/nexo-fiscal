import {companies,saveCompany,validateCompany,context,setContext,getJson,setJson,companyKey,summaryKey,documents,storeFiles,removeDocument} from './nexo-store.mjs';
const $=id=>document.getElementById(id),make=(tag,txt,cls)=>{const e=document.createElement(tag);if(txt!=null)e.textContent=txt;if(cls)e.className=cls;return e};
const route=location.pathname.split('/').pop()||'index.html',root=!!$('mainNav');
const links=[
 ['Operação',[['index.html#painel','Visão geral'],['index.html#empresas','Empresas e documentos'],['index.html#conferencia-notas','Notas e XML'],['conferencia-tripla.html','XML × SPED × Livro'],['auditoria-fiscal.html','Auditoria fiscal'],['preventiva.html','Auditoria preventiva'],['fluxo-fiscal.html','Pré-apuração integrada'],['preventiva.html#gestao','Fechamento'],['index.html#calendario','Obrigações']]],
 ['Ferramentas',[['assistente-operacoes-fiscais.html','Assistente de operações'],['analise-operacoes.html','Revisão de operações'],['index.html#ferramentas','Todas as ferramentas'],['index.html#cnpj-cnae','Cadastro CNPJ/CNAE'],['classificacao-ncm.html','Classificação NCM'],['pis-cofins.html','PIS e COFINS'],['index.html#saam-f100','F100 / 0150'],['index.html#nfse-retencoes','Retenções NFS-e'],['index.html#historico-12m','PGDAS-D'],['index.html#efd-reinf','EFD-Reinf'],['index.html#difal','DIFAL'],['index.html#mapa-credito','Créditos'],['index.html#calculadoras','Calculadoras']]],
 ['Conhecimento',[['index.html#inicio','Biblioteca de conhecimento'],['index.html#duvidas','Dúvidas'],['index.html#fontes-oficiais','Fontes oficiais'],['index.html#tributos','Impostos'],['index.html#regimes','Regimes'],['index.html#tabelas-simples','Tabelas do Simples'],['index.html#pessoal','Departamento Pessoal'],['index.html#reforma','Reforma tributária'],['index.html#novidades','Novidades'],['index.html#glossario','Glossário']]]
];
const current=()=>context(),selectedCompany=()=>companies().find(c=>c.cnpj===current().cnpj);
function table(head,rows){const t=make('table',null,'nexo-table'),hr=t.createTHead().insertRow();for(const v of head)hr.append(make('th',v));for(const r of rows){const tr=t.insertRow();for(const v of r){const td=tr.insertCell();if(v instanceof Node)td.append(v);else td.textContent=v??'—'}}const wrap=make('div');wrap.style.overflowX='auto';wrap.append(t);return wrap}
function button(text,fn){const b=make('button',text);b.type='button';b.onclick=fn;return b}
function empty(text){return make('div',text,'nexo-empty')}
function link(h,t){const a=make('a',t);a.href=h;return a}
function initSecondary(){
 if(root)return;
 document.body.classList.add('nexo-subpage');const side=make('aside',null,'nexo-sidebar'),brand=link('./index.html#painel','');brand.className='brand';const mark=make('span','N','brand-mark'),name=make('span','Nexo Fiscal');name.append(make('small','Auditoria e gestão'));brand.append(mark,name);side.append(brand);
 const search=make('div',null,'nexo-nav-search'),input=make('input');input.type='search';input.id='nexo-nav-search';input.placeholder='Buscar ferramentas...';input.setAttribute('aria-label','Buscar ferramentas');search.append(input);side.append(search);
 const nav=make('nav',null,'nexo-links');nav.id='nexo-secondary-nav';nav.setAttribute('aria-label','Navegação principal');for(const [g,list] of links){const d=make('div',null,'nexo-nav-group');d.append(make('span',g));for(const [href,t] of list){const a=link('./'+href,t);if(href===route+location.hash||href===route&&!location.hash)a.setAttribute('aria-current','page');d.append(a)}nav.append(d)}side.append(nav,make('div','Dados locais · Área de trabalho','nexo-sidebar-bottom'));
 const top=make('div',null,'nexo-topbar'),menu=button('☰',()=>nav.classList.toggle('show'));menu.className='menu-btn';menu.setAttribute('aria-label','Abrir menu');top.append(menu,make('div',document.title.split('|')[0].trim(),'nexo-crumb'));const ctx=make('div',null,'nexo-context');ctx.id='nexo-context';top.append(ctx);document.body.prepend(side,top);
}
initSecondary();document.body.classList.add('nexo-ready');
const nav=document.querySelector('.nexo-sidebar nav'),search=$('nexo-nav-search');
const header=document.querySelector('.nexo-sidebar'),top=document.querySelector('.nexo-topbar');
const brand=header.querySelector('.brand'),searchBox=header.querySelector('.nexo-nav-search'),footerNote=header.querySelector('.nexo-sidebar-bottom');
const menu=root?$('menuToggle'):top.querySelector('.menu-btn');
const theme=root?$('themeToggle'):button('☾',()=>{
 const next=document.documentElement.dataset.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=next;
 localStorage.setItem('nexofiscal_theme',next);theme.textContent=next==='dark'?'☀':'☾';
});
if(!root){theme.className='theme-btn';theme.setAttribute('aria-label','Alternar modo claro ou escuro');theme.title='Alternar tema';const saved=localStorage.getItem('nexofiscal_theme');if(saved)document.documentElement.dataset.theme=saved;theme.textContent=saved==='dark'?'☀':'☾';}
menu.textContent='Todas as áreas';menu.classList.add('nexo-directory-toggle');menu.setAttribute('aria-label','Todas as áreas');menu.setAttribute('aria-controls',nav.id);menu.setAttribute('aria-expanded','false');
const strip=make('nav',null,'nexo-shortcuts');strip.setAttribute('aria-label','Acesso às principais áreas');
const shortcuts=[['index.html#painel','Início'],['index.html#empresas','Empresas'],['index.html#conferencia-notas','Notas e XML'],['conferencia-tripla.html','Conferência'],['index.html#auditoria-central','Auditoria'],['index.html#saam-f100','F100 / 0150'],['index.html#ferramentas','Ferramentas']];
for(const [href,label] of shortcuts){const a=link(root&&href.startsWith('index.html#')?href.split('index.html')[1]:'./'+href,label);strip.append(a);}
const row=make('div',null,'nexo-header-row'),actions=make('div',null,'nexo-header-actions');actions.append(menu,theme);row.append(brand,strip,actions);
const catalogue=make('div',null,'nexo-catalogue'),panel=make('div',null,'nexo-catalogue-panel'),closeMenu=button('Fechar',()=>setMenu(false));closeMenu.className='nexo-directory-close';
const catalogueHead=make('div',null,'nexo-catalogue-head');catalogueHead.append(searchBox,closeMenu);panel.append(catalogueHead,nav,footerNote);catalogue.append(panel);header.replaceChildren(row,catalogue);
function setMenu(open,focus=false){nav.classList.toggle('show',open);menu.setAttribute('aria-expanded',String(open));if(open&&focus)search?.focus();if(!open&&focus)menu.focus()}
if(root){ /* The original router handles the click; this only adds keyboard and catalogue behavior. */ }
else menu.onclick=()=>setMenu(!nav.classList.contains('show'));
menu.addEventListener('click',()=>queueMicrotask(()=>{if(nav.classList.contains('show'))search?.focus()}));
nav.addEventListener('click',e=>{if(e.target.closest('a'))setMenu(false)});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&nav.classList.contains('show'))setMenu(false,true)});
document.addEventListener('click',e=>{if(nav.classList.contains('show')&&!header.contains(e.target))setMenu(false)});
if(search&&nav)search.addEventListener('input',()=>{const q=search.value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();for(const group of nav.querySelectorAll('.nexo-nav-group')){let matches=0;for(const a of group.querySelectorAll('a')){a.hidden=!(a.textContent.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().includes(q));if(!a.hidden)matches++}group.hidden=matches===0}});
function updateShortcuts(){for(const a of strip.querySelectorAll('a')){const u=new URL(a.href),currentUrl=new URL(location.href);const targetPath=u.pathname.replace(/index\.html$/,'');const herePath=currentUrl.pathname.replace(/index\.html$/,'');let hereHash=currentUrl.hash||'#painel';const active=targetPath===herePath&&(u.hash?u.hash===hereHash:!u.hash);if(active)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')}}
updateShortcuts();
function renderContext(){
 const ctx=$('nexo-context');if(!ctx)return;const c=current();ctx.replaceChildren();
 const cl=make('label','Empresa'),co=make('select');co.setAttribute('aria-label','Empresa de trabalho');co.append(new Option('Selecionar empresa',''),...companies().map(x=>new Option(x.name,x.cnpj)));co.value=c.cnpj;cl.append(co);
 const pl=make('label','Competência'),per=make('input');per.type='month';per.value=c.period;per.setAttribute('aria-label','Competência de trabalho');pl.append(per);
 const update=()=>{try{setContext({cnpj:co.value,period:per.value});renderDashboard();renderDocs()}catch(e){alert(e.message)}};co.onchange=per.onchange=update;ctx.append(cl,pl);
 const open=link(root?'#empresas':'./index.html#empresas','Empresas');open.style.fontSize='12px';ctx.append(open);
 const maps=fieldMap();if(maps.length)ctx.append(button('Aplicar contexto',()=>applyFields()));if(fileMap().length)ctx.append(button('Usar acervo',()=>loadFiles()))
}
function fieldMap(){
 if(root){const h=location.hash;return h==='#saam-f100'?[['saam-xml-company','cnpj']]:h==='#fechamento'?[['closeCompany','name'],['closePeriod','period'],['closeRegime','regime'],['closeUF','uf']]:[]}
 return ({
 'analise-operacoes.html':[['nexo-op-company','cnpj'],['nexo-op-regime','regime'],['nexo-op-uf','uf']],
 'conferencia-tripla.html':[['cnpj','cnpj'],['period','period'],['periodEnd','period']],
 'preventiva.html':[['company','cnpj'],['cnpj','cnpj'],['name','name'],['period','period'],['owner','owner']],
 'pis-cofins.html':[['company','name'],['period','period'],['regime','regime']],
 'apuracao-assistida.html':[['periodo','period'],['regime','regime']],
 'relatorio-xml-creditos.html':[['cnpj','cnpj'],['regime','regime']],
 'uso-consumo-cnae.html':[['cnpj','cnpj']],
 'classificacao-ncm.html':[['ncm-cnpj','cnpj'],['ncm-planilha-cnpj','cnpj']]
 })[route]||[];
}
function applyFields(){const c=current(),company=selectedCompany();if(!company){alert('Cadastre e selecione uma empresa.');return false}const vals={...company,period:c.period};let n=0;for(const [id,key] of fieldMap()){const e=$(id);if(!e||!vals[key])continue;if(e.tagName==='SELECT'&&![...e.options].some(o=>o.value===vals[key]))continue;e.value=vals[key];e.dispatchEvent(new Event('change',{bubbles:true}));n++}showNotice(n?'Contexto aplicado. Confira os campos antes de prosseguir.':'Esta ferramenta não possui campos de contexto compatíveis.');return true}
function fileMap(){
 if(root){if(location.hash==='#saam-f100')return [['saam-xml',['xml']]];if(location.hash==='#conferencia-notas')return [['xmlFiles',['xml'],/\.xml$/i],['xmlZipFiles',['xml'],/\.zip$/i],['xmlBookPdf',['p9']]];return []}
 return ({
 'conferencia-tripla.html':[['xml',['xml']],['sped',['sped']],['book',['p9','book']]],
 'auditoria-fiscal.html':[['fiscal',['sped']],['p9',['p9']],['contrib',['contrib']],['contribBook',['livro-contrib']],['contribBookSped',['contrib']]],
 'preventiva.html':[['xml',['xml']],['efd',['sped']],['contrib',['contrib']]],
 'uso-consumo-cnae.html':[['files',['xml']]],
 'relatorio-xml-creditos.html':[['files',['xml']]]
 })[route]||[];
}
let not;
function showNotice(s){if(!not){not=make('div',null,'nexo-workspace-notice');not.setAttribute('role','status');$('nexo-context')?.after(not)}not.textContent=s}
async function loadFiles(){try{
 if(!selectedCompany())throw Error('Selecione uma empresa cadastrada.');
 const files=await documents(current()),maps=fileMap();if(!maps.length)throw Error('Esta ferramenta não tem importação compatível com o acervo.');
 if(!files.length)throw Error('Nenhum documento guardado nesta empresa e competência.');
 const assignments=[];for(const [id,kinds,ext] of maps){const el=$(id);if(!el)continue;let list=files.filter(f=>kinds.includes(f.kind)&&(!ext||ext.test(f.name)));if(!list.length)continue;if(!el.multiple&&list.length>1)throw Error('Há mais de um arquivo para '+id+'. Selecione manualmente o documento correto.');if(id==='book'&&new Set(list.map(f=>f.kind)).size>1)throw Error('Não misture PDF P9 e planilhas do Livro Fiscal na mesma conferência.');assignments.push([el,list]);}
 if(!assignments.length)throw Error('Nenhum arquivo compatível.');
 if(!confirm('Carregar os arquivos locais desta empresa e competência nos campos da ferramenta? Isso substitui as seleções atuais nos campos correspondentes.'))return;
 if(fieldMap().length)applyFields();for(const [el,list] of assignments){const dt=new DataTransfer();for(const d of list)dt.items.add(new File([d.file],d.name,{type:d.type,lastModified:d.modified}));el.files=dt.files}
 showNotice('Arquivos do acervo carregados. Revise o CNPJ, período, arquivos e execute a conferência manualmente.');
 }catch(e){showNotice(e.message)}}
function renderDashboard(){
 if(!$('nexo-metrics'))return;const c=current(),all=companies(),close=Object.values(getJson('nexofiscal-gestao-v1',{})).filter(x=>x.period===c.period),summaries=getJson(summaryKey,[]).filter(x=>x.period===c.period&&(!c.cnpj||x.cnpj===c.cnpj)),done=close.filter(x=>Array.isArray(x.done)&&x.done.length&&x.done.every(Boolean));
 const metrics=[['Empresas cadastradas',all.length,'No navegador'],['Ocorrências registradas',summaries.reduce((n,x)=>n+x.occurrences,0),'Conferências da competência'],['Fechamentos concluídos',done.length,c.period],['Com tarefas pendentes',close.length-done.length,c.period]];
 $('nexo-metrics').replaceChildren(...metrics.map(([label,n,help])=>{const a=make('div',null,'nexo-metric');a.append(make('span',label),make('strong',n),make('small',help));return a}));
 $('nexo-closing-list').replaceChildren(all.length?table(['Empresa','CNPJ','Fechamento'],all.map(x=>{const r=close.find(y=>y.cnpj===x.cnpj),ok=r?.done?.length&&r.done.every(Boolean);return[x.name,x.cnpj,make('span',!r?'Não iniciado':ok?'Concluído':r.done.filter(Boolean).length+'/'+r.done.length+' tarefas','nexo-pill '+(ok?'good':'warning'))]})):empty('Nenhuma empresa cadastrada. Cadastre uma empresa para começar.'));
}
const form=$('nexo-company-form'),keys=['name','cnpj','regime','uf','cnae','ie','owner','obs'];
function renderCompanies(){if(!form)return;const list=companies();$('nexo-company-list').replaceChildren(list.length?table(['Empresa','CNPJ','Regime','UF','Ações'],list.map(c=>{const box=make('div');box.append(button('Editar',()=>{keys.forEach(k=>$('nexo-'+k).value=c[k]||'');form.scrollIntoView({block:'center'})}),button('Selecionar',()=>{setContext({cnpj:c.cnpj,period:current().period});renderContext();renderDashboard();renderDocs()}));return[c.name,c.cnpj,c.regime,c.uf,box]})):empty('Cadastre sua primeira empresa.'))}
if(form){form.onsubmit=e=>{e.preventDefault();try{const c=saveCompany(Object.fromEntries(keys.map(k=>[k,$('nexo-'+k).value])));setContext({cnpj:c.cnpj,period:current().period});$('nexo-company-status').textContent='Empresa salva e selecionada.';renderCompanies();renderContext();renderDashboard();renderDocs()}catch(err){$('nexo-company-status').textContent=err.message}};
 $('nexo-export-company').onclick=()=>{const u=URL.createObjectURL(new Blob([JSON.stringify({format:'nexofiscal-cadastros',version:1,companies:companies()},null,2)],{type:'application/json'}));const a=link(u,'');a.download='nexo-fiscal-cadastros.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)};
 $('nexo-import-company').onchange=async e=>{try{const file=e.target.files[0];if(!file)return;if(file.size>5*1024*1024)throw Error('Backup muito grande.');const b=JSON.parse(await file.text());if(b.format!=='nexofiscal-cadastros'||b.version!==1||!Array.isArray(b.companies)||b.companies.length>2000)throw Error('Backup incompatível.');const rows=b.companies.map(validateCompany);if(!confirm('Mesclar '+rows.length+' cadastro(s) no Nexo Fiscal? CNPJs já existentes poderão ser atualizados.'))return;const map=new Map(companies().map(c=>[c.cnpj,c]));rows.forEach(x=>map.set(x.cnpj,x));setJson(companyKey,[...map.values()]);renderCompanies();renderContext();renderDashboard();$('nexo-backup-status').textContent='Cadastros restaurados.'}catch(e){$('nexo-backup-status').textContent=e.message}};
 $('nexo-doc-form').onsubmit=async e=>{e.preventDefault();try{const company=selectedCompany(),c=current(),input=$('nexo-doc-file');if(!company)throw Error('Selecione uma empresa.');if(!confirm('Guardar '+input.files.length+' arquivo(s) no navegador para '+company.name+' — '+c.period+'? Documentos permanecem neste dispositivo.'))return;await storeFiles(c,$('nexo-doc-kind').value,input.files);$('nexo-doc-status').textContent='Arquivos guardados.';input.value='';renderDocs()}catch(e){$('nexo-doc-status').textContent=e.message}};
}
async function renderDocs(){if(!$('nexo-doc-list'))return;const c=current(),co=selectedCompany();$('nexo-doc-scope').textContent=co?co.name+' · '+c.cnpj+' · '+c.period:'Selecione uma empresa no topo.';try{const a=await documents(c);if(c.cnpj!==current().cnpj||c.period!==current().period)return;$('nexo-doc-list').replaceChildren(a.length?table(['Arquivo','Tipo','Tamanho','Ações'],a.map(d=>[d.name,d.kind,Math.round(d.size/1024)+' KB',button('Remover',async()=>{if(confirm('Remover este arquivo apenas do acervo local?')){await removeDocument(c,d.id);renderDocs()}})])):empty('Nenhum documento guardado nesta competência.'))}catch(e){$('nexo-doc-list').replaceChildren(empty('Acervo indisponível: '+e.message))}}
function onNavigation(){updateShortcuts();if(root){const active=nav?.querySelector('[aria-current=page]');if($('nexo-crumb'))$('nexo-crumb').textContent=active?.textContent||'Área fiscal';renderContext();renderCompanies();renderDashboard();renderDocs()}}
if(root){window.addEventListener('hashchange',onNavigation);window.addEventListener('popstate',onNavigation);document.addEventListener('click',e=>{if(e.target.closest('a[href^="#"]'))queueMicrotask(onNavigation)});}onNavigation();if(!root){renderContext();renderCompanies();renderDashboard();renderDocs();}
