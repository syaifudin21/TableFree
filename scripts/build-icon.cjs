'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {Resvg}=require('@resvg/resvg-js');
const root=path.join(__dirname,'..');
const artwork=fs.readFileSync(path.join(root,'tablefree-icon.svg'));
const expected='399b5faece467782eb29d8e521878f5c76be6873196828dc5269ba179b9617b9';
if(createHash('sha256').update(artwork).digest('hex')!==expected)
  throw new Error('Periksa SVG baru secara statis dan perbarui hash sebelum membuat installer.');
const layout='<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 800 800"><g transform="translate(0 90)">'+artwork.toString('utf8')+'</g></svg>';
const png=new Resvg(layout).render().asPng();
fs.writeFileSync(path.join(root,'build','icon.png'),png);
console.log('Ikon installer 1024×1024 dibuat dari SVG asli.');
