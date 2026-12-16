import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readOcrTsv,draftFromText,draftFromPositioned,draftFromOCR,createRestDraft,draftFromLegacy,extractRestHeader} from '../saam-rest.mjs';
import {parseMunicipalRows,suggestMapping} from '../saam-municipal.mjs';
const company='12345678000190',dl='12.345.678/0002-90',provider='99.876.543/0001-00';
const catalog={municipalities:[['3550308','São Paulo','SP'],['3205309','Vitória','ES']]};
const parse=d=>parseMunicipalRows(d.rows,{company,mapping:d.mapping,catalog});
test('texto de REST sem layout municipal fixo gera draft revisável',()=>{
 const d=draftFromText('15/11/2026 213 '+provider+' ALFA SERVICOS LTDA R$ 1.500,00 Ativa');
 assert.equal(d.rows.length,1);assert.equal(d.rows[0][d.mapping.date],'15/11/2026');assert.equal(d.rows[0][d.mapping.number],'213');assert.equal(d.rows[0][d.mapping.participant],provider);assert.equal(d.rows[0][d.mapping.name],'ALFA SERVICOS LTDA');assert.equal(parse(d).cents,150000);
});
test('duas colunas monetárias não geram valor bruto por adivinhação',()=>{
 const d=draftFromText('15/11/2026 213 '+provider+' ALFA SERVICOS LTDA 1.500,00 75,00 Ativa');
 assert.equal(d.rows[0][d.mapping.amount],'');assert.throws(()=>parse(d),/valor inválido/);
});
test('valor explicitamente rotulado e situação cancelada',()=>{
 const d=draftFromText('15/11/2026 213 '+provider+' ALFA SERVICOS LTDA Valor bruto: R$ 1.500,00 75,00 Cancelada');
 assert.equal(d.rows[0][d.mapping.amount],'1.500,00');assert.equal(d.rows[0][d.mapping.name],'ALFA SERVICOS LTDA');assert.equal(d.rows[0][d.mapping.status],'Cancelada');assert.throws(()=>parse(d),/Nenhum lançamento ativo/);
});
test('município e UF explícitos validam código IBGE da contraparte',()=>{
 const d=draftFromText('15/11/2026 213 '+provider+' ALFA SERVICOS LTDA Cidade: Vitória - ES R$ 1.500,00 Ativa');
 assert.equal(parse(d).notes[0].address.municipality,'3205309');
});
test('foto com cabeçalho genérico e valores posicionados',()=>{
 const header=['Data','Número','CPF/CNPJ','Razão social','Valor bruto','Situação'];
 const values=['15/11/2026','213',provider,'ALFA SERVICOS LTDA','1.500,00','Ativa'];
 const positioned=[header,values].map((row,y)=>({text:row.join(' '),y,segments:row.map((text,i)=>({text,x:i*250,end:i*250+text.length*7,conf:95}))}));
 const d=draftFromPositioned(positioned);assert.ok(d);assert.equal(parse(d).cents,150000);
});
test('TSV OCR preserva ordem visual e agrupa palavras de um cabeçalho',()=>{
 const tsv='level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n'+[
 [5,1,1,1,1,1,8,10,45,16,96,'Valor'],[5,1,1,1,1,2,56,10,42,16,98,'bruto'],[5,1,2,1,1,1,180,10,55,16,95,'Situação'],[5,1,1,1,2,1,8,60,55,16,95,'1.500,00']
 ].map(r=>r.join('\t')).join('\n');
 const l=readOcrTsv(tsv);assert.equal(l.length,2);assert.equal(l[0].segments[0].text,'Valor bruto');assert.equal(l[0].segments[1].text,'Situação');
});
test('OCR sem texto ou ilegível mantém draft em branco para preenchimento manual',()=>{assert.deepEqual(draftFromOCR({text:'imagem ilegível',tsv:'',confidence:0}).rows,[]);assert.equal(createRestDraft().rows.length,0)});
test('REST Goiânia preserva valor e documento sem presumir município',()=>{const d=draftFromLegacy({notes:[{date:'15/11/2026',number:'213',id:provider,amount:1500,name:'ALFA',status:'Ativa'}]});assert.equal(parse(d).notes[0].address.municipality,'');assert.equal(parse(d).cents,150000)});
test('sugestão genérica não mapeia município da prefeitura ou valor líquido',()=>{const m=suggestMapping(['Data','Número','CNPJ','Nome','Valor líquido','Município']);assert.equal(m.participant,2);assert.equal(m.amount,-1);assert.equal(m.city,-1)});
test('aplicar foto de saída gera participante tomador',()=>{const d=draftFromText('15/11/2026 213 '+provider+' ALFA SERVICOS LTDA 1.500,00 Ativa');const p=parseMunicipalRows(d.rows,{company,direction:'prestados',mapping:d.mapping,catalog});assert.equal(p.notes[0].operation,'1');assert.equal(p.notes[0].provider.id,company)});

test('print do Portal Nacional, sem número, usa data de emissão e competência visível',()=>{
const text='CNPJ: 12.345.678/0001-90\nNotas recebidas\nEmissão Competência Emitida por Preço Serviço (R$) Situação\n15/12/26 10:47 12/2026 P 99.876.543/0001-00 - ALFA LTDA 2.100,00\n27/11/26 14:46 12/2026 P 88.765.432/0001-00 - BETA LTDA 500,00\nTotal de 2 registros';
const d=draftFromText(text),header=extractRestHeader(text);assert.equal(header.company,company);assert.equal(header.count,'2');assert.equal(d.rows.length,2);
assert.equal(d.rows[0][d.mapping.date],'15/12/2026');assert.equal(d.rows[0][d.mapping.number],'');assert.equal(d.rows[0][d.mapping.month],'12/2026');assert.equal(d.rows[0][d.mapping.name],'ALFA LTDA');assert.equal(d.rows[0][d.mapping.amount],'2.100,00');
assert.throws(()=>parse(d),/situação pendente/);
for(const row of d.rows)row[d.mapping.status]='Ativa';
const result=parseMunicipalRows(d.rows,{company,mapping:d.mapping,catalog,allowMissingNumber:true});assert.equal(result.cents,260000);assert.equal(result.notes[1].month,'12/2026');assert.equal(result.notes[1].date,'27/11/2026');assert.equal(result.notes[0].number,'');
});
test('não remove notas idênticas sem número de NFS-e',()=>{const d=draftFromText('Notas recebidas\n15/12/26 10:47 12/2026 '+provider+' - ALFA LTDA 2.100,00 Ativa');const p=parseMunicipalRows([d.rows[0],d.rows[0]],{company,mapping:d.mapping,allowMissingNumber:true});assert.equal(p.notes.length,2);assert.equal(p.duplicates,0)});
