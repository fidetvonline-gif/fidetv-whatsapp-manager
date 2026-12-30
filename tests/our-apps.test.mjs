import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('footer Our Apps switcher lists all seven FideTV apps and the /apps hub', () => {
  assert.match(html, /<nav class="our-apps" aria-label="Our Apps">/);
  assert.match(html, /href="https:\/\/fidetv\.online\/apps"[^>]*>Our Apps</);
  for (const [name, href] of [
    ['FideTV', 'https://fidetv.online'],
    ['Attendix', 'https://attendixv2.fidetv.online'],
    ['UKADA', 'https://ukada.fidetv.online'],
    ['SpicyCircle', 'https://spicycircle.fidetv.online'],
    ['WhatsApp Manager', 'https://whatsapp.fidetv.online'],
    ['Style Hub', 'https://fashionstore.fidetv.online'],
    ['Portfolio', 'https://fidelissibe.fidetv.online'],
  ]) {
    assert.ok(html.includes(`href="${href}"`), `missing ${href}`);
    assert.ok(html.includes(`>${name}</a>`), `missing ${name}`);
  }
  // Exactly seven switcher entries, this app marked current.
  const switcher = html.match(/<nav class="our-apps"[\s\S]*?<\/nav>/)[0];
  assert.equal((switcher.match(/<li>/g) || []).length, 7);
  assert.match(switcher, /href="https:\/\/whatsapp\.fidetv\.online" aria-current="page"/);
});

test('PIN gate and contacts UI are untouched by the footer switcher', () => {
  assert.match(html, /id="gate"/);
  assert.match(html, /id="pinInput"/);
  assert.match(html, /id="contactRows"/);
  assert.doesNotMatch(html.match(/<div id="gate">[\s\S]*?<\/div><\/div>/)[0], /our-apps/);
});
