import test,{after,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import React,{act} from 'react';
import {readFile} from 'node:fs/promises';
import {Buffer} from 'node:buffer';
import {JSDOM} from 'jsdom';
import {transformWithEsbuild} from 'vite';
import {PortalProfileContext} from './portalProfile.js';
import {newBanner,bannerStatus} from './portalBanners.js';
const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'https://example.test',pretendToBeVisual:true});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,IS_REACT_ACT_ENVIRONMENT:true});
dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true};
const {createRoot}=await import('react-dom/client');const {MemoryRouter,Routes,Route}=await import('react-router-dom');
const asModule=s=>`data:text/javascript;base64,${Buffer.from(s).toString('base64')}`;
const reactUrl=import.meta.resolve('react');const routerUrl=import.meta.resolve('react-router-dom');
const fixture=globalThis.__bannerUi={};
function banner(extra={}){return {...newBanner(),version:'1',internal_name:'Release update',tag:'v1',title:'Update available',body:'A useful update.',closed_count:0,created_at:'2026-12-01T00:00:00Z',...extra}}
const first=banner({id:'b0000000-0000-0000-0000-000000000001'});const second=banner({id:'b0000000-0000-0000-0000-000000000002',internal_name:'Early access',title:'Try early access',enabled:false});
function customerState(){const rows=fixture.customerRows;return{profile_id:fixture.profile.id,institute_id:fixture.profile.assigned_institute,server_now:new Date().toISOString(),active:rows.find(row=>!fixture.closed.has(row.id))||null,closed:rows.filter(row=>fixture.closed.has(row.id)),next_change_at:null}}
function reset(){Object.assign(fixture,{profile:{id:'actor',role:'checkit_admin',assigned_institute:'a'},rows:[{...first},{...second}],customerRows:[{...first},{...second,enabled:true}],closed:new Set(),calls:[],gate:null,readGate:null,error:null,listeners:new Set()})}
reset();
fixture.client={auth:{getUser:async()=>({data:{user:{id:fixture.profile.id}}}),onAuthStateChange:fn=>{fixture.listeners.add(fn);return{data:{subscription:{unsubscribe:()=>fixture.listeners.delete(fn)}}}}},from:()=>({select(){return this},eq(){return this},maybeSingle:async()=>({data:fixture.profile})}),rpc:async(name,input)=>{
 fixture.calls.push({name,input});
 if(name==='system_admin_banners'){if(fixture.error)return{error:fixture.error};return{data:{banners:fixture.rows.map(row=>({...row,status:bannerStatus(row)})),organizations:[{id:'a',name:'First organization'},{id:'b',name:'Second organization'}],server_now:new Date().toISOString()}}}
 if(name==='portal_banner_state'){const response=customerState();if(fixture.readGate)await fixture.readGate;return fixture.error?{error:fixture.error}:{data:response}}
 if(fixture.gate)await fixture.gate;if(fixture.error)return{error:fixture.error};
 if(name==='save_system_admin_banner'){const old=fixture.rows.find(row=>row.id===input.target_banner);if(String(old?.version||'0')!==input.expected_version)return{error:{code:'40001'}};const saved={...input.draft,id:input.target_banner,version:String(Number(input.expected_version)+1),closed_count:old?.closed_count||0,created_at:old?.created_at||new Date().toISOString()};fixture.rows=[...fixture.rows.filter(row=>row.id!==saved.id),saved];return{data:saved}}
 if(name==='remove_system_admin_banner'){fixture.rows=fixture.rows.filter(row=>row.id!==input.target_banner);return{data:{id:input.target_banner,removed:true}}}
 if(name==='set_portal_banner_closed'){if(input.closed)fixture.closed.add(input.target_banner);else fixture.closed.delete(input.target_banner);return{data:customerState()}}
 throw new Error(name);
}};
const cache=new Map();
async function component(name){
 const url=new URL(`../components/admin/banners/${name}`,import.meta.url);if(cache.has(url.href))return cache.get(url.href);
 const {code}=await transformWithEsbuild(await readFile(url,'utf8'),name,{loader:'jsx',jsx:'transform'});
 let compiled=code;const specs=[...code.matchAll(/from "([^"]+)"/g)].map(match=>match[1]);
 for(const spec of new Set(specs)){
  let target;
  if(spec==='react')target=reactUrl;else if(spec==='react-router-dom')target=routerUrl;else if(spec==='lucide-react')target=import.meta.resolve('lucide-react');
  else if(spec.endsWith('.css'))target=asModule('export default new Proxy({}, {get:(_,key)=>String(key)});');
  else if(spec.includes('SupabaseClients'))target=asModule('export default globalThis.__bannerUi.client;');
  else if(spec.endsWith('.jsx'))target=await component(spec.split('/').pop());
  else target=new URL(spec,url).href;
  compiled=compiled.replaceAll(`from ${JSON.stringify(spec)}`,`from ${JSON.stringify(target)}`);
 }
 const module=asModule(compiled);cache.set(url.href,module);return module;
}
const Provider=(await import(await component('PortalBannersProvider.jsx'))).default;
const CustomerBanner=(await import(await component('CustomerBanner.jsx'))).default;
const BannerNotifications=(await import(await component('BannerNotifications.jsx'))).default;
const BannersPage=(await import(await component('BannersPage.jsx'))).default;
const BannerEditorPage=(await import(await component('BannerEditorPage.jsx'))).default;
let root;
async function mount(mode='list',profile=fixture.profile){
 if(!root)root=createRoot(document.getElementById('root'));
 const children=mode==='customer'?React.createElement(Provider,{client:fixture.client},React.createElement(CustomerBanner),React.createElement(BannerNotifications)):
 React.createElement(Routes,null,React.createElement(Route,{path:'/institutes/banners',element:React.createElement(BannersPage,{client:fixture.client})}),React.createElement(Route,{path:'/institutes/banners/new',element:React.createElement(BannerEditorPage,{client:fixture.client})}),React.createElement(Route,{path:'/institutes/banners/:bannerId',element:React.createElement(BannerEditorPage,{client:fixture.client})}));
 await act(async()=>root.render(React.createElement(PortalProfileContext.Provider,{value:profile},React.createElement(MemoryRouter,{initialEntries:[mode==='editor'?'/institutes/banners/new':'/institutes/banners']},children))));
}
async function until(fn){for(let n=0;n<120;n++){if(fn())return;await act(async()=>new Promise(resolve=>setTimeout(resolve,5)))}assert.fail('Banner UI did not settle: '+document.body.textContent)}
async function input(node,value){await act(async()=>{Object.getOwnPropertyDescriptor(node.tagName==='TEXTAREA'?dom.window.HTMLTextAreaElement.prototype:node.tagName==='SELECT'?dom.window.HTMLSelectElement.prototype:dom.window.HTMLInputElement.prototype,'value').set.call(node,value);node.dispatchEvent(new dom.window.Event(node.tagName==='SELECT'?'change':'input',{bubbles:true}))})}
function field(name){return [...document.querySelectorAll('label')].find(label=>label.textContent.trim().startsWith(name))?.querySelector('input,textarea,select')}
async function click(selector){await act(async()=>document.querySelector(selector).click())}
afterEach(async()=>{if(root)await act(async()=>root.unmount());root=null;reset()});after(()=>dom.window.close());
test('manager filters real banner rows and verifies toggles and removal',async()=>{
 await mount();await until(()=>document.querySelectorAll('.row').length===2);
 await input(document.querySelector('[aria-label="Search banners"]'),'Early');assert.equal(document.querySelectorAll('.row').length,1);
 await click('[aria-label="Turn on Early access"]');await until(()=>fixture.rows.find(row=>row.id===second.id).enabled);
 await until(()=>document.querySelector('[aria-label="Turn off Early access"]'));
 await click('[aria-label="Remove Early access"]');await until(()=>document.querySelector('dialog'));
 await act(async()=>[...document.querySelectorAll('dialog button')].find(button=>button.textContent==='Remove').click());
 await until(()=>!document.querySelector('dialog'));assert.equal(fixture.rows.length,1);assert.match(document.body.textContent,/No banners match/);
});
test('editor previews, targets organizations, saves button settings and preserves drafts on focus',async()=>{
 await mount('editor');await until(()=>field('Internal name'));
 await input(field('Internal name'),'Customer release');await input(field('Title'),'A new update');await input(field('Text'),'Here is the update.');
 assert.match(document.querySelector('[aria-label="Banner preview"]').textContent,/A new update/);
 const buttons=[...document.querySelectorAll('[aria-label="Banner button type"] button')];await act(async()=>buttons.find(button=>button.textContent==='Book a call').click());
 await input(field('Calendar URL'),'https://calendar.example.test/book');
 await act(async()=>[...document.querySelectorAll('[aria-label="Banner audience"] button')].find(button=>button.textContent==='Chosen organizations').click());
 await input(field('Search organizations'),'Second');await act(async()=>[...document.querySelectorAll('.organizations label')].find(label=>label.textContent.includes('Second')).querySelector('input').click());
 const reads=fixture.calls.filter(call=>call.name==='system_admin_banners').length;
 await act(async()=>window.dispatchEvent(new dom.window.Event('focus')));assert.equal(field('Internal name').value,'Customer release');assert.equal(fixture.calls.filter(call=>call.name==='system_admin_banners').length,reads);
 await act(async()=>document.querySelector('form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
 await until(()=>fixture.calls.some(call=>call.name==='save_system_admin_banner'));
 const saved=fixture.calls.find(call=>call.name==='save_system_admin_banner').input;
 assert.deepEqual(saved.draft.institute_ids,['b']);assert.equal(saved.draft.button_type,'book_call');assert.equal(saved.draft.button_url,'https://calendar.example.test/book');
 await until(()=>document.querySelector('#banners-title'));
});
test('stale editor saves retain the draft and block another write',async()=>{
 await mount('editor');await until(()=>field('Internal name'));await input(field('Internal name'),'Draft');await input(field('Title'),'Title');await input(field('Text'),'Text');fixture.error={code:'40001'};
 await act(async()=>document.querySelector('form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
 await until(()=>document.querySelector('[role="alert"]'));assert.equal(field('Title').value,'Title');assert.equal(document.querySelector('button[type="submit"]').disabled,true);
});
test('customers see one banner, close it, and restore it through their notification bell',async()=>{
 fixture.profile={id:'member',role:'admin',assigned_institute:'a'};await mount('customer');await until(()=>document.querySelector('[aria-label="Close announcement: Update available"]'));
 assert.equal(document.querySelectorAll('.sidebarBanner article').length,1);
 await click('[aria-label="Close announcement: Update available"]');await until(()=>document.querySelector('[aria-label="Close announcement: Try early access"]'));
 await click('[aria-label="Notifications"]');await until(()=>document.querySelector('[aria-label="Bring back Update available"]'));
 await click('[aria-label="Bring back Update available"]');await until(()=>document.querySelector('[aria-label="Close announcement: Update available"]'));
 assert.equal(fixture.calls.filter(call=>call.name==='set_portal_banner_closed').length,2);
});
test('banner dismissal stays locked until confirmed and a failed close does not silently advance',async()=>{
 fixture.profile={id:'member',role:'viewer',assigned_institute:'a'};await mount('customer');await until(()=>document.querySelector('.sidebarBanner'));
 let release;fixture.gate=new Promise(resolve=>{release=resolve});fixture.error={code:'40001'};
 try{await click('[aria-label="Close announcement: Update available"]');assert.equal(document.querySelector('[aria-label="Close announcement: Update available"]').disabled,true);await click('[aria-label="Close announcement: Update available"]');assert.equal(fixture.calls.filter(call=>call.name==='set_portal_banner_closed').length,1);await act(async()=>release());await until(()=>!document.querySelector('.sidebarBanner')||!document.querySelector('[aria-label="Close announcement: Update available"]').disabled);assert.equal(fixture.closed.size,0)}finally{release()}
});
test('late customer responses cannot reveal the previous account banner',async()=>{
 fixture.profile={id:'first-member',role:'admin',assigned_institute:'a'};let release;fixture.readGate=new Promise(resolve=>{release=resolve});
 await mount('customer');await until(()=>fixture.calls.some(call=>call.name==='portal_banner_state'));
 fixture.readGate=null;fixture.profile={id:'second-member',role:'admin',assigned_institute:'b'};fixture.customerRows=[banner({title:'Second tenant only'})];
 try{await mount('customer',fixture.profile);await until(()=>document.querySelector('[aria-label="Close announcement: Second tenant only"]'));await act(async()=>release());assert.equal(document.querySelector('[aria-label="Close announcement: Update available"]'),null)}finally{release()}
});
test('missing setup fails closed and customer text is rendered as text',async()=>{
 fixture.error={code:'PGRST202'};await mount();await until(()=>document.querySelector('[role="alert"]'));assert.match(document.querySelector('[role="alert"]').textContent,/setup is not finished/);
 await act(async()=>root.unmount());root=null;fixture.error=null;fixture.profile={id:'member',role:'viewer',assigned_institute:'a'};fixture.customerRows=[banner({title:'<img src=x>',body:'<script>bad()</script>',dismissible:false})];
 await mount('customer');await until(()=>document.querySelector('.sidebarBanner'));assert.equal(document.querySelector('.sidebarBanner img'),null);assert.equal(document.querySelector('.sidebarBanner script'),null);assert.match(document.querySelector('.sidebarBanner').textContent,/<script>/);assert.equal(document.querySelector('.sidebarBanner button'),null);
});

test('System Admin accounts use previews instead of requesting customer banner delivery',async()=>{
 await mount('customer');
 assert.equal(fixture.calls.filter(call=>call.name==='portal_banner_state').length,0);
 assert.equal(document.querySelector('.sidebarBanner'),null);
});
