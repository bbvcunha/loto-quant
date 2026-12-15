#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const ROOT = process.cwd();
const PLAN_PATH = path.join(ROOT, 'docs/painelbb/plan.data.json');
const PROG_PATH = path.join(ROOT, 'docs/painelbb/progress.json');

if (!fs.existsSync(PLAN_PATH)) {
  console.error('[painelbb] plan.data.json não encontrado em:', PLAN_PATH);
  process.exit(1);
}

const plan = JSON.parse(fs.readFileSync(PLAN_PATH, 'utf8'));
const prev = fs.existsSync(PROG_PATH)
  ? JSON.parse(fs.readFileSync(PROG_PATH, 'utf8'))
  : { updatedAt: null, tasks: {} };

let gitLog = '';
let headSha = '';
try {
  gitLog = execSync('git log -n 200 --pretty=format:"%H %s"', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  headSha = execSync('git rev-parse --short HEAD', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
} catch {}

function evalRule(rule) {
  switch (rule.kind) {
    case 'files_exist':
      return (rule.paths || []).every((p) => fs.existsSync(path.join(ROOT, p)));
    case 'content_regex': {
      const target = path.join(ROOT, rule.path || '');
      if (!fs.existsSync(target)) return false;
      return new RegExp(rule.pattern, rule.flags || 'm').test(fs.readFileSync(target, 'utf8'));
    }
    case 'commit_tag':
      return Boolean(gitLog && rule.tag && gitLog.includes(rule.tag));
    case 'command_pass':
      try { execSync(rule.cmd, { cwd: ROOT, stdio: 'ignore', timeout: 60000 }); return true; } catch { return false; }
    default:
      return false;
  }
}

const nextTasks = {};
let autoDoneCount = 0;

for (const task of plan.tasks || []) {
  const prevEntry = prev.tasks?.[task.code];
  const v = task.verification;
  const hasExplicitCommitTag = gitLog.includes(`[done:${task.code}]`);
  let autoPassed = hasExplicitCommitTag;
  if (!autoPassed && v && Array.isArray(v.rules) && v.rules.length > 0) {
    autoPassed = v.type === 'any' ? v.rules.some(evalRule) : v.rules.every(evalRule);
  }
  if (autoPassed) {
    autoDoneCount++;
    nextTasks[task.code] = {
      status: 'done',
      detectedBy: hasExplicitCommitTag ? 'commit-tag' : 'auto-git',
      commit: prevEntry?.commit || headSha || null,
      verifiedAt: prevEntry?.verifiedAt || new Date().toISOString(),
    };
  } else if (prevEntry && prevEntry.detectedBy === 'manual' && prevEntry.status === 'done') {
    nextTasks[task.code] = prevEntry;
  } else {
    nextTasks[task.code] = { status: 'pending', detectedBy: null };
  }
}

const output = {
  updatedAt: new Date().toISOString(),
  headCommit: headSha || null,
  summary: { total: (plan.tasks || []).length, autoDone: autoDoneCount },
  tasks: nextTasks,
};

fs.writeFileSync(PROG_PATH, JSON.stringify(output, null, 2) + '\n', 'utf8');
console.log(`[painelbb] Sync concluído: ${autoDoneCount}/${output.summary.total} tarefas detectadas automaticamente.`);
