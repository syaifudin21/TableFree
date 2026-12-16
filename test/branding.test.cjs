'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const retired = 'nusa' + 'db';
const brand = new RegExp(retired,'i');

test('TableFree public markup, styling, artwork and guide do not expose the retired brand',()=>{
  assert.match(read('index.html'),/<title>TableFree<\/title>/);
  for(const name of ['index.html','style.css','tablefree-icon.svg','workspace-utils.js','README.md']) {
    assert.doesNotMatch(read(name),brand,name);
  }
  const data = read('style.css').match(/--nusa-art:url\("data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)"\)/)?.[1];
  assert.ok(data,'active icon is SVG image data');
  assert.equal(Buffer.from(data,'base64').toString('utf8'),read('tablefree-icon.svg'));
});
test('only private compatibility IDs retain the retired casing-independent identifier',()=>{
  const ui=read('ui.js');
  const owned = new RegExp("['\"]"+retired+"\\.(?:theme|web\\.[a-z0-9.-]+)['\"]",'g');
  assert.match(ui,owned,'do not drop existing preference keys');
  assert.doesNotMatch(ui.replace(owned,''),brand);
  assert.doesNotMatch(read('server.cjs').replace(new RegExp('\\.'+retired+'-data','g'),''),brand);
  assert.doesNotMatch(read('backend.cjs'),brand);
});
test('legacy runtime errors are rebranded by their codes without modifying other content',()=>{
  const ui=read('ui.js');
  const source=ui.match(/function publicErrorDetail\(code, fallback\) \{[\s\S]+?\r?\n\}\r?\n/)?.[0];
  assert.ok(source);
  const detail=vm.runInNewContext(source+'\npublicErrorDetail;');
  for(const code of ['ORIGIN_REJECTED','TOKEN_REJECTED','PAGE_EXPIRED','DNS_FAILED']){
    assert.match(detail(code,retired.toUpperCase()),/TableFree/);
    assert.doesNotMatch(detail(code,retired.toUpperCase()),brand);
  }
  const actualDatabaseMessage='Relation '+retired+'_sample';
  assert.equal(detail('QUERY_FAILED',actualDatabaseMessage),actualDatabaseMessage);
  assert.match(ui,/publicErrorDetail\(r.failure.code,r.failure.error\)/);
  assert.match(ui,/publicErrorDetail\(code,value\?\.error\)/);
});
