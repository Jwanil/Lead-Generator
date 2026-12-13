// Prints a bcrypt hash for the staff password. The password never comes from argv, so it
// stays out of shell history and the process list.
//   Interactive (prompts twice, input hidden):  pnpm --filter @leadgen/web hash-password
//   Piped (scripts):  printf '%s' "$PASSWORD" | pnpm --filter @leadgen/web hash-password
import bcrypt from 'bcryptjs';

/** Reads one line from a TTY without echoing it. Ctrl-C cancels. */
function readHidden(prompt: string): Promise<string> {
  const { stdin, stderr } = process;
  return new Promise((resolve, reject) => {
    let value = '';
    const finish = (err?: Error) => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stderr.write('\n');
      if (err) reject(err);
      else resolve(value);
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') return finish();
        if (ch === '\u0003') return finish(new Error('cancelled'));
        if (ch === '\u007f' || ch === '\b') value = [...value].slice(0, -1).join('');
        else value += ch;
      }
    };
    // Raw mode (no echo) before the prompt, so nothing typed after the prompt is echoed.
    stdin.setEncoding('utf8');
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
    stderr.write(prompt);
  });
}

async function readPiped(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks)
    .toString('utf8')
    .replace(/\r?\n$/, '');
}

let password: string;
if (process.stdin.isTTY) {
  try {
    password = await readHidden('Password: ');
    if (password.length > 0 && (await readHidden('Repeat password: ')) !== password) {
      console.error('The passwords do not match.');
      process.exit(1);
    }
  } catch {
    process.exit(130);
  }
} else {
  password = await readPiped();
}

if (password.length === 0) {
  console.error('No password given.');
  process.exit(1);
}

// Single-quote the hash in .env.local: it contains `$` characters.
console.log(await bcrypt.hash(password, 12));
