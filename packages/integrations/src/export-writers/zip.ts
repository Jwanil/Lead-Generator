/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 34 implements this */
import { NotImplementedError } from '../not-implemented';

/** archiver-zip-encrypted, aes256 */
export async function zipEncrypted(
  files: { name: string; data: Buffer | string }[],
  password: string,
): Promise<Buffer> {
  throw new NotImplementedError('zipEncrypted');
}
