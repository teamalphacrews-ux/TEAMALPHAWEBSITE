const { createHash, createCipheriv, createDecipheriv, randomBytes, randomUUID } = require('node:crypto');
const { open, unlink } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

// Use a private, anonymous temporary file. Unlink it before writing any bytes,
// and keep its one-use encryption key in process memory only.
async function stageBackup(chunks, signal) {
  const key = randomBytes(32), iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const hash = createHash('sha256');
  async function* encrypt() {
    for await (const chunk of chunks) {
      hash.update(chunk);
      yield cipher.update(chunk);
    }
    yield cipher.final();
  }

  const path = join(tmpdir(), 'studio-copy-' + randomUUID());
  const file = await open(path, 'wx+', 0o600);
  const close = async () => { key.fill(0); await file.close(); };
  try {
    await unlink(path);
    await file.writeFile(encrypt(), { signal });
    const sha256 = hash.digest('hex');
    const tag = cipher.getAuthTag();
    async function* read() {
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const buffer = Buffer.allocUnsafe(65536);
      let offset = 0;
      for (;;) {
        signal?.throwIfAborted();
        const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
        if (!bytesRead) break;
        offset += bytesRead;
        yield decipher.update(buffer.subarray(0, bytesRead));
      }
      decipher.final();
    }
    async function verify(expectedBytes) {
      const check = createHash('sha256');
      let length = 0;
      for await (const chunk of read()) { check.update(chunk); length += chunk.length; }
      if (length !== expectedBytes || check.digest('hex') !== sha256) {
        throw new Error('The prepared studio copy could not be verified.');
      }
    }
    return { sha256, read, verify, close };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { stageBackup };
