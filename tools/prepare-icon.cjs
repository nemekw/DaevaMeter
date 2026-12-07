'use strict';
const fs=require('fs'),path=require('path'),root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'assets/icon.ico')),entries=[];
for(let i=0;i<source.readUInt16LE(4);i++){const at=6+i*16,w=source[at];if(!w||w>64)continue;const size=source.readUInt32LE(at+8),offset=source.readUInt32LE(at+12);if(offset+size>source.length)throw new Error('Invalid icon');entries.push({header:Buffer.from(source.subarray(at,at+16)),data:source.subarray(offset,offset+size)});}
const header=Buffer.alloc(6);header.writeUInt16LE(1,2);header.writeUInt16LE(entries.length,4);let offset=6+16*entries.length;for(const e of entries){e.header.writeUInt32LE(offset,12);offset+=e.data.length;}
fs.mkdirSync(path.join(root,'installer/payload'),{recursive:true});fs.writeFileSync(path.join(root,'installer/payload/icon.ico'),Buffer.concat([header,...entries.map(e=>e.header),...entries.map(e=>e.data)]));
