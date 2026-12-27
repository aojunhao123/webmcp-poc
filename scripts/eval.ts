/**
 * Lets Claude Code do the tasks in each compared group and grades every run.
 * Needs `pnpm dev` to be running. One line per run is appended to the output file, and runs
 * that are already in there are skipped, so an interrupted evaluation can be continued.
 *
 *   node scripts/eval.ts --out results/pilot.jsonl --runs 5 [--from 1] [--models haiku]
 *     [--groups A,C] [--tasks T1,T2] [--concurrency 6]
 */
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const BASE = 'http://localhost:5273';
// Generous, so that a long task does not fail for lack of budget.
const TIMEOUT = 20 * 60_000;
const MAX_TURNS = 200;

const MODELS: Record<string, string> = {
  opus: 'claude-opus-5-6',
  sonnet: 'claude-sonnet-5-6',
  haiku: 'claude-haiku-5-5',
};

/** They would let the agent call the backend directly instead of working in the page. */
const DISALLOWED = ['browser_evaluate', 'browser_run_code_unsafe'].map(
  (name) => `mcp__playwright__${name}`,
);

const { values: args } = parseArgs({
  options: {
    out: { type: 'string', default: 'results/pilot.jsonl' },
    runs: { type: 'string', default: '1' },
    from: { type: 'string', default: '1' },
    models: { type: 'string', default: 'haiku,sonnet,opus' },
    groups: { type: 'string', default: 'A,B,C' },
    tasks: { type: 'string', default: 'T1,T2,T3,T4,T5,T6' },
    concurrency: { type: 'string', default: '6' },
  },
});

interface Job {
  id: string;
  model: string;
  group: string;
  task: string;
  index: number;
}

const harness = async (route: string, body?: unknown) => {
  const response = await fetch(`${BASE}/__harness${route}`, {
    method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    throw new Error(`${route}: ${response.status}`);
  }
  return response.json();
};

const mcpCli = path.join(
  path.dirname(createRequire(import.meta.url).resolve('@playwright/mcp/package.json')),
  'cli.js',
);
const workDir = mkdtempSync(path.join(tmpdir(), 'webmcp-eval-'));
const browserConfig = path.join(workDir, 'browser.json');
const mcpConfig = path.join(workDir, 'mcp.json');
writeFileSync(
  browserConfig,
  JSON.stringify({
    browser: {
      browserName: 'chromium',
      isolated: true,
      launchOptions: {
        channel: 'chrome',
        headless: true,
        args: [
          '--enable-features=WebMCP,WebMCPTesting',
          '--enable-experimental-web-platform-features',
        ],
      },
      contextOptions: { viewport: { width: 1440, height: 900 } },
    },
  }),
);
writeFileSync(
  mcpConfig,
  JSON.stringify({
    mcpServers: { playwright: { command: 'node', args: [mcpCli, '--config', browserConfig] } },
  }),
);

/** Runs Claude Code in an empty folder without the user's settings, and returns its events. */
const runAgent = (model: string, prompt: string) =>
  new Promise<{ events: any[]; stderr: string; timedOut: boolean }>((resolve) => {
    const child = spawn(
      'claude',
      [
        '-p',
        prompt,
        ...['--model', MODELS[model]],
        ...['--mcp-config', mcpConfig, '--strict-mcp-config'],
        ...['--setting-sources', '', '--tools', ''],
        ...['--allowedTools', 'mcp__playwright'],
        ...['--disallowedTools', DISALLOWED.join(',')],
        ...['--max-turns', String(MAX_TURNS)],
        ...['--output-format', 'stream-json', '--verbose'],
      ],
      { cwd: workDir, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, TIMEOUT);
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('close', () => {
      clearTimeout(timer);
      const events = stdout.split('\n').flatMap((line) => {
        try {
          return [JSON.parse(line)];
        } catch {
          return [];
        }
      });
      resolve({ events, stderr, timedOut });
    });
  });

async function runJob(job: Job, message: string) {
  const run = `eval-${job.id}`;
  await harness('/reset', { run });
  const url = `${BASE}/?run=${run}&group=${job.group}`;
  const { events, stderr, timedOut } = await runAgent(job.model, `先打开 ${url} 。\n\n${message}`);

  const init = events.find(({ type, subtype }) => type === 'system' && subtype === 'init');
  const result = events.find(({ type }) => type === 'result');
  const answer: string = result?.result ?? '';
  const grade = await harness('/grade', { run, task: job.task, answer });
  const calls = events
    .filter(({ type }) => type === 'assistant')
    .flatMap(({ message: { content } }) => content)
    .filter(({ type }) => type === 'tool_use')
    .map(({ name, input }) => ({ name: name.replace('mcp__playwright__', ''), input }));

  mkdirSync(`${outDir}/transcripts`, { recursive: true });
  writeFileSync(
    `${outDir}/transcripts/${job.id}.jsonl`,
    events.map((event) => JSON.stringify(event)).join('\n'),
  );

  return {
    ...job,
    success: grade.success,
    problems: grade.problems,
    answer,
    // A run that ended for a reason other than the agent's own answer.
    end: timedOut ? 'timeout' : (result?.subtype ?? 'no_result'),
    isError: result?.is_error ?? true,
    turns: result?.num_turns,
    durationMs: result?.duration_ms,
    cost: result?.total_cost_usd,
    usage: result?.usage,
    calls,
    modelId: init?.model,
    version: init?.claude_code_version,
    stderr: stderr.slice(0, 500) || undefined,
  };
}

const outFile = path.resolve(args.out);
const outDir = path.dirname(outFile);
mkdirSync(outDir, { recursive: true });
const done = new Set(
  existsSync(outFile)
    ? readFileSync(outFile, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line).id)
    : [],
);

const messages: Record<string, string> = Object.fromEntries(
  (await harness('/tasks')).map((task: any) => [task.id, task.message ?? task.prompt]),
);

const jobs: Job[] = [];
for (let index = Number(args.from); index <= Number(args.runs); index += 1) {
  for (const task of args.tasks.split(',')) {
    for (const model of args.models.split(',')) {
      // The groups of one combination run close together, so that load affects them equally.
      for (const group of args.groups.split(',')) {
        const id = `${model}-${group}-${task}-${index}`;
        if (!done.has(id)) {
          jobs.push({ id, model, group, task, index });
        }
      }
    }
  }
}

const total = jobs.length;
let finished = 0;
await Promise.all(
  Array.from({ length: Number(args.concurrency) }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const row = await runJob(job, messages[job.task]);
      appendFileSync(outFile, `${JSON.stringify(row)}\n`);
      finished += 1;
      console.log(
        `${finished}/${total} ${job.id} ${row.success ? 'ok' : 'FAIL'} ${row.end} turns=${row.turns} ${Math.round((row.durationMs ?? 0) / 1000)}s $${row.cost?.toFixed(3)} ${row.problems.join('; ').slice(0, 160)}`,
      );
    }
  }),
);
