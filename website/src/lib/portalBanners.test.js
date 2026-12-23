import test from 'node:test';
import assert from 'node:assert/strict';
import { newBanner, normalizeBanner, safeBannerUrl, bannerStatus, fetchBanners, saveBanner, verifyBannerState } from './portalBanners.js';
const valid = () => ({ ...newBanner(), internal_name:'Release', title:'Update', body:'A useful update.' });
function client(role='checkit_admin') {
 const calls=[];const actor={id:'actor',role,assigned_institute:'a'};
 return {calls,auth:{getUser:async()=>({data:{user:{id:'actor'}}})},from:()=>({select(){return this},eq(){return this},maybeSingle:async()=>({data:actor})}),rpc:async(name,input)=>{calls.push({name,input});return {data:name==='system_admin_banners'?{banners:[],organizations:[],server_now:new Date().toISOString()}:{id:input.target_banner,version:'1',...input.draft}}}};
}
test('content, settings, dates and audience are normalized before saving',()=>{
 const clean=normalizeBanner({...valid(),internal_name:' Release ',button_type:'link',button_label:' Read ',button_url:'https://example.test',audience_mode:'selected',institute_ids:['b','a','b'],starts_at:'2026-12-01T12:00:00-08:00'});
 assert.equal(clean.internal_name,'Release');assert.equal(clean.button_url,'https://example.test/');assert.deepEqual(clean.institute_ids,['a','b']);assert.equal(clean.starts_at,'2026-12-01T20:00:00.000Z');
});
test('unsafe URL forms never produce a clickable action',()=>{
 for(const value of ['javascript:alert(1)','data:text/html,test','//example.test','/\\example.test','https://user:pass@example.test','https://example.test\n/path','http://example.test','https://example.test/\u0000'])assert.equal(safeBannerUrl(value),null,value);
 assert.equal(safeBannerUrl('/resources'),'/resources');assert.equal(safeBannerUrl('/'),'/');
});
test('validation rejects incomplete buttons, review audiences, invalid priority and bad schedules',()=>{
 for(const extra of [{title:'x'.repeat(61)},{body:'x'.repeat(221)},{button_type:'book_call',button_label:'Book',button_url:''},{audience_mode:'selected',institute_ids:[]},{audience_mode:'selected',institute_ids:['rvbd290f']},{priority:1.2},{enabled:'true'},{starts_at:'bad'},{starts_at:'2027-01-02',ends_at:'2027-01-01'}])assert.throws(()=>normalizeBanner({...valid(),...extra}));
});
test('live, scheduled, ended and off use exclusive schedule bounds',()=>{
 const now=Date.parse('2026-12-22T12:00Z');const b={enabled:true,starts_at:null,ends_at:null};
 assert.equal(bannerStatus(b,now),'live');assert.equal(bannerStatus({...b,starts_at:'2026-12-22T13:00Z'},now),'scheduled');assert.equal(bannerStatus({...b,ends_at:'2026-12-22T12:00Z'},now),'ended');assert.equal(bannerStatus({...b,enabled:false,ends_at:'2026-12-21'},now),'off');
});
test('only canonical System Admins reach management RPCs',async()=>{
 for(const role of ['admin','viewer','user','field_operator','checkit_field_operator']){const c=client(role);await assert.rejects(fetchBanners(c),/System Admin/);assert.equal(c.calls.length,0)}
});
test('new banner writes retain a caller-generated id and verify the receipt',async()=>{
 const c=client();const b=valid();await saveBanner(c,b);assert.equal(c.calls[0].input.target_banner,b.id);assert.equal(c.calls[0].input.expected_version,'0');assert.equal(c.calls[0].input.draft.internal_name,'Release');
 c.rpc=async()=>({data:{...b,version:'1',title:'Wrong receipt'}});await assert.rejects(saveBanner(c,b),/could not be confirmed/);
});
test('missing setup and stale writes do not retry or fabricate records',async()=>{
 const c=client();let calls=0;c.rpc=async()=>{calls++;return{error:{code:'40001'}}};await assert.rejects(saveBanner(c,valid()),{code:'RECORD_CHANGED'});assert.equal(calls,1);
 c.rpc=async()=>({error:{code:'PGRST202'}});await assert.rejects(fetchBanners(c),/setup is not finished/);
});
test('customer payload verification rejects another account or organization and unsafe actions',()=>{
 const b={id:'b',version:'1',tag:'',title:'Title',body:'Text',button_type:'none',button_label:'',button_url:'',dismissible:true};
 const data={profile_id:'a',institute_id:'one',server_now:new Date().toISOString(),active:b,closed:[],next_change_at:null};
 assert.equal(verifyBannerState(data,'a','one'),data);assert.throws(()=>verifyBannerState(data,'b','one'));assert.throws(()=>verifyBannerState(data,'a','two'));
 assert.throws(()=>verifyBannerState({...data,active:{...b,button_type:'link',button_label:'Go',button_url:'javascript:alert(1)'}},'a','one'));
});
