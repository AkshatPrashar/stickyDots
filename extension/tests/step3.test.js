import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUrl } from '../src/url.js';
import { findBestMatchIndices, normalizeWhitespace } from '../src/anchor.js';

test('normalizeUrl removes tracking parameters and keeps real query params', () => {
  const input =
    'https://example.com/article?id=42&utm_source=twitter&utm_campaign=launch&gclid=abc123&fbclid=xyz789&page=2';
  const result = normalizeUrl(input);
  assert.equal(result, 'https://example.com/article?id=42&page=2');
});

test('normalizeUrl sorts remaining query parameters for consistent matching', () => {
  const a = normalizeUrl('https://example.com/items?b=2&a=1');
  const b = normalizeUrl('https://example.com/items?a=1&b=2&utm_medium=email');
  assert.equal(a, b);
});

test('normalizeUrl removes normal #section hashes', () => {
  const a = normalizeUrl('https://en.wikipedia.org/wiki/Sticky_note#History');
  const b = normalizeUrl('https://en.wikipedia.org/wiki/Sticky_note');
  assert.equal(a, b);
  assert.equal(a, 'https://en.wikipedia.org/wiki/Sticky_note');
});

test('normalizeUrl keeps #/ and #! SPA routes', () => {
  assert.equal(
    normalizeUrl('https://example.com/#/notes/12?utm_source=mail'),
    'https://example.com/#/notes/12'
  );
  assert.equal(
    normalizeUrl('https://example.com/#!/dashboard?gclid=123'),
    'https://example.com/#!/dashboard'
  );
});

test('normalizeUrl for Google Search keeps only q, tbm, and udm', () => {
  const firstSearch = normalizeUrl(
    'https://www.google.com/search?q=stickydot&oq=stickydot&gs_lcrp=xyz&sourceid=chrome&ie=UTF-8&rlz=1C1'
  );
  const repeatSearch = normalizeUrl(
    'https://www.google.com/search?q=stickydot&ved=2ahUKE&ei=abc123&sxsrf=999'
  );
  assert.equal(firstSearch, 'https://www.google.com/search?q=stickydot');
  assert.equal(firstSearch, repeatSearch);

  const imageSearch = normalizeUrl(
    'https://www.google.co.in/search?tbm=isch&q=cats&source=lnms&sa=X'
  );
  assert.equal(imageSearch, 'https://www.google.co.in/search?q=cats&tbm=isch');

  const udmSearch = normalizeUrl(
    'https://www.google.com/search?q=react&udm=14&oq=react'
  );
  assert.equal(udmSearch, 'https://www.google.com/search?q=react&udm=14');
});

test('normalizeUrl matches old Step 2 URLs with tracking params or hashes', () => {
  const step2SavedUrl =
    'https://en.wikipedia.org/wiki/JavaScript?utm_source=share#Syntax';
  const reopenedUrl = 'https://en.wikipedia.org/wiki/JavaScript';
  assert.equal(normalizeUrl(step2SavedUrl), normalizeUrl(reopenedUrl));
});

test('findBestMatchIndices uses prefix and suffix to pick the right duplicate', () => {
  const pageText =
    'First section talks about JavaScript in browsers. Second section talks about JavaScript on servers. Third section talks about JavaScript for extensions.';

  const matches = findBestMatchIndices(
    pageText,
    'JavaScript',
    'Second section talks about ',
    ' on servers.'
  );

  assert.equal(matches.length, 3);
  const best = matches[0];
  assert.equal(pageText.slice(best.start, best.end), 'JavaScript');
  assert.equal(
    pageText.slice(best.start - 15, best.end + 12),
    'on talks about JavaScript on servers.'
  );
});

test('findBestMatchIndices still finds old Step 2 notes with empty prefix/suffix', () => {
  const pageText = 'Alpha beta gamma delta.';
  const matches = findBestMatchIndices(pageText, 'beta gamma', '', '');
  assert.equal(matches.length, 1);
  assert.equal(pageText.slice(matches[0].start, matches[0].end), 'beta gamma');
});

test('normalizeWhitespace collapses newlines and repeated spaces', () => {
  assert.equal(
    normalizeWhitespace('  hello \n\t  world   test '),
    'hello world test'
  );
});
