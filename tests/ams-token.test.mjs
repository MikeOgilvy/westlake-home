import test from 'node:test';
import assert from 'node:assert/strict';
import { Ams, AmsAuthError } from '../ams.mjs';

const fake = html => {
  const ams = new Ams({ dataDir: '/tmp/westlake-home-token-test', loadSso: () => [] });
  ams.get = async () => ({ text: html });
  return ams;
};

test('missing enrollment token asks for a fresh login', async () => {
  await assert.rejects(fake('<html>sign in</html>').csToken_(), error =>
    error instanceof AmsAuthError && error.code === 'relogin_required');
});

test('existing enrollment token still decodes', async () => {
  assert.equal(await fake('<a href="/course-selection/?token=a%2Bb">').csToken_(), 'a+b');
});
