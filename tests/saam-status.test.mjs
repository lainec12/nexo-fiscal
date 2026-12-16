import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classifyStatus,extractTextStatus,detectPortalStatuses} from '../saam-status.mjs';
import {draftFromOCR,draftFromText,createRestDraft} from '../saam-rest.mjs';
import {parseMunicipalRows} from '../saam-municipal.mjs';

const company='12345678000190';
const docs=['99876543000100','88765432000100','77654321000100'];
const header=['Emissão','Competência','Emitida por','Preço Serviço (R$)','Situação'];
const dataRows=docs.map((doc,i)=>['15/12/26 10:47','12/2026',doc+' - EMPRESA TESTE LTDA',String((i+1)*100)+',00','']);
const x=[10,125,230,650,785];
const words=[];
function addLine(values,y){values.forEach((v,i)=>{if(v)words.push([5,1,1,1,1,1,x[i],y-8,Math.round(v.length*7),16,95,v].join('\t'))})}
addLine(header,70);dataRows.forEach((r,i)=>addLine(r,120+i*50));
const tsv='level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n'+words.join('\n');
function bitmap(colors){
 const width=930,height=300,data=new Uint8ClampedArray(width*height*4);data.fill(255);
 const px=(x,y,r,g,b)=>{const pos=(y*width+x)*4;data[pos]=r;data[pos+1]=g;data[pos+2]=b;};
 for(let i=0;i<colors.length;i++){const y=120+i*50;
  // Gray document outline and compact colored badge overlapping bottom-right.
  for(let yy=y-13;yy<=y+9;yy++)for(let xx=795;xx<=813;xx++)if(yy===y-13||yy===y+9||xx===795||xx===813||(yy===y-5&&xx<808))px(xx,yy,150,150,150);
  const color=colors[i];if(color)for(let yy=y-1;yy<=y+13;yy++)for(let xx=807;xx<=821;xx++)if((xx-814)**2+(yy-y-6)**2<=49)px(xx,yy,...color);
 }
 return {width,height,data};
}
const green=[75,190,0],red=[215,40,40],blue=[20,100,220];
const parse=d=>parseMunicipalRows(d.rows,{company,mapping:d.mapping,allowMissingNumber:true});
test('classificação explícita: exclui canceladas, substituídas e inutilizadas; não presume situação',()=>{
 for(const value of ['','N/A','Solicitação de cancelamento','não cancelada','em análise','desconhecido'])assert.equal(classifyStatus(value),'Pendente');
 for(const value of ['Cancelada','Substituída','Inutilizada'])assert.equal(classifyStatus(value),value);
 assert.equal(extractTextStatus('  Situacao: Cancelada'),'Cancelada');assert.equal(extractTextStatus('  Ativa'),'Ativa');
});
test('print: reconhece indicador verde e vermelho na coluna Situação; cancela e mantém apenas ativos',()=>{
 const draft=draftFromOCR({tsv},'tomados',bitmap([green,red,green]));
 assert.deepEqual(draft.rows.map(r=>r[draft.mapping.status]),['Ativa','Cancelada','Ativa']);
 const result=parse(draft);assert.equal(result.notes.length,2);assert.equal(result.cancelled,1);assert.equal(result.cents,40000);
});
test('indicador azul e situação ilegível bloqueiam a geração até confirmação',()=>{
 const draft=draftFromOCR({tsv},'tomados',bitmap([green,blue,null]));
 assert.deepEqual(draft.rows.map(r=>r[draft.mapping.status]),['Ativa','Pendente','Pendente']);
 assert.throws(()=>parse(draft),/situação pendente/);
});
test('sem pixels ou coluna Situação não transforma ausência em ativo',()=>{
 const d=draftFromOCR({tsv});assert.ok(d.rows.every(r=>r[d.mapping.status]==='Pendente'));
 assert.throws(()=>parse(d),/situação pendente/);
});
test('palavra ativa no nome do prestador NÃO confirma situação da nota',()=>{
 const d=draftFromText('15/11/2026 321 99.876.543/0001-00 ATIVA SERVICOS LTDA R$ 100,00');
 assert.equal(d.rows[0][d.mapping.status],'');assert.throws(()=>parse(d),/situação pendente/);
});
test('cancelamento da mesma nota prevalece sobre registro ativo',()=>{
 const note={date:'15/12/2026',number:'124',participant:docs[0],name:'TESTE',amount:'100,00',status:'Ativa'};
 const d=createRestDraft([note,{...note,status:'Cancelada'},{...note,number:'125',status:'Ativa'}]);
 const r=parse(d);assert.equal(r.notes.length,1);assert.equal(r.notes[0].number,'125');assert.equal(r.cancelled,2);
});
test('sem situação mapeada, inclusive planilha, não gera F100',()=>{
 const d=createRestDraft([{date:'15/12/2026',number:'124',participant:docs[0],name:'TESTE',amount:'100,00',status:'Ativa'}]);
 d.mapping.status=-1;assert.throws(()=>parse(d),/situação pendente/);
});
