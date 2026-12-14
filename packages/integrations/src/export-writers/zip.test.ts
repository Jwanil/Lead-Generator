import { describe, expect, it } from 'vitest';
import { zipEncrypted } from './zip';

describe('zipEncrypted', () => {
  it('sets the encryption flag and the AES extra field', async () => {
    const z = await zipEncrypted([{ name: 'a.csv', data: 'x,y\r\n1,2' }], 'correct horse');
    expect(z.readUInt32LE(0)).toBe(0x04034b50);
    expect(z.readUInt16LE(6) & 1).toBe(1);
    // AES extra field header id 0x9901 (little endian 01 99)
    expect(z.includes(Buffer.from([0x01, 0x99]))).toBe(true);
    expect(z.includes(Buffer.from('x,y'))).toBe(false);
  });
});
