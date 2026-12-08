import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { renderHome } from '../../src/lib/seo';

const template = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'index.html'), 'utf8');
const base = {
  businessName: 'Party Hire', contactPhone: '', serviceArea: '', areasCovered: [] as string[],
  maxDeliveryMiles: 30, tablePrice: 7.5, chairPrice: 1.5, homePostcode: 'M20 2AA',
};

test('without an area set, the page still works and mentions no area', () => {
  const html = renderHome(template, base, 'https://example.com');
  assert.match(html, /<title>Party Hire – Table &amp; Chair Hire, Book Online<\/title>/);
  assert.doesNotMatch(html, /Which areas do you cover/);
  assert.doesNotMatch(html, /<!--(SEO_HEAD|AREA_)/);
  assert.match(html, /<link rel="canonical" href="https:\/\/example.com\/" \/>/);
});

test('settings cannot break out of the page', () => {
  const html = renderHome(template, { ...base, businessName: '<script>x</script>', serviceArea: '</script><b>' }, 'https://example.com');
  assert.doesNotMatch(html, /<script>x<\/script>/);
  assert.doesNotMatch(html, /<\/script><b>/);
  assert.match(html, /\\u003c\/script>\\u003cb>/); // inside the JSON for Google, safely escaped
});

test("the title doesn't repeat itself when the business name already says table & chair hire", () => {
  const html = renderHome(template, { ...base, businessName: 'Party Table & Chair Hire', serviceArea: 'Didsbury' }, 'https://example.com');
  assert.match(html, /<title>Party Table &amp; Chair Hire in Didsbury \| Book Online<\/title>/);
});
