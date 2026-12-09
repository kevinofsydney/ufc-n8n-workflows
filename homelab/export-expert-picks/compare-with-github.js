// Commit only when the content changed: compare the new content_hash with the file on GitHub.
const built = $('Build Event File').first().json;
const response = $input.first().json;
let sha = null;
let previousHash = null;

if (response.statusCode === 200) {
  sha = response.body?.sha || null;
  const encoded = String(response.body?.content || '').replace(/\s+/g, '');
  const decoded = typeof Buffer !== 'undefined' ? Buffer.from(encoded, 'base64').toString('utf8') : atob(encoded);
  previousHash = (decoded.match(/"content_hash":\s*"([0-9a-f]+)"/) || [])[1] || null;
} else if (response.statusCode !== 404) {
  throw new Error(`Reading ${built.path} from GitHub failed: HTTP ${response.statusCode}`);
}

return [{ json: { ...built, sha, changed: previousHash !== built.content_hash } }];
