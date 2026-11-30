import test, { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { transformWithEsbuild } from 'vite';
import { getProfilePhotoCrop } from './ProfilePhoto.js';

const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://example.test' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
const original = { Image: globalThis.Image, create: URL.createObjectURL, revoke: URL.revokeObjectURL };
const fixture = { revoked: [], saved: [], canceled: 0, decodeError: null, gate: null, width: 1200, height: 800 };
URL.createObjectURL = () => 'blob:local-profile-preview';
URL.revokeObjectURL = url => fixture.revoked.push(url);
globalThis.Image = class {
  naturalWidth = fixture.width; naturalHeight = fixture.height;
  async decode() { if (fixture.gate) await fixture.gate; if (fixture.decodeError) throw fixture.decodeError; }
};
const reactUrl = import.meta.resolve('react');
const transformed = await transformWithEsbuild(await readFile(new URL('./ProfilePhotoEditor.jsx', import.meta.url), 'utf8'), 'ProfilePhotoEditor.jsx', { loader: 'jsx', jsx: 'transform' });
const asModule = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const code = transformed.code.replace(/from "react"/g, `from ${JSON.stringify(reactUrl)}`)
  .replace(/from "\.\/ProfilePhoto.js"/g, `from ${JSON.stringify(new URL('./ProfilePhoto.js', import.meta.url).href)}`)
  .replace(/from "\.\/ProfileModal.module.css"/g, `from ${JSON.stringify(asModule('export default new Proxy({}, {get:(_,key)=>String(key)});'))}`);
const { default: Editor } = await import(asModule(code));
const { createRoot } = await import('react-dom/client');
const file = new dom.window.File(['photo'], 'profile.png', { type: 'image/png' });
let root;
const props = busy => ({ file, busy, onSave: crop => fixture.saved.push(crop), onCancel: () => fixture.canceled++ });
const mount = async (options = {}) => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root'));
  await act(async () => root.render(React.createElement(Editor, { ...props(false), ...options })));
};
const button = text => [...document.querySelectorAll('button')].find(item => item.textContent === text);
const setZoom = async value => act(async () => {
  const input = document.querySelector('[aria-label="Photo zoom"]');
  Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, String(value));
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
});
const pointer = async (type, x, y, pointerId = 1) => act(async () => {
  const preview = document.querySelector('.cropPreview');
  preview.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200 * fixture.height / fixture.width });
  const event = new dom.window.MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  preview.dispatchEvent(event);
});
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = null;
  Object.assign(fixture, { revoked: [], saved: [], canceled: 0, decodeError: null, gate: null, width: 1200, height: 800 });
});
after(() => { globalThis.Image = original.Image; URL.createObjectURL = original.create; URL.revokeObjectURL = original.revoke; dom.window.close(); });


test('reopening a saved avatar uses its entire frame and saving does not crop it again', async () => {
  fixture.width = fixture.height = 512;
  await mount({ isSavedPhoto: true });
  const picture = document.querySelector('.cropPreview img');
  const guide = document.querySelector('.cropGuide');
  assert.equal(picture.style.width, '100%');
  assert.equal(picture.style.height, '100%');
  assert.equal(picture.style.left, '0%');
  assert.equal(picture.style.top, '0%');
  assert.equal(guide.style.width, '100%');
  assert.equal(guide.style.height, '100%');
  await act(async () => button('Save photo').click());
  assert.deepEqual(getProfilePhotoCrop(512, 512, fixture.saved[0]), { x: 0, y: 0, size: 512 });
});

