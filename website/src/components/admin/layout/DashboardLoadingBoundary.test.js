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
const css=url('export default {page:"page",pending:"pending",loading:"loading"};');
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
