#!/usr/bin/env node
import { runMigration } from './inbox-migration.mjs';
const help = `Usage:
  node scripts/migrate-inbox.mjs preview CHECKOUT [--paths]
  node scripts/migrate-inbox.mjs apply|resume|verify|rollback CHECKOUT RECOVERY_DIRECTORY
Use an isolated local checkout and a new private recovery directory on the same volume.
The default preview writes nothing. Keep --paths output and recovery files private.`;
const [action, root, arg, ...extra] = process.argv.slice(2);
if (action === '--help' || action === 'help') console.log(help);
else if (
  !root ||
  extra.length ||
  (action === 'preview'
    ? arg !== undefined && arg !== '--paths'
    : !['apply', 'resume', 'verify', 'rollback'].includes(action) || !arg)
) {
  console.error(help);
  process.exitCode = 2;
} else {
  try {
    const result = await runMigration({
      action,
      root,
      recovery: arg,
      showPaths: arg === '--paths',
    });
    console.log(JSON.stringify(result));
    if (result.conflicts) process.exitCode = 1;
  } catch (error) {
    // No absolute paths, parser excerpts or report content in diagnostics.
    const guidance = [
      [/Inbox conflicts/, 'Reports conflict or fail validation'],
      [/Backup, checkout or path list/, 'Recovery pair does not match this checkout'],
      [/Planned report|Report changed/, 'A planned report was modified or removed'],
      [/incomplete/i, 'Resume or roll back the interrupted migration'],
      [/same local volume/, 'Choose a recovery directory on the same volume'],
      [/Keep recovery/, 'Choose a recovery directory outside the checkout'],
      [
        /link|ordinary directory|Destination/,
        'Unsafe filesystem path or blocked destination',
      ],
      [/checksum|encoding|backup format/i, 'Invalid backup or checksum'],
    ];
    const kind =
      error instanceof SyntaxError
        ? 'Invalid JSON'
        : guidance.find(([pattern]) => pattern.test(error?.message))?.[1] ||
          error?.code ||
          'Validation or file check failed';
    console.error(
      'Migration stopped.',
      kind + '.',
      'Keep both copies and check the private preview and recovery pair.',
    );
    process.exitCode = 1;
  }
}