test('saved photos keep finite coordinates when dragging or pinching back to the full frame', async () => {
  fixture.width = fixture.height = 512;
  await mount({ isSavedPhoto: true });
  await pointer('pointerdown', 100, 100);
  await pointer('pointermove', 125, 100);
  await pointer('pointerup', 125, 100);
  await act(async () => button('Save photo').click());
  assert.deepEqual(fixture.saved[0], { zoom: 1, offsetX: 0.5, offsetY: 0.5, frameRatio: 1 });
  await pointer('pointerdown', 50, 100, 1);
  await pointer('pointerdown', 150, 100, 2);
  await pointer('pointermove', 250, 100, 2);
  assert.equal(document.querySelector('[aria-label="Photo zoom"]').value, '2');
  await pointer('pointermove', 150, 100, 2);
  await pointer('pointerup', 150, 100, 2);
  await pointer('pointerup', 50, 100, 1);
  await act(async () => button('Save photo').click());
  assert.deepEqual(fixture.saved[1], fixture.saved[0]);
  assert.deepEqual(getProfilePhotoCrop(512, 512, fixture.saved[1]), { x: 0, y: 0, size: 512 });
});

test('replacing a saved avatar starts a fresh crop for the newly chosen image', async () => {
  fixture.width = fixture.height = 512;
  await mount({ isSavedPhoto: true });
  await setZoom(2);
  const replacement = new dom.window.File(['new-photo'], 'replacement.png', { type: 'image/png' });
  await act(async () => root.render(React.createElement(Editor, { ...props(false), file: replacement, isSavedPhoto: false })));
  assert.equal(document.querySelector('.cropGuide').style.width, '80%');
  await act(async () => button('Save photo').click());
  assert.deepEqual(fixture.saved[0], { zoom: 1, offsetX: 0.5, offsetY: 0.5, frameRatio: 0.8 });
});

test('photo zoom changes the preview crop and the saved selection', async () => {
  await mount();
  assert.equal(document.querySelector('.cropPreview img').style.width, '100%');
  await setZoom(2);
  assert.equal(document.querySelector('.cropPreview img').style.width, '200%');
  await act(async () => button('Save photo').click());
  assert.deepEqual(fixture.saved, [{ zoom: 2, offsetX: 0.5, offsetY: 0.5, frameRatio: 0.8 }]);
});

test('the entire selected image is visible beneath a centered circular crop guide', async () => {
  await mount();
  const stage=document.querySelector('[aria-label="Photo with circular crop guide"]');
  assert.ok(stage);
  assert.equal(document.querySelector('[aria-label="Photo horizontal position"]'),null);
  assert.equal(stage.style.aspectRatio,'1200 / 800');
  const picture=stage.querySelector('img');
  assert.equal(picture.style.width,'100%');
  assert.equal(picture.style.height,'100%');
  assert.equal(picture.style.left,'0%');
  assert.equal(picture.style.top,'0%');
  const guide=stage.querySelector('.cropGuide');
  assert.equal(guide.getAttribute('aria-hidden'),'true');
  assert.ok(Math.abs(parseFloat(guide.style.width)-53.3333333333)<1e-6);
  assert.equal(guide.style.height,'80%');
});

test('square photos drag left and right at minimum zoom without changing zoom', async () => {
  fixture.width=fixture.height=512;
  await mount();
  await pointer('pointerdown',100,100);
  await pointer('pointermove',125,100);
  assert.equal(document.querySelector('[aria-label="Photo zoom"]').value,'1');
  await pointer('pointerup',125,100);
  await act(async()=>button('Save photo').click());
  assert.deepEqual(fixture.saved[0],{zoom:1,offsetX:0,offsetY:0.5,frameRatio:0.8});
  await pointer('pointerdown',100,100);
  await pointer('pointermove',50,100);
  await pointer('pointerup',50,100);
  await act(async()=>button('Save photo').click());
  assert.deepEqual(fixture.saved[1],{zoom:1,offsetX:1,offsetY:0.5,frameRatio:0.8});
});

