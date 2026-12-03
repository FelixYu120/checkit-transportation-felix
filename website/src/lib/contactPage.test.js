import test, { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { transformWithEsbuild } from 'vite';
import { CHECKIT_CONTACT_EMAIL } from '../config/contact.js';

const dom = new JSDOM('<!doctype html><body/>', { url: 'https://example.test/contact' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
const fixture = globalThis.__contactPageTest = { links: [] };
const moduleUrl = value => `data:text/javascript;base64,${Buffer.from(value).toString('base64')}`;
const reactUrl = import.meta.resolve('react');
const source = await readFile(new URL('../components/pages/Contact.jsx', import.meta.url), 'utf8');
const transformed = await transformWithEsbuild(source, 'Contact.jsx', { loader: 'jsx', jsx: 'transform' });
const code = transformed.code.replace(/(^import\s+([\s\S]*?)\s+from\s*)(["'])([^"']+)\3/gm, (_match, prefix, clause, _quote, path) => {
    let target;
    if (path === 'react') target = reactUrl;
    else if (path === 'react-router-dom') target = moduleUrl(`import React from ${JSON.stringify(reactUrl)};export const Link=({to,...props})=>React.createElement('a',{href:to,...props});`);
    else if (path === 'lucide-react') target = moduleUrl(clause.match(/\{([^}]+)\}/)[1].split(',').map(name => `export const ${name.trim()}=()=>null;`).join('\n'));
    else if (path.endsWith('.css')) target = moduleUrl('export default new Proxy({},{get:(_,key)=>String(key)});');
    else if (path.includes('/config/contact')) target = new URL('../config/contact.js', import.meta.url).href;
    else throw new Error(path);
    return prefix + JSON.stringify(target);
}).replace('window.location.assign(', 'globalThis.__contactPageTest.links.push(');
const { default: Contact } = await import(moduleUrl(code));
const { createRoot } = await import('react-dom/client');
let root;
afterEach(async () => { if (root) await act(async () => root.unmount()); root = null; fixture.links = []; });
after(() => dom.window.close());
async function mount() {
    document.body.innerHTML = '<div id="root"></div>';
    root = createRoot(document.getElementById('root'));
    await act(async () => root.render(React.createElement(Contact)));
}
async function enter(id, value) {
    const field = document.getElementById(id);
    const type = field.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement : dom.window.HTMLInputElement;
    await act(async () => {
        Object.getOwnPropertyDescriptor(type.prototype, 'value').set.call(field, value);
        field.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
}
test('opening an email safely encodes its contents and preserves the message draft', async () => {
    await mount();
    const subject = 'Access & support?';
    const message = 'Hello\nProject: "A&B" <details>';
    await enter('contact-subject', subject);
    await enter('contact-message', message);
    await act(async () => document.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })));
    const target = new URL(fixture.links[0]);
    assert.equal(target.protocol, 'mailto:');
    assert.equal(target.pathname, CHECKIT_CONTACT_EMAIL);
    assert.equal(target.searchParams.get('subject'), subject);
    assert.equal(target.searchParams.get('body'), message);
    assert.equal(document.getElementById('contact-message').value, message);
    assert.equal(document.getElementById('contact-subject').value, subject);
});
test('the direct email text matches its destination and form fields have visible labels', async () => {
    await mount();
    const link = document.querySelector('a[href^="mailto:"]');
    assert.equal(link.getAttribute('href'), `mailto:${CHECKIT_CONTACT_EMAIL}`);
    assert.ok(link.textContent.includes(CHECKIT_CONTACT_EMAIL));
    assert.match(document.getElementById('contact-subject').labels[0].textContent, /Subject/);
    assert.match(document.getElementById('contact-message').labels[0].textContent, /Message/);
    if (source.includes('Developer resources')) assert.ok(document.querySelector('a[href="/api-access"]'));
});
