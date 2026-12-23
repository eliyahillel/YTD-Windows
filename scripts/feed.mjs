// update.json, the way src/main/updates.js reads it. `signer`: text → base64 Ed25519 signature of its bytes.
import { createHash } from 'node:crypto';
export function makeFeed({ version, url, installer, minBuild = 0, ...more }, signer) {
    const manifest = JSON.stringify({ app: 'com.eliyahillel.ytd.windows', version, url, sha256: createHash('sha256').update(installer).digest('hex'), size: installer.length, minBuild, ...more });
    return JSON.stringify({ manifest, edSignature: signer(manifest) });
}