test('dragging and zooming out preserve the selected zoom and position instead of resetting them', async () => {
  fixture.width=fixture.height=512;
  await mount();
  await setZoom(2);
  await pointer('pointerdown',100,100);
  await pointer('pointermove',125,100);
  await pointer('pointerup',125,100);
  await act(async()=>button('Save photo').click());
  const positioned=fixture.saved[0];
  assert.equal(positioned.zoom,2);
  assert.ok(positioned.offsetX<0.5);
  await setZoom(1);
  await act(async()=>button('Save photo').click());
  assert.equal(fixture.saved[1].zoom,1);
  assert.equal(fixture.saved[1].offsetX,positioned.offsetX);
  await pointer('pointerdown',100,100);
  await pointer('pointermove',110,100);
  await pointer('pointerup',110,100);
  await act(async()=>button('Save photo').click());
  assert.equal(fixture.saved[2].zoom,1);
  assert.ok(fixture.saved[2].offsetX<positioned.offsetX);
});

test('the mouse wheel changes zoom intentionally and prevents the photo panel from scrolling', async () => {
  await mount();
  const stage=document.querySelector('.cropPreview');
  const wheel=new dom.window.WheelEvent('wheel',{deltaY:-100,bubbles:true,cancelable:true});
  await act(async()=>stage.dispatchEvent(wheel));
  assert.equal(wheel.defaultPrevented,true);
  assert.equal(document.querySelector('[aria-label="Photo zoom"]').value,'1.1');
  await pointer('pointerdown',100,100);
  await pointer('pointermove',110,100);
  await pointer('pointerup',110,100);
  assert.equal(document.querySelector('[aria-label="Photo zoom"]').value,'1.1');
  await setZoom(1);
  await act(async()=>stage.dispatchEvent(new dom.window.WheelEvent('wheel',{deltaY:100,bubbles:true,cancelable:true})));
  assert.equal(document.querySelector('[aria-label="Photo zoom"]').value,'1');
});

test('the saved crop stays aligned with the circle after zooming and dragging every image shape', async () => {
  await mount();
  for (const [width,height] of [[512,512],[1200,800],[600,900]]) {
    fixture.width=width; fixture.height=height;
    const replacement=new dom.window.File(['photo'],`${width}-${height}.webp`,{type:'image/webp'});
    await act(async()=>root.render(React.createElement(Editor,{...props(false),file:replacement})));
    await setZoom(1.75);
    await pointer('pointerdown',100,100);
    await pointer('pointermove',112,92);
    await pointer('pointerup',112,92);
    await act(async()=>button('Save photo').click());
    const selected=getProfilePhotoCrop(width,height,fixture.saved.at(-1));
    const picture=document.querySelector('.cropPreview img');
    const guide=document.querySelector('.cropGuide');
    const scaleX=parseFloat(picture.style.width)/100;
    const scaleY=parseFloat(picture.style.height)/100;
    const centerX=parseFloat(picture.style.left)/100+(selected.x+selected.size/2)/width*scaleX;
    const centerY=parseFloat(picture.style.top)/100+(selected.y+selected.size/2)/height*scaleY;
    assert.ok(Math.abs(centerX-0.5)<1e-9);
    assert.ok(Math.abs(centerY-0.5)<1e-9);
    assert.ok(Math.abs(selected.size/width*scaleX-parseFloat(guide.style.width)/100)<1e-9);
    assert.ok(Math.abs(selected.size/height*scaleY-parseFloat(guide.style.height)/100)<1e-9);
  }
});

test('dragging repositions the image, stays inside its bounds, and saves that crop', async () => {
  await mount();
  await setZoom(2);
  await pointer('pointerdown', 100, 100);
  await pointer('pointermove', 150, 100);
  await pointer('pointerup', 150, 100);
  await act(async () => button('Save photo').click());
  assert.ok(Math.abs(fixture.saved[0].offsetX-0.329545454545)<1e-8);
  assert.equal(fixture.saved[0].offsetY, 0.5);
  await pointer('pointerdown', 100, 100);
  await pointer('pointermove', 10000, 10000);
  await pointer('pointerup', 10000, 10000);
  await act(async () => button('Save photo').click());
  assert.equal(fixture.saved[1].offsetX, 0);
  assert.equal(fixture.saved[1].offsetY, 0);
});

