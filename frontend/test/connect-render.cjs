'use strict';
// Run after bundling the same React entry into .vite/connect/component.cjs.
// These assertions check actual HTML output. They do not assert viewport layout.
const test=require('node:test');
const assert=require('node:assert/strict');
const {createElement}=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const MetaInbox=require('../.vite/connect/component.cjs').default;
const record=require('../../backend/scripts/connectReplay');
test('render each captured wedding stage in both themes without any provider calls',async()=>{
  const scenes=await record();
  assert.equal(scenes.length,7);
  for(const {view} of scenes) for(const theme of ['dark','light']) {
    const html=renderToStaticMarkup(createElement(MetaInbox,{replay:view,theme}));
    assert.ok(html.includes('data-mode="'+theme+'"'));
    assert.ok(html.includes('Read-only replay'));
    assert.ok(html.includes('Priya &amp; Arjun'));
    assert.ok(html.includes(view.threads[0].client.stage));
    assert.ok(!html.includes('demo-client/'));
    if (view.threads[0].client.receipts) assert.ok(html.includes('₹1,50,000'));
  }
});
