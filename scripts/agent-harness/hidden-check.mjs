import { runHidden } from './sol-check.mjs';
async function main() {
  const request = JSON.parse(process.argv[2]);
  if (!Array.isArray(request) || request.length !== 3 || request[0] !== process.cwd()) throw Error('Check cwd mismatch');
  console.log(JSON.stringify(await runHidden(request)));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