test('two fingers zoom the circular crop and continue panning when one finger lifts', async () => {
  await mount();
  assert.ok(document.querySelector('[aria-label="Photo with circular crop guide"]'));
  await pointer('pointerdown',50,100,1);
  await pointer('pointerdown',150,100,2);
  await pointer('pointermove',200,100,2);
  assert.equal(document.querySelector('[aria-label="Photo zoom"]').value,'1.5');
  await pointer('pointermove',0,100,1);
  assert.equal(document.querySelector('[aria-label="Photo zoom"]').value,'2');
  await pointer('pointerup',200,100,2);
  await pointer('pointermove',20,100,1);
  await pointer('pointerup',20,100,1);
  await act(async()=>button('Save photo').click());
  assert.equal(fixture.saved[0].zoom,2);
  assert.ok(fixture.saved[0].offsetX>0 && fixture.saved[0].offsetX<0.5);
});

test('keyboard positioning works and a canceled pointer gesture restores its starting position', async () => {
  await mount();
  await setZoom(2);
  await pointer('pointerdown', 100, 100);
  await pointer('pointermove', 150, 100);
  await pointer('pointercancel', 150, 100);
  await act(async () => document.querySelector('.cropPreview').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })));
  await act(async () => button('Save photo').click());
  assert.equal(fixture.saved[0].offsetX, 0.47);
});

test('busy uploads disable crop actions and canceling never saves a selection', async () => {
  await mount();
  await act(async () => root.render(React.createElement(Editor, props(true))));
  assert.equal(document.querySelector('[aria-label="Photo zoom"]').disabled, true);
  assert.equal(button('Cancel').disabled, true);
  assert.ok([...document.querySelectorAll('button')].every(item => item.disabled));
  await act(async () => root.render(React.createElement(Editor, props(false))));
  await act(async () => button('Cancel').click());
  assert.equal(fixture.canceled, 1);
  assert.deepEqual(fixture.saved, []);
});

test('closing the editor releases its private temporary image URL', async () => {
  await mount();
  await act(async () => root.unmount()); root = null;
  assert.deepEqual(fixture.revoked, ['blob:local-profile-preview']);
});

test('unreadable images cannot be saved and allow cancellation', async () => {
  fixture.decodeError = new Error('Corrupt image');
  await mount();
  assert.ok(document.querySelector('[role="alert"]'));
  assert.equal(button('Save photo').disabled, true);
  assert.equal(button('Cancel').disabled, false);
  assert.equal(document.querySelector('.cropPreview'), null);
});

test('choosing a different photo resets its crop and releases the previous preview', async () => {
  await mount();
  await setZoom(2);
  const replacement=new dom.window.File(['new-photo'],'replacement.png',{type:'image/png'});
  await act(async()=>root.render(React.createElement(Editor,{...props(false),file:replacement})));
  assert.equal(document.querySelector('[aria-label="Photo zoom"]').value,'1');
  assert.deepEqual(fixture.revoked,['blob:local-profile-preview']);
  await act(async()=>button('Save photo').click());
  assert.deepEqual(fixture.saved,[{zoom:1,offsetX:0.5,offsetY:0.5,frameRatio:0.8}]);
});

test('an unreadable photo can be replaced without leaving the popup', async () => {
  fixture.decodeError=new Error('Corrupt image');
  await mount();
  fixture.decodeError=null;
  const replacement=new dom.window.File(['new-photo'],'replacement.png',{type:'image/png'});
  await act(async()=>root.render(React.createElement(Editor,{...props(false),file:replacement})));
  assert.equal(document.querySelector('[role="alert"]'),null);
  assert.equal(button('Save photo').disabled,false);
});

test('an empty editor offers photo selection while Save stays disabled', async () => {
  document.body.innerHTML='<div id="root"></div>';
  root=createRoot(document.getElementById('root'));
  let chosen=0;
  await act(async()=>root.render(React.createElement(Editor,{...props(false),file:null,onChoose:()=>chosen++})));
  await act(async()=>button('Choose photo').click());
  assert.equal(chosen,1);
  assert.equal(button('Save photo').disabled,true);
});
