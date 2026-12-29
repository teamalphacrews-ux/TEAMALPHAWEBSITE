'use strict';
// Create a self-contained, read-only walkthrough from real HTTP-layer responses.
// All events, identities, booking details and provider receipts are synthetic.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const request=require('./connectRequest');
const {createDemo,A,envelope}=require('./connectDemo');
const {intake}=require('../services/connectEvents');
async function record() {
  let now=Date.parse('2026-12-29T04:00:00Z');
  const demo=createDemo({clock:()=>now});
  const scenes=[];
  try {
    for (const [label,action] of [['Enquiry'],['Quotation','quote'],['Acceptance','accept'],
        ['Advance','advance'],['Editing','edit'],['Delivery','deliver'],['Smart Link','link']]) {
      if (action) {
        now+=300000;
        const t=demo.store.read(A).threads[0];
        const result=await request(demo,'/threads/'+t.id+'/action',
          {action,version:t.version,...(action==='quote'?{revision:1}:{})});
        assert.equal(result.status,200);
        const data=demo.store.read(A), message=data.threads[0].messages.at(-1);
        assert.equal(message.status,'accepted');
        intake(demo.store,envelope(data,{statuses:[{id:message.providerId,recipient_user_id:t.participant,
          status:'delivered',timestamp:String(Math.floor(now/1000))}]}));
        demo.worker.drain();
      }
      const response=await request(demo,'/inbox');
      assert.equal(response.status,200);
      const view=response.body;
      for (const t of view.threads) for (const m of t.messages) {
        if (m.text.includes('#/demo-client/')) m.text='Client Smart Link shared · 24-hour demo access';
      }
      scenes.push({label,view});
    }
    assert.equal(scenes.at(-1).view.usage.delivered,6);
    assert.equal(scenes.at(-1).view.threads[0].client.receipts,1);
    return scenes;
  } finally { demo.store.close(); }
}
async function main() {
  const root=path.join(__dirname,'../../frontend/.vite/connect');
  const bundle=fs.readFileSync(path.join(root,'index.js'),'utf8');
  const css=fs.readFileSync(path.join(root,'index.css'),'utf8');
  const scenes=await record();
  const payload=JSON.stringify(scenes).replaceAll('<','\\u003c');
  assert.doesNotMatch(payload,/access_token|demo-client\/|oauth|x-demo-session/i);
  process.stdout.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'">
<title>StudioXOS Connect • WhatsApp walkthrough</title><style>${css}
body{margin:0;background:#0d1215}#replay{display:flex;align-items:center;gap:12px;background:#0a1115;color:#c4d2db;box-sizing:border-box;padding:0 clamp(12px,3vw,52px);height:54px;font:13px -apple-system,BlinkMacSystemFont,sans-serif}
#replay strong{color:#fff;letter-spacing:-.02em}#replay span{font-size:12px}#replay select,#replay button{font:inherit;color:white;background:#202c30;border:1px solid #394847;border-radius:8px;padding:7px;cursor:pointer}#replay select{margin-left:auto}
#root .mc-demo{top:54px;height:calc(100dvh - 54px)}
#root .mc-demo .mc-banner .mc-warn{background:#dff4eb;color:#006f53}
#root .mc-demo .mc-banner .mc-buttons button:not([aria-label="Switch theme"]),#root .mc-demo .mc-tools,#root .mc-demo .mc-input,#root .mc-demo .mc-chat-head button:not(.mc-back,.mc-details),#root .mc-demo .mc-client .mc-group button:not(.mc-icon),#root .mc-demo .mc-client .mc-group:not(:nth-child(2)),#root .mc-demo .mc-line button{display:none}
#root .mc-demo .mc-client .mc-group:nth-child(2){display:grid}#root .mc-history{flex:1}#root .mc-compose{display:none}
@media(max-width:540px){#replay{font-size:12px;gap:5px}#replay span{display:none}#replay select{max-width:135px}}
</style></head><body><nav id="replay"><strong>StudioXOS</strong><span>Recorded walkthrough · Synthetic data only</span><select aria-label="Workflow stage" id="stage"></select><button id="next">Next →</button></nav>
<div id="root"></div><script type="application/json" id="fixture">${payload}</script>
<script>${bundle.replace(/<\/script/gi,'<\\/script')}</script></body></html>`);
}
if (require.main===module) main().catch(e=>{ console.error(e); process.exitCode=1; });
module.exports=record;
