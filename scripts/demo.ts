/**
 * Shows an agent doing one task in a visible Chrome, with its tool calls in the terminal.
 * Needs `pnpm dev` to be running. The browser stays open until you close it.
 *
 *   node scripts/demo.ts [--group C] [--task T9]
 */
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';

const BASE = 'http://localhost:5273';
const PORT = 9333;

const { values: args } = parseArgs({
  options: {
    group: { type: 'string', default: 'C' },
    task: { type: 'string', default: 'T9' },
  },
});

const run = `demo-${args.group}-${args.task}`;
const harness = async (route: string, body?: unknown) =>
  (
    await fetch(`${BASE}/__harness${route}`, {
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
    })
  ).json();

const task = (await harness('/tasks')).find((item: any) => item.id === args.task);
if (!task) {
  throw new Error(`Unknown task ${args.task}`);
}
await harness('/reset', { run });

const browser = await chromium.launch({
  channel: 'chrome',
  headless: false,
  args: [
    '--enable-features=WebMCP,WebMCPTesting',
    '--enable-experimental-web-platform-features',
    `--remote-debugging-port=${PORT}`,
    '--window-size=1440,1000',
  ],
});

const mcpCli = path.join(
  path.dirname(createRequire(import.meta.url).resolve('@playwright/mcp/package.json')),
  'cli.js',
);
const mcpConfig = {
  mcpServers: {
    playwright: {
      command: 'node',
      args: [mcpCli, '--cdp-endpoint', `http://localhost:${PORT}`],
    },
  },
};
const message: string = task.message ?? task.prompt;
console.log(`\n[${args.group} 组 ${args.task}]\n${message}\n`);

const agent = spawn(
  'claude',
  [
    ...['-p', `先打开 ${BASE}/?run=${run}&group=${args.group} 。\n\n${message}`],
    ...['--model', 'claude-haiku-5-5'],
    ...['--mcp-config', JSON.stringify(mcpConfig), '--strict-mcp-config'],
    ...['--setting-sources', '', '--tools', ''],
    ...['--allowedTools', 'mcp__playwright'],
    ...[
      '--disallowedTools',
      'mcp__playwright__browser_evaluate,mcp__playwright__browser_run_code_unsafe',
    ],
    ...['--output-format', 'stream-json', '--verbose'],
  ],
  { cwd: mkdtempSync(path.join(tmpdir(), 'webmcp-demo-')), stdio: ['ignore', 'pipe', 'inherit'] },
);

let answer = '';
for await (const line of createInterface({ input: agent.stdout })) {
  const event = JSON.parse(line);
  if (event.type === 'assistant') {
    for (const block of event.message.content) {
      if (block.type === 'tool_use') {
        const name = block.name.replace('mcp__playwright__', '');
        const kind = name.startsWith('webmcp_') ? '🔧 WebMCP ' : '🖱  页面   ';
        console.log(`${kind} ${name.replace('webmcp_', '')} ${JSON.stringify(block.input)}`);
      }
    }
  } else if (event.type === 'result') {
    answer = event.result ?? '';
    console.log(`\n💬 ${answer}\n\n用时 ${Math.round(event.duration_ms / 1000)} 秒`);
  }
}

const { success, problems } = await harness('/grade', { run, task: args.task, answer });
console.log(success ? '✅ 评分通过' : `❌ 评分未通过：${problems.join('; ')}`);
console.log('看完关掉浏览器窗口即可退出。');
await new Promise((resolve) => browser.on('disconnected', resolve));
