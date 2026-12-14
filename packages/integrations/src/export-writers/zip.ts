// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- also loaded when the web app type-checks this file
/// <reference path="./archiver-zip-encrypted.d.ts" />
import { Archiver } from 'archiver';
import ZipEncrypted from 'archiver-zip-encrypted';

/** archiver-zip-encrypted, aes256 */
export async function zipEncrypted(
  files: { name: string; data: Buffer | string }[],
  password: string,
): Promise<Buffer> {
  if (!password) throw new Error('zipEncrypted needs a password');
  const options = { zlib: { level: 8 }, encryptionMethod: 'aes256', password };
  // archiver 8 has no registerFormat/create; wire the encrypting zip plugin in as ZipArchive does.
  const archive = new Archiver(options as ConstructorParameters<typeof Archiver>[0]) as Archiver &
    Record<string, unknown>;
  archive._format = 'zip';
  archive._module = new (ZipEncrypted as unknown as new (o: object) => object)({ ...options });
  archive._supportsDirectory = true;
  archive._supportsSymlink = true;
  (archive._modulePipe as () => void).call(archive);

  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    archive.on('data', (c: Buffer) => chunks.push(c));
    archive.on('error', reject);
    archive.on('end', () => resolve(Buffer.concat(chunks)));
  });
  for (const f of files)
    archive.append(typeof f.data === 'string' ? Buffer.from(f.data) : f.data, { name: f.name });
  await archive.finalize();
  return done;
}
