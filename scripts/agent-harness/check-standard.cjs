'use strict';
// No clients, providers, runtime services or real credentials are used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g,'\n');
const version = '2026.12.12-1';
const hook = require('./workflow.cjs');
const { reserve } = require('./coordinate.cjs');
const context = hook.sessionStart().hookSpecificOutput.additionalContext;
assert(context.includes(read('docs/agent-harness/CONTEXT.md').trim()));
assert(context.includes("Main agents and implementation workers commit and push"));
assert(!/files missing|Warning:/.test(context));
assert(!hook.promptText().includes('Warning:'));
for (const file of ['AGENTS.md','CLAUDE.md']) assert(read(file).includes('DEVELOPMENT_STANDARD.md'), file);
assert(read('docs/agent-harness/DEVELOPMENT_STANDARD.md').includes(version));
for (const name of ['PROJECT_PROFILE','MODEL_SELECTION','DETERMINISTIC_TEST_EXECUTION','PROMPT_REMINDER']) assert(read('docs/agent-harness/'+name+'.md').trim());
for (const name of [...hook.CORE_ROLES, 'harness-auditor', 'implementation-reviewer']) {
  const cx = read('.codex/agents/'+name+'.toml');
  const cl = read('.claude/agents/'+name+'.md');
  assert(cx.includes('name = "'+name+'"') && cl.includes('name: '+name), name);
  if (name !== 'harness-worker') {
    assert(cx.includes('sandbox_mode = "read-only"'), name);
    assert.match(cl, /^tools: Read, Glob, Grep$/m);
  }
}
for (const skill of ['agent-harness-audit','work-coordination','handoff-prompt','resume-session','team-delivery','feature']) {
  const route = '/skills/'+skill+'/SKILL.md';
  assert.equal(read('.agents'+route), read('.claude'+route));
  assert(read('.agents'+route).includes('name: '+skill));
}
const events = {SessionStart:'session-start', UserPromptSubmit:'prompt', PreToolUse:'pre-tool-use'};
for (const file of ['.codex/hooks.json','.claude/settings.json']) {
  const {hooks} = JSON.parse(read(file));
  for (const [event, mode] of Object.entries(events)) {
    const entry = hooks[event].find(group => group.hooks.some(h => {
      const cmd = [h.command,...(h.args || [])].join(' ');
      return cmd.includes('workflow.cjs') && cmd.includes(mode) &&
        (!file.startsWith('.codex') || h.commandWindows.includes(mode));
    }));
    assert(entry, file+' '+event);
    if (event === 'PreToolUse') for (const tool of ['Bash','Read','exec_command','PowerShell']) assert(new RegExp(entry.matcher).test(tool));
  }
}
function probe(mode, input = '') {
  const r = spawnSync(process.execPath, [path.join(__dirname,'workflow.cjs'), mode], {
    cwd: root, input, encoding:'utf8', timeout:5000, windowsHide:true, shell:false,
  });
  assert.equal(r.status,0,r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput : {};
}
assert.equal(probe('session-start').additionalContext, context);
assert.equal(probe('prompt').additionalContext, hook.promptText());
for (const sample of ['{','{}',JSON.stringify({tool_name:'Bash',tool_input:{}}),
  JSON.stringify({tool_name:'Read',tool_input:{file_path:'.env'}}),
  JSON.stringify({tool_name:'exec_command',tool_input:{cmd:'git push --force origin main'}})]) {
  assert.equal(probe('pre-tool-use',sample).permissionDecision,'deny');
}
assert.deepEqual(probe('pre-tool-use',JSON.stringify({tool_name:'Bash',tool_input:{command:'git status'}})),{});
const absent = path.join(__dirname,'fixture-missing');
assert(!fs.existsSync(absent));
assert.match(hook.promptText(absent),/Warning/);
assert.match(hook.sessionStart(absent).hookSpecificOutput.additionalContext,/Warning/);
assert.equal(hook.preToolUse({tool_name:'Bash', tool_input:{command:'git status'}}, absent).hookSpecificOutput.permissionDecision,'deny');
assert.throws(() => reserve(absent,'claim',['abc','../bad']));
console.log('PASS '+version+' | startup, reminders, guards, missing data, roles, skills and hook wiring. Client activation is separate.');
