import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deflateRawSync} from 'node:zlib';
import '../nexo-zip.js';
// Minimal fixture with central directory, XML and another file. No private data.
function zip(txt,method=0,flags=0){const name=Buffer.from('nota.xml'),raw=Buffer.from(txt),packed=method===8?deflateRawSync(raw):raw,l=Buffer.alloc(30),c=Buffer.alloc(46),end=Buffer.alloc(22);l.writeUInt32LE(0x04034b50);l.writeUInt16LE(flags,6);l.writeUInt16LE(method,8);l.writeUInt32LE(packed.length,18);l.writeUInt32LE(raw.length,22);l.writeUInt16LE(name.length,26);c.writeUInt32LE(0x02014b50);c.writeUInt16LE(flags,8);c.writeUInt16LE(method,10);c.writeUInt32LE(packed.length,20);c.writeUInt32LE(raw.length,24);c.writeUInt16LE(name.length,28);const body=Buffer.concat([l,name,packed]),dir=Buffer.concat([c,name]);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);end.writeUInt32LE(dir.length,12);end.writeUInt32LE(body.length,16);return new File([body,dir,end],'teste.zip')}
test('ZIP armazenado e Deflate são lidos localmente',async()=>{for(const method of [0,8]){const z=await globalThis.JSZip.loadAsync(zip('<nota/>',method));const [f]=Object.values(z.files);assert.equal(f.name,'nota.xml');assert.equal(await f.async('string'),'<nota/>')}});
test('rejeita arquivos ZIP protegidos e diretórios incompletos',async()=>{await assert.rejects(globalThis.JSZip.loadAsync(zip('<nota/>',0,1)),/senha/);await assert.rejects(globalThis.JSZip.loadAsync(new File(['sem zip'],'erro.zip')),/Diretório ZIP/)});
