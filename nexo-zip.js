/* Local read-only ZIP adapter, based on the inherited streaming XML ZIP reader. */
(()=>{const xmlMaxEntryBytes=20*1024*1024;const xmlYield=()=>new Promise(resolve=>setTimeout(resolve,0));
  const xmlZipLimits={entries:65534,central:16*1024*1024,total:4*1024*1024*1024,ratio:1000,entryMs:60000};
  async function xmlInflate(file,start,end,method,expected){
    if(end-start>xmlMaxEntryBytes||expected>xmlMaxEntryBytes)throw new Error('XML excede 20 MiB; não foi descompactado.');
    let stream=file.slice(start,end).stream();
    if(method===8)stream=stream.pipeThrough(new DecompressionStream('deflate-raw'));
    else if(method!==0)throw new Error('Método ZIP não suportado: '+method);
    const reader=stream.getReader(),chunks=[];let size=0,timer;
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{reader.cancel().catch(()=>{});reject(new Error('Tempo de descompactação deste XML excedeu 60 s; demais arquivos continuam.'))},xmlZipLimits.entryMs)});
    try{while(true){const {done,value}=await Promise.race([reader.read(),timeout]);if(done)break;size+=value.byteLength;if(size>xmlMaxEntryBytes||size>expected){await reader.cancel();throw new Error('Tamanho real excede o declarado ou o limite de 20 MiB.')}chunks.push(value)}
      if(size!==expected)throw new Error('Tamanho descompactado difere do declarado no ZIP.');
      return await new Blob(chunks).text();
    }finally{clearTimeout(timer);reader.releaseLock()}
  }
  async function* unzipXml(file){
    const raw=await file.slice(Math.max(0,file.size-65557)).arrayBuffer(),view=new DataView(raw);let eocd=-1;
    for(let i=raw.byteLength-22;i>=0;i--)if(view.getUint32(i,true)===0x06054b50&&i+22+view.getUint16(i+20,true)===raw.byteLength){eocd=i;break}
    if(eocd<0)throw new Error('Diretório ZIP ausente ou incompleto.');
    const count=view.getUint16(eocd+10,true),offset=view.getUint32(eocd+16,true),length=view.getUint32(eocd+12,true);
    if(view.getUint16(eocd+4,true)||view.getUint16(eocd+6,true)||view.getUint16(eocd+8,true)!==count)throw new Error('ZIP dividido em volumes não suportado.');
    if(count>xmlZipLimits.entries||offset===0xffffffff)throw new Error('ZIP64 não suportado; divida em ZIPs de até 65.534 entradas.');
    if(length>xmlZipLimits.central||offset+length>file.size-22)throw new Error('Diretório ZIP excede o limite de 16 MiB ou está inválido.');
    const central=await file.slice(offset,offset+length).arrayBuffer(),cv=new DataView(central),names=new Uint8Array(central);let pos=0,total=0;
    for(let i=0;i<count;i++){
      if(i%50===0)await xmlYield();
      if(pos+46>central.byteLength||cv.getUint32(pos,true)!==0x02014b50)throw new Error('Diretório central inválido; leitura incompleta.');
      const flags=cv.getUint16(pos+8,true),method=cv.getUint16(pos+10,true),packed=cv.getUint32(pos+20,true),size=cv.getUint32(pos+24,true),nl=cv.getUint16(pos+28,true),el=cv.getUint16(pos+30,true),cl=cv.getUint16(pos+32,true),local=cv.getUint32(pos+42,true),next=pos+46+nl+el+cl;
      if(next>central.byteLength)throw new Error('Entrada do diretório ZIP truncada.');
      const path=new TextDecoder().decode(names.subarray(pos+46,pos+46+nl));pos=next;
      if(path.endsWith('/')||!path.toLowerCase().endsWith('.xml'))continue;
      const name=file.name+' › '+path;
      try{
        if(flags&1)throw new Error('XML protegido por senha.');
        if(size>xmlMaxEntryBytes||packed>xmlMaxEntryBytes)throw new Error('XML excede o limite de 20 MiB.');
        if(size>Math.max(1,packed)*xmlZipLimits.ratio)throw new Error('Expansão superior a 1.000 vezes: possível ZIP bomb.');
        if(total+size>xmlZipLimits.total)throw new Error('Limite de 4 GiB descompactados por ZIP atingido; XML não processado.');
        total+=size;
        const header=await file.slice(local,local+30).arrayBuffer(),lv=new DataView(header);
        if(header.byteLength!==30||lv.getUint32(0,true)!==0x04034b50||lv.getUint16(8,true)!==method)throw new Error('Cabeçalho local inválido.');
        const start=local+30+lv.getUint16(26,true)+lv.getUint16(28,true),end=start+packed;
        if(end>offset||local>=offset)throw new Error('Conteúdo ZIP fora dos limites.');
        const readText=()=>xmlInflate(file,start,end,method,size);
        yield {name:path,readText,index:i+1,total:count};
      }catch(error){yield {name,error:error.message,index:i+1,total:count}}
    }
    if(pos!==central.byteLength)throw new Error('Diretório ZIP possui dados extras não reconhecidos.');
  }
globalThis.JSZip={async loadAsync(file){const files=Object.create(null);for await(const e of unzipXml(file)){if(e.error)throw Error(e.name+': '+e.error);files[String(e.index)]={name:e.name,dir:false,async:async type=>{if(type!=='string')throw Error('Formato não suportado');return e.readText()}}}return {files}}};})();
