'use strict';
// The accountant's own folder, outside the app's source and outside Git.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const HERE = __dirname;
const defaultHome = () => process.env.ACCOUNTANT_HOME || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'TestDataLab', 'accountant');
const FIRST_NOTES = `# My notes

Start here. Keep this page short; put longer subjects in their own files in this folder and list them below.

## In progress

(nothing yet)

## How this business runs

(fill in as I learn it)

## Lessons

(what went wrong and how to avoid it)
`;

async function prepareWorkspace({ home = defaultHome(), instructions, handover = null }) {
  for (const name of ['', 'notes', 'work', 'tools', 'reference']) await fs.mkdir(path.join(home, name), { recursive: true });
  await fs.copyFile(path.join(HERE, 'tools', 'qbo.cjs'), path.join(home, 'tools', 'qbo.cjs'));
  const references = (await fs.readdir(path.join(HERE, 'reference'))).filter(name => name.endsWith('.md'));
  for (const name of references) await fs.copyFile(path.join(HERE, 'reference', name), path.join(home, 'reference', name));
  const promptFile = path.join(home, 'instructions.md');
  await fs.writeFile(promptFile, instructions);
  const once = async (name, text) => { try { await fs.writeFile(path.join(home, 'notes', name), text, { flag: 'wx' }); return true; } catch (error) { if (error.code !== 'EEXIST') throw error; return false; } };
  const first = await once('README.md', FIRST_NOTES + (handover ? '\n## Files\n\n- previous-accountant.md: last working note of the accountant before me. Old and unverified; check anything I use from it, then delete it.\n' : ''));
  if (first && handover) await once('previous-accountant.md', '# Last note of the previous accountant (December 2026)\n\nIt could not save anything after December 7 because its old tools were stuck; those limits do not apply to me. Treat every figure as a lead to check.\n\n' + handover + '\n');
  return { home, promptFile };
}
module.exports = { prepareWorkspace, defaultHome };
