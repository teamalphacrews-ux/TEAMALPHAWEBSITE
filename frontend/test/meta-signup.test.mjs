import test from 'node:test';
import assert from 'node:assert/strict';
import {signupOptions,signupSession} from '../src/utils/metaSignupSession.js';
const popup={};
const mode='coexistence';
const code={authResponse:{code:'synthetic'}};
function fixture() {
  const calls=[];
  let time=0;
  const flow=signupSession({state:'x'.repeat(43), expiresAt:5000, mode, popup, clock:()=>time, finish:t=>calls.push(t)});
  const event={source:popup, origin:'https://www.facebook.com',data:JSON.stringify({
    type:'WA_EMBEDDED_SIGNUP', event:'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
    data:{phone_number_id:'120000', business_id:'130000', waba_id:'140000'}})};
  return {flow,calls,event,expire:()=>{time=5000;}};
}
test('signup requires an exact origin, expected popup, code and single matching finish event',()=>{
  const {flow,calls,event}=fixture();
  assert.equal(signupOptions('120000',mode).extras.featureType,'whatsapp_business_app_onboarding');
  assert.equal(signupOptions('120000','new').extras.featureType,undefined);
  flow.login(code);
  flow.message({...event,origin:'https://unrelated.example.invalid'});
  flow.message({...event,source:{}});
  flow.message({...event,data:JSON.stringify({type:'WA_EMBEDDED_SIGNUP',event:'FINISH'})});
  assert.equal(calls.length,0);
  flow.message(event);
  flow.message(event);
  flow.login(code);
  assert.equal(calls.length,1);
  assert.equal(calls[0].businessAccountId,'140000');
});
test('callbacks in reverse order respect cancellation and expiry without contacting any SDK',()=>{
  for (const option of ['cancel','expire','finish']) {
    const {flow,calls,event,expire}=fixture();
    flow.message(event);
    if (option==='cancel') flow.cancel();
    if (option==='expire') expire();
    flow.login(code);
    assert.equal(calls.length,option==='finish'?1:0);
  }
});
