import assert from 'node:assert/strict';
import test from 'node:test';
import {displaySize,fetchRelease,latestRelease,platforms,readRelease,releaseApi,releases} from '../src/releases.js';

const installer=(tag,name,extra={})=>({
  name,state:'uploaded',size:100_000_000,browser_download_url:releases+'/download/'+tag+'/'+name,...extra
});
const release=(tag='v0.4.3',items)=>{
  const version=tag.replace(/^v/,'');
  return {
    tag_name:tag,draft:false,prerelease:false,published_at:'2026-12-16T05:00:00Z',
    html_url:'https://untrusted.test/page',
    assets:items||[
      ...platforms.map(p=>installer(tag,'TableFree-'+version+'-'+p.suffix)),
      installer(tag,'SHA256SUMS.txt',{size:416})
    ]
  };
};

test('peta paket resmi mencocokkan empat platform, versi, dan checksum dari satu rilis',()=>{
  const result=readRelease(release());
  assert.equal(result.version,'0.4.3');
  assert.equal(result.tag,'v0.4.3');
  assert.equal(result.published,'16 Desember 2026');
  assert.equal(result.url,releases+'/tag/v0.4.3');
  assert.equal(result.checksum.url,releases+'/download/v0.4.3/SHA256SUMS.txt');
  assert.equal(Object.values(result.assets).filter(Boolean).length,4);
  assert.match(result.assets.linux.url,/TableFree-0\.4\.3-linux-amd64\.deb$/);
  assert.match(result.assets['mac-arm64'].url,/mac-arm64\.dmg$/);
  assert.match(result.assets['mac-x64'].url,/mac-x64\.dmg$/);
  assert.match(result.assets.windows.url,/windows-x64\.exe$/);
  assert.equal(readRelease(release('0.4.3')).tag,'0.4.3');
  assert.equal(displaySize(100_500_000),'100,5 MB');
  assert.equal(displaySize(-1),'');
});

test('aset kosong, tidak dipublikasi, salah platform, domain atau versi tidak menjadi unduhan',()=>{
  const tag='v0.4.2', name='TableFree-0.4.2-windows-x64.exe';
  const result=readRelease(release(tag,[
    installer(tag,name,{state:'new'}),
    installer(tag,name,{size:0}),
    installer(tag,name,{browser_download_url:'https://untrusted.test/'+name}),
    installer(tag,name,{browser_download_url:'https://github.com@untrusted.test/'+name}),
    installer(tag,name,{browser_download_url:releases+'/download/v0.4.3/'+name}),
    installer(tag,'TableFree-0.4.1-linux-amd64.deb'),
    installer(tag,'TableFree-0.4.2-linux-x64.zip'),
    installer(tag,'TableFree-0.4.2-mac-arm64.dmg')
  ]));
  assert.equal(result.assets.windows,null);
  assert.equal(result.assets.linux,null);
  assert.ok(result.assets['mac-arm64']);
  assert.equal(result.checksum,null);
  assert.equal(readRelease({...release(),draft:true}),null);
  assert.equal(readRelease({...release(),prerelease:true}),null);
  assert.equal(readRelease(release('v0.4.3-preview.1')),null);
  assert.equal(readRelease(release('malicious/path')),null);
});

test('fetch situs tidak mengirim kredensial dan fallback tersedia kalau API gagal',async()=>{
  assert.equal(latestRelease,releases+'/latest');
  const signal=new AbortController().signal;
  const ready=await fetchRelease(async(url,options)=>{
    assert.equal(url,releaseApi);
    assert.equal(options.credentials,'omit');
    assert.equal(options.referrerPolicy,'no-referrer');
    assert.equal(options.signal,signal);
    return new Response(JSON.stringify(release()));
  },{signal});
  assert.equal(ready.state,'ready');
  const empty=await fetchRelease(async()=>new Response(null,{status:404}));
  assert.deepEqual(empty,{state:'empty',release:null});
  for(const failure of [
    async()=>new Response(null,{status:403}),
    async()=>new Response('busy',{status:429}),
    async()=>new Response('not JSON'),
    async()=>{throw new TypeError('network');},
    async()=>{throw new DOMException('abort','AbortError');},
    async()=>new Response('{}')
  ])assert.deepEqual(await fetchRelease(failure),{state:'unavailable',release:null});
});
