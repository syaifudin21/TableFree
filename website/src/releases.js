const project='syaifudin21/TableFree';
export const repository='https://github.com/'+project;
export const releases=repository+'/releases';
export const latestRelease=releases+'/latest';
export const releaseApi='https://api.github.com/repos/'+project+'/releases/latest';

export const platforms=Object.freeze([
  {id:'mac-arm64',system:'macOS',arch:'Apple Silicon',packageType:'DMG',tip:'Mac dengan chip seri M.',suffix:'mac-arm64.dmg',icon:'mac'},
  {id:'mac-x64',system:'macOS',arch:'Intel',packageType:'DMG',tip:'Mac dengan prosesor Intel.',suffix:'mac-x64.dmg',icon:'mac'},
  {id:'windows',system:'Windows',arch:'x64',packageType:'EXE',tip:'PC dengan prosesor Intel atau AMD 64-bit.',suffix:'windows-x64.exe',icon:'windows'},
  {id:'linux',system:'Linux',arch:'Debian / Ubuntu · amd64',packageType:'DEB',tip:'Untuk distro berbasis Debian pada komputer x86-64.',suffix:'linux-amd64.deb',icon:'linux'}
]);

const semver=/^v?((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:\+[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?)$/;
const formatDate=new Intl.DateTimeFormat('id-ID',{dateStyle:'long',timeZone:'UTC'});
const formatSize=new Intl.NumberFormat('id-ID',{maximumFractionDigits:1});

export function displaySize(bytes){
  if(!Number.isSafeInteger(bytes)||bytes<=0)return '';
  return bytes>=1_000_000?formatSize.format(bytes/1_000_000)+' MB':formatSize.format(bytes/1000)+' KB';
}

function readAsset(assets, tag, name){
  const expectedPath='/'+project+'/releases/download/'+tag+'/'+name;
  const url=releases+'/download/'+encodeURIComponent(tag)+'/'+encodeURIComponent(name);
  for(const asset of assets){
    if(asset?.name!==name||asset.state!=='uploaded'||!Number.isSafeInteger(asset.size)||asset.size<1)continue;
    try{
      const source=new URL(asset.browser_download_url);
      if(source.origin!=='https://github.com'||source.username||source.password||source.search||source.hash||
         decodeURIComponent(source.pathname)!==expectedPath)continue;
      return {url,name,size:asset.size};
    }catch{/* Do not turn a malformed or external URL into an installer link. */}
  }
  return null;
}

export function readRelease(raw){
  if(!raw||raw.draft!==false||raw.prerelease!==false||typeof raw.tag_name!=='string'||raw.tag_name.length>80||
     !Array.isArray(raw.assets))return null;
  const version=semver.exec(raw.tag_name)?.[1];
  if(!version)return null;
  const tag=raw.tag_name;
  const assets=Object.fromEntries(platforms.map(({id,suffix})=>[id,readAsset(raw.assets,tag,'TableFree-'+version+'-'+suffix)]));
  const when=typeof raw.published_at==='string'?new Date(raw.published_at):null;
  return {
    tag,version,assets,
    published:when&&Number.isFinite(when.getTime())?formatDate.format(when):null,
    url:releases+'/tag/'+encodeURIComponent(tag),
    checksum:readAsset(raw.assets,tag,'SHA256SUMS.txt')
  };
}

export async function fetchRelease(fetcher=globalThis.fetch,{signal}={}){
  try{
    const response=await fetcher(releaseApi,{
      signal,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
      headers:{Accept:'application/vnd.github+json'}
    });
    if(response.status===404)return {state:'empty',release:null};
    if(!response.ok)return {state:'unavailable',release:null};
    const release=readRelease(await response.json());
    return release?{state:'ready',release}:{state:'unavailable',release:null};
  }catch{return {state:'unavailable',release:null};}
}
