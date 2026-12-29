// Keep the diagnostic stable even if thousands of passing tests follow the failure.
// TAP titles, error values, stacks and working directory paths may contain local data.
const knownFailureTypes = new Set([
  'testCodeFailure', 'testTimeoutFailure', 'cancelledByParent',
  'subtestsFailed', 'hookFailed', 'uncaughtException', 'unhandledRejection',
]);

export function failureLines(tap, testFiles, limit = 12) {
  const known = new Set(testFiles.filter((path) => /^tests\/(?:unit|component)\/[\w.-]+\.test\.mjs$/.test(path)));
  const results = [];
  let failure;
  for (const line of tap.split(/\r?\n/)) {
    const next = /^\s*(not ok|ok) (\d+)(?: |$)/.exec(line);
    if (next) {
      failure = null;
      if (next[1] === 'not ok') {
        failure = { id: next[2] };
        results.push(failure);
      }
      continue;
    }
    if (!failure) continue;
    if (/^\s+\.\.\.\s*$/.test(line)) {
      failure = null;
      continue;
    }
    if (/^\s+location: /.test(line)) {
      const match = /(?:^|[/'" ])(tests\/(?:unit|component)\/[\w.-]+\.test\.mjs)(:\d+:\d+)['"]?\s*$/.exec(line.replaceAll('\\', '/'));
      if (match && known.has(match[1])) failure.at = match[1] + match[2];
    }
    const kind = /^\s+failureType: ['"]?(\w+)['"]?\s*$/.exec(line)?.[1];
    if (knownFailureTypes.has(kind)) failure.kind = kind;
  }
  const lines = results.slice(0, limit).map(({ id, at, kind }) =>
    ['not ok ' + id, at || 'location unavailable', kind].filter(Boolean).join(' · '),
  );
  if (results.length > limit) lines.push('Additional failures omitted: ' + (results.length - limit));
  if (!lines.length) lines.push('No TAP failure location received from the test runner.');
  lines.push('To inspect a test locally, run node --import ./tests/helpers/register-tsx.mjs --test <test-file>');
  return lines;
}
