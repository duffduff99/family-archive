import { describe, expect, it } from 'vitest';
import { fileUriToRef, legacyFileToUri, pathToFileUri, fileUriToLegacy } from '../src/gedcom/paths.js';

describe('file paths', () => {
  it('encodes relative paths as URI references and back', () => {
    const p = "Mom's Side/Letters/1923 letter #2.pdf";
    const uri = pathToFileUri(p);
    expect(uri).toBe('Mom%27s%20Side/Letters/1923%20letter%20%232.pdf');
    expect(fileUriToRef(uri)).toEqual({ kind: 'local', path: p });
  });
  it('keeps non-ASCII readable after decoding', () => {
    expect(fileUriToRef(pathToFileUri('Müller/Göteborg.jpg'))).toEqual({ kind: 'local', path: 'Müller/Göteborg.jpg' });
  });
  it('recognises URLs and absolute paths', () => {
    expect(fileUriToRef('https://example.org/a.jpg')).toEqual({ kind: 'external', url: 'https://example.org/a.jpg' });
    const win = legacyFileToUri('C:\\Users\\Someone\\Family Scans\\a.jpg');
    expect(win).toBe('file:///C:/Users/Someone/Family%20Scans/a.jpg');
    expect(fileUriToRef(win)).toEqual({ kind: 'absolute', path: '/C:/Users/Someone/Family Scans/a.jpg' });
  });
  it('converts 5.5.1 relative paths with backslashes', () => {
    expect(legacyFileToUri('Photos\\Old Farm.jpg')).toBe('Photos/Old%20Farm.jpg');
    expect(fileUriToLegacy('Photos/Old%20Farm.jpg')).toBe('Photos/Old Farm.jpg');
  });
});
