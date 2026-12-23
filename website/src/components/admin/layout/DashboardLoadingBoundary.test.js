import test, { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { readFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import { JSDOM } from 'jsdom';
import { transformWithEsbuild } from 'vite';
const dom=new JSDOM('<!doctype html><div id="root"></div>');
Object.assign(globalThis,{window:dom.window,document:dom.window.document,IS_REACT_ACT_ENVIRONMENT:true});
const {createRoot}=await import('react-dom/client');
const url=code=>`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const reactUrl=import.meta.resolve('react');
const css=url('export default {page:"page",pending:"pending",loading:"loading",shell:"shell",pendingShell:"pendingShell",shellLoading:"shellLoading",headerSlot:"headerSlot",shellBody:"shellBody",shellContent:"shellContent",contentLoading:"contentLoading"};');
const transform=await transformWithEsbuild(await readFile(new URL('./DashboardLoadingBoundary.jsx',import.meta.url),'utf8'),'Boundary.jsx',{loader:'jsx',jsx:'transform'});
const code=transform.code.replace(/from "react-dom"/g,`from ${JSON.stringify(import.meta.resolve('react-dom'))}`).replace(/from "react"/g,`from ${JSON.stringify(reactUrl)}`).replace(/from "[^"]+\.css"/g,`from ${JSON.stringify(css)}`).replace(/from "[^"]+LoadingIndicator.jsx"/g,`from ${JSON.stringify(url(`import React from ${JSON.stringify(reactUrl)};export default ()=>React.createElement('span',{role:'status'},'Loading dashboard');`))}`);
const {default:Boundary}=await import(url(code));
let root;
afterEach(async()=>{if(root)await act(async()=>root.unmount());root=null;});
after(()=>dom.window.close());
const render=async(first,second,error=false)=>act(async()=>{
 if(!root)root=createRoot(document.getElementById('root'));
 root.render(React.createElement(Boundary,null,
  React.createElement('section',{'data-panel':'first','data-report-loading':first},'Metrics'),
  React.createElement('section',{'data-panel':'second','aria-busy':second},error?React.createElement('p',{role:'alert'},'Retry'): 'Chart')));
});
test('one page loader waits for every panel and preserves mounted content',async()=>{
 await render(true,true);
 const panel=document.querySelector('[data-panel="first"]');
 assert.equal(document.querySelector('.pending').hasAttribute('inert'),true);
 assert.equal(document.querySelectorAll('[role="status"]').length,1);
 await render(false,true);
 assert.ok(document.querySelector('.pending'));
 await render(false,false);
 assert.equal(document.querySelector('.pending'),null);
 assert.equal(document.querySelector('[role="status"]'),null);
 assert.equal(document.querySelector('[data-panel="first"]'),panel);
 await render(true,false);
 assert.ok(document.querySelector('.pending'));
 await render(false,false,true);
 assert.equal(document.querySelector('.pending'),null);
 assert.equal(document.querySelector('[role="alert"]').textContent,'Retry');
});

const renderShell = async ({sidebar=false,map=false,chart=false,profile=false,pageKey='/dashboard/a',saving=false}={})=>act(async()=>{
 if(!root)root=createRoot(document.getElementById('root'));
 root.render(React.createElement(Boundary,{fullPage:true,pageKey,header:React.createElement('header',{'data-page-loading':profile},'Navigation')},
  React.createElement('aside',{'data-panel':'sidebar','data-page-loading':sidebar},'Locations'),
  React.createElement('aside',{'data-panel':'map','data-page-loading':map},'Map'),
  React.createElement('main',{'data-panel':'chart','data-report-loading':chart},'Chart'),
  React.createElement('form',{'aria-busy':saving},'Save')));
});
test('the full portal waits for sidebar, map and analytics before revealing the entire shell',async()=>{
 await renderShell({sidebar:true,map:true,chart:true});
 const map=document.querySelector('[data-panel="map"]');
 assert.ok(document.querySelector('.pendingShell header'));
 assert.equal(document.querySelector('.pendingShell').hasAttribute('inert'),true);
 assert.equal(document.querySelector('.pendingShell').getAttribute('aria-hidden'),'true');
 assert.equal(document.querySelectorAll('.shellLoading').length,1);
 await renderShell({map:true,chart:true});
 assert.ok(document.querySelector('.pendingShell'));
 await renderShell({chart:true});
 assert.ok(document.querySelector('.pendingShell'));
 await renderShell();
 assert.equal(document.querySelector('.pendingShell'),null);
 assert.equal(document.querySelector('[data-panel="map"]'),map);
});
test('background updates and saving cannot cover a revealed portal, while navigation waits again',async()=>{
 await renderShell();
 await renderShell({sidebar:true,map:true,chart:true,saving:true});
 assert.equal(document.querySelector('.pendingShell'),null);
 await renderShell({pageKey:'/dashboard/b',map:true});
 assert.ok(document.querySelector('.pendingShell'));
 await renderShell({pageKey:'/dashboard/b',saving:true});
 assert.equal(document.querySelector('.pendingShell'),null);
 assert.equal(document.querySelector('form').getAttribute('aria-busy'),'true');
});
test('full page loading releases settled errors and clears its observer on unmount',async()=>{
 await renderShell({map:true});
 const panel=document.querySelector('[data-panel="map"]');
 await act(async()=>{panel.dataset.pageLoading='false';panel.textContent='Map unavailable. Retry';});
 assert.equal(document.querySelector('.pendingShell'),null);
 assert.match(panel.textContent,/unavailable/);
 await act(async()=>root.unmount());root=null;
 await act(async()=>{panel.dataset.pageLoading='true';});
 assert.equal(document.querySelector('.shellLoading'),null);
});

test('header profile readiness participates in the initial page reveal',async()=>{
 await renderShell({profile:true});
 assert.ok(document.querySelector('.pendingShell header'));
 await renderShell();
 assert.equal(document.querySelector('.pendingShell'),null);
});

test('tab navigation keeps the same navbar visible while all content below it waits',async()=>{
 await renderShell();
 const header=document.querySelector('header');
 const map=document.querySelector('[data-panel="map"]');
 await renderShell({pageKey:'/team',sidebar:true,map:true,chart:true});
 assert.equal(document.querySelector('header'),header);
 assert.equal(header.closest('[inert]'),null);
 assert.equal(header.closest('[aria-hidden="true"]'),null);
 assert.equal(document.querySelector('.shellLoading'),null);
 assert.equal(document.querySelectorAll('.contentLoading').length,1);
 assert.ok(document.querySelector('.pendingShell [data-panel="sidebar"]'));
 assert.ok(document.querySelector('.pendingShell [data-panel="map"]'));
 assert.ok(document.querySelector('.pendingShell [data-panel="chart"]'));
 await renderShell({pageKey:'/team',chart:true});
 assert.ok(document.querySelector('.contentLoading'));
 await renderShell({pageKey:'/team'});
 assert.equal(document.querySelector('.contentLoading'),null);
 assert.equal(document.querySelector('[data-panel="map"]'),map);
});
test('a fresh portal mount uses a full-page loader again',async()=>{
 await renderShell();
 await act(async()=>root.unmount());root=null;
 await renderShell({map:true});
 assert.ok(document.querySelector('.shellLoading'));
 assert.ok(document.querySelector('header').closest('[inert]'));
 assert.equal(document.querySelector('.contentLoading'),null);
});
