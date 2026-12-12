// Prints a bcrypt hash for a password read from stdin (never from argv).
// Usage: printf '%s' 'my password' | pnpm --filter @leadgen/web hash-password
import bcrypt from 'bcryptjs';

const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
const password = Buffer.concat(chunks)
  .toString('utf8')
  .replace(/\r?\n$/, '');

if (password.length === 0) {
  console.error('No password received on stdin.');
  process.exit(1);
}

// Single-quote the hash in .env.local: it contains `$` characters.
console.log(await bcrypt.hash(password, 12));
