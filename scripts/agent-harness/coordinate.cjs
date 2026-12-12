'use strict';
// Advisory reservations shared by worktrees. No edits to the index or tracked files.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { randomUUID, createHash } = require('node:crypto');

function key(file) {
  if (file === '@git') return file;
  const name = file.replaceAll('\\', '/');
  if (!name || name.startsWith('/') || /[:\0-\x1f*?]/.test(name) ||
      name.split('/').some(p => !p || p === '.' || p === '..' || p === '.git' || /[. ]$/.test(p))) throw Error('Use exact paths relative to this checkout.');
  return name.toLowerCase();
}

function reserve(dir, action, args) {
  const record = file => path.join(dir, createHash('sha256').update(file).digest('hex') + '.json');
  const load = name => JSON.parse(fs.readFileSync(name, 'utf8'));
  if (action === 'list') {
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^[a-f0-9]{64}\.json$/.test(f))
      .map(f => { try {
        const { file, owner, created, claim } = load(path.join(dir, f));
        if (![file, owner, created, claim].every(s => typeof s === 'string' && s) ||
            path.basename(record(key(file))) !== f) throw Error('Invalid record');
        return { file, owner, created };
      } catch {
        return { record: f, warning: 'Unreadable claim. Preserve it and coordinate recovery with the holder.' };
      } }) : [];
  }
  const [id, ...paths] = args;
  if (!/^[a-z0-9_-]{3,64}$/i.test(id || '') || !paths.length || !['claim','release'].includes(action))
    throw Error('Use list, claim <task-id> <files...>, or release <claim-id> <files...>.');
  const files = [...new Set(paths.map(key))].sort();
  if (action === 'release') {
    for (const file of files) if (load(record(file)).claim !== id) throw Error('Claim mismatch. Preserve the other task.');
    for (const file of files) fs.unlinkSync(record(file));
    return { released: files };
  }
  fs.mkdirSync(dir, { recursive: true });
  const claim = randomUUID(), created = new Date().toISOString(), acquired = [];
  try {
    for (const file of files) {
      const fd = fs.openSync(record(file), 'wx', 0o600);
      acquired.push(file);
      try { fs.writeFileSync(fd, JSON.stringify({ claim, file, owner: id, created })); }
      finally { fs.closeSync(fd); }
    }
    return { claim, files };
  } catch (error) {
    for (const file of acquired) fs.unlinkSync(record(file));
    if (error.code === 'EEXIST') throw Error('Busy. Use list and coordinate with the holder.');
    throw error;
  }
}

module.exports = { reserve };
if (require.main === module) {
  try {
    const root = path.resolve(__dirname, '../..');
    const common = execFileSync('git', ['rev-parse','--path-format=absolute','--git-common-dir'],
      { cwd: root, windowsHide: true, shell: false, encoding: 'utf8', timeout: 5000 }).trim();
    console.log(JSON.stringify(reserve(path.join(common, 'coding-claims'), process.argv[2], process.argv.slice(3))));
  } catch (err) { console.error(err.message); process.exitCode = 1; }
}
