import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCsv, escapeCsvValue } from '../src/lib/csvExport.js';

test('untrusted labels and headers cannot become spreadsheet formulas', () => {
    for (const value of ['=1+1', '+SUM(A1)', '-1+2', '@SUM(A1)', ' \t=1', '\r=1', '\nlabel', '\0=1']) {
        assert.ok(escapeCsvValue(value).startsWith('"\''));
    }
    assert.equal(buildCsv([{ '=heading': '=1+1' }]), '"\'=heading"\r\n"\'=1+1"');
});

test('numeric measurements, multiline labels, quotes and empty exports remain valid', () => {
    assert.equal(escapeCsvValue(-3), '"-3"');
    assert.equal(escapeCsvValue('A,"B"\nC'), '"A,""B""\nC"');
    assert.equal(escapeCsvValue(null), '');
    assert.equal(buildCsv([]), '');
});
