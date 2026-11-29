/** ZIP (stored entries, UTF-8), keeping the complete saved project tree. */
export function projectZip(files: Record<string,string>): Blob {
    const encoder=new TextEncoder(), chunks: Uint8Array[]=[], directory: Uint8Array[]=[];
    let offset=0;
    const header=(size:number)=>new Uint8Array(size);
    const crc=(data:Uint8Array)=>{let n=0xffffffff;for(const b of data){n^=b;for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0)}return (n^0xffffffff)>>>0};
    for(const [path,source] of Object.entries(files)){
        if(path.startsWith('/')||path.split('/').includes('..')||path.includes('\\'))throw Error('无效文件路径');
        const name=encoder.encode(path),data=encoder.encode(source),checksum=crc(data);
        const local=header(30),l=new DataView(local.buffer);l.setUint32(0,0x04034b50,true);l.setUint16(4,20,true);l.setUint16(6,0x800,true);l.setUint32(14,checksum,true);l.setUint32(18,data.length,true);l.setUint32(22,data.length,true);l.setUint16(26,name.length,true);
        chunks.push(local,name,data);
        const central=header(46),c=new DataView(central.buffer);c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);c.setUint16(8,0x800,true);c.setUint32(16,checksum,true);c.setUint32(20,data.length,true);c.setUint32(24,data.length,true);c.setUint16(28,name.length,true);c.setUint32(42,offset,true);directory.push(central,name);offset+=30+name.length+data.length;
    }
    const size=directory.reduce((n,b)=>n+b.length,0),end=header(22),e=new DataView(end.buffer);e.setUint32(0,0x06054b50,true);e.setUint16(8,Object.keys(files).length,true);e.setUint16(10,Object.keys(files).length,true);e.setUint32(12,size,true);e.setUint32(16,offset,true);
    return new Blob([...chunks,...directory,end] as BlobPart[],{type:'application/zip'});
}
