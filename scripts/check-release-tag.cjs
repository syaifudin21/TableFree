'use strict';
const {version}=require('../package.json');
const tag=process.env.GITHUB_REF_NAME||'';
if(process.env.GITHUB_REF_TYPE==='tag'){
  const m=/^v?((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?)$/.exec(tag);
  if(!m||m[1]!==version){
    console.error('Tag rilis harus sesuai versi package.json: v'+version+' atau '+version+'.');
    process.exitCode=1;
  }
}
