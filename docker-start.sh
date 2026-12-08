#!/bin/sh
set -eu

if [ -z "${JWT_SECRET:-}" ]; then
  JWT_SECRET=$(node - <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const directory = '/var/lib/sweety/key-store';
const keyPath = path.join(directory, 'jwt-secret');
try {
  const temporary = path.join(directory, `key-${crypto.randomUUID()}.tmp`);
  if (!fs.existsSync(keyPath)) {
    const secret = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(temporary, secret, { flag: 'wx', mode: 0o600 });
    try {
      // Atomically install the complete key without replacing an existing one.
      fs.linkSync(temporary, keyPath);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    } finally {
      fs.unlinkSync(temporary);
    }
  }
  const fd = fs.openSync(keyPath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  let secret;
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || (stat.mode & 0o777) !== 0o600 || stat.size !== 64) {
      throw new Error('signing key must be a private file with mode 0600');
    }
    secret = fs.readFileSync(fd, 'ascii');
  } finally {
    fs.closeSync(fd);
  }
  if (!/^[a-f0-9]{64}$/.test(secret)) throw new Error('signing key has an invalid format');
  process.stdout.write(secret);
} catch (error) {
  console.error('Cannot load a signing key from the private volume:', error.message);
  process.exitCode = 1;
}
NODE
  )
  export JWT_SECRET
fi

node setup.js migrate
exec node main.js
