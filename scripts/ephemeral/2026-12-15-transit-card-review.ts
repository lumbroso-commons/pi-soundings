// ADR-0002 review: compare the text shown before Enter with what reaches the model.
// Run with Node 22.19+: node scripts/ephemeral/2026-12-15-transit-card-review.ts
// Real prompt, editor, tray and store; simulated keys in an isolated mock Pi session.
// 2026-12-15, 03de11b prompt/tray with store edits in progress: Enter chose short;
// no default read as irreversible; defer denied the default; an erased note was sent
// despite its absence from Submit. Routed to Fathom for the ADR-0002 pass.
import { mkdtempSync, rmSync } from 'node:fs';
import { createMockPiHarness } from '../../tests/helpers/mock-pi.ts';

const agentDir = mkdtempSync('scripts/ephemeral/transit-review-');
try {
  const h = createMockPiHarness({ agentDir, cwd: process.cwd() });
  const ask = {
    question: 'Which report should I draft?',
    options: [
      { id: 'short', label: 'Summary' },
      { id: 'long', label: 'Full report' },
    ],
    recommended_id: 'long',
    reversible: true,
  };
  h.setCustomDriver(s => {
    console.log(s.render(40).join('\n'));
    s.sendKey('\r');
  });
  const picked = await h.executeTakeSounding({ ...ask, reversible_default_id: 'short' });
  console.log('Enter picked:', picked.details.chosenOptionId);

  h.setCustomDriver(s => {
    console.log(s.render(40).join('\n'));
    s.sendKey('d');
  });
  await h.executeTakeSounding(ask);
  const deferred = await h.executeTakeSounding({ ...ask, reversible_default_id: 'short' });
  console.log('Deferred with default:', deferred.content[0].text);

  h.setCustomDriver(s => {
    s.sendKey('n');
    s.typeText('Draft');
    s.sendKey('\r');
    s.sendKey('1'); // Stage with note, advancing to card two.
    s.sendKey('\x1b[D'); // Left: revisit card one.
    s.sendKey('n');
    for (const _ of 'Draft') s.sendKey('\x7f');
    s.sendKey('\r'); // Save the now-empty note.
    s.sendKey('\t'); // Skip the second card without restaging the first.
    s.sendKey('\t');
    console.log(s.render(40).join('\n'));
    s.sendKey('\r');
  });
  await h.runCommand('soundings');
  console.log('Delivered:', h.sentMessages[0]?.message.content);
} finally {
  rmSync(agentDir, { recursive: true, force: true });
}
