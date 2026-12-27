/**
 * Completes every task with the tools built into antd (group C) in a real Chrome, then grades it.
 * This proves the tools work; it is not one of the compared runs.
 * Needs `pnpm dev` to be running.
 */
import { chromium } from 'playwright-core';
import type { Page } from 'playwright-core';

const BASE = 'http://localhost:5273';

const harness = async (path: string, body: unknown) => {
  const response = await fetch(`${BASE}/__harness${path}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return response.json();
};

type Call = (name: string, input?: object) => Promise<any>;

const field = (state: any, name: string) => state.fields.find((item: any) => item.name === name);

const SOLUTIONS: Record<string, (call: Call) => Promise<string>> = {
  async T1(call) {
    await call('create_ticket_click');
    await call('ticket_form_fill', {
      values: { title: '咨询以旧换新活动', description: '客户想了解旧机型的折抵金额' },
    });
    await call('ticket_form_submit');
    return '已创建';
  },
  async T2(call) {
    await call('create_ticket_click');
    const { options } = await call('ticket_form_search_options', {
      field: 'customerId',
      keyword: '张伟',
    });
    // The linked fields are given before the field they depend on.
    await call('ticket_form_fill', {
      values: {
        serialNumber: 'SN830217',
        visitDate: '2026-12-23',
        title: '咖啡机漏水',
        customerId: options.find((option: any) => option.label.includes('杭州')).value,
        type: 'repair',
      },
    });
    await call('ticket_form_submit');
    return '已创建';
  },
  async T3(call) {
    await call('create_ticket_click');
    const { options } = await call('ticket_form_search_options', {
      field: 'customerId',
      keyword: '李娟',
    });
    await call('ticket_form_fill', {
      values: {
        type: 'refund',
        title: '商品破损退款',
        refundAmount: 800,
        orderId: 'SO-5007',
        customerId: options.find((option: any) => option.label.includes('苏州')).value,
      },
    });
    const { errors } = await call('ticket_form_submit');
    const limit = Number(JSON.stringify(errors).match(/¥(\d+)/)![1]);
    await call('ticket_form_fill', { values: { refundAmount: limit } });
    await call('ticket_form_submit');
    return `超出上限，已按 ${limit} 元提交`;
  },
  async T4(call) {
    const { rows } = await call('tickets_table_query', {
      filters: { region: ['华东'], status: ['pending'] },
      sort: { column: 'createdAt', order: 'ascend' },
    });
    return rows[0].key;
  },
  async T5(call) {
    let state = await call('tickets_table_query', {
      filters: { priority: ['high'], status: ['pending'] },
      sort: { column: 'createdAt', order: 'ascend' },
    });
    for (;;) {
      const keys = state.rows
        .filter((row: any) => row['创建时间'] < '2026-12-07')
        .map((row: any) => row.key);
      await call('tickets_table_select_rows', { keys });
      if (keys.length < state.rows.length) {
        break;
      }
      state = await call('tickets_table_query', { page: state.page + 1 });
    }
    await call('batch_assign_click');
    await call('assign_form_fill', { values: { assignee: '李娜' } });
    await call('assign_form_submit');
    return '已指派';
  },
  async T6(call) {
    await call('tickets_search', { keyword: '陈静（广州）' });
    const { rows } = await call('tickets_table_get_state');
    await call(`edit_${rows[0].key}_click`);
    const state = await call('ticket_form_fill', {
      values: { resolution: '已更换主板，客户确认恢复正常', status: 'resolved' },
    });
    if (field(state, 'status').value !== 'resolved') {
      throw new Error('status was not set');
    }
    await call('ticket_form_submit');
    return '已解决';
  },
};

const listTools = (page: Page): Promise<{ name: string }[]> =>
  page.evaluate(async () => {
    const tools = await (document as any).modelContext.getTools();
    return tools.map(({ name, description }: any) => ({ name, description }));
  });

const createCall =
  (page: Page, log: string[]): Call =>
  async (name, input = {}) => {
    const result = await page.evaluate(
      async ([toolName, args]) => {
        const { modelContext } = document as any;
        const tool = (await modelContext.getTools()).find((item: any) => item.name === toolName);
        if (!tool) {
          throw new Error(`no tool "${toolName}"`);
        }
        return modelContext.executeTool(tool, args);
      },
      [name, input] as const,
    );
    const text = typeof result === 'string' ? result : JSON.stringify(result);
    log.push(`${name}(${JSON.stringify(input)}) => [${text.length}] ${text.slice(0, 1200)}`);
    const parsed = JSON.parse(text);
    if (parsed.error || parsed.rejected) {
      throw new Error(`${name}: ${text}`);
    }
    return parsed;
  };

const browser = await chromium.launch({
  channel: 'chrome',
  args: [
    '--enable-features=WebMCP,WebMCPTesting',
    '--enable-experimental-web-platform-features',
  ],
});

const results = await Promise.all(
  Object.entries(SOLUTIONS).map(async ([task, solve]) => {
    const run = `verify-tools-${task}`;
    await harness('/reset', { run });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    const log: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      // antd's source is compiled with the classic JSX transform here, which React warns about.
      if (
        ['error', 'warning'].includes(message.type()) &&
        !message.text().includes('outdated JSX transform')
      ) {
        errors.push(message.text());
      }
    });
    try {
      await page.goto(`${BASE}/?run=${run}&group=C`);
      await page.locator('tr.ant-table-row').first().waitFor();
      const tools = await listTools(page);
      const answer = await solve(createCall(page, log));
      const { success, problems } = await harness('/grade', { run, task, answer });
      return { task, success, answer, problems, errors, tools, log };
    } catch (error) {
      return { task, success: false, problems: [(error as Error).message], errors, tools: [], log };
    }
  }),
);

await browser.close();

if (process.argv.includes('--verbose')) {
  console.log(results[0].tools);
  results.forEach(({ task, log }) => console.log(`\n== ${task}\n${log.join('\n')}`));
}
console.log(
  JSON.stringify(
    results.map(({ tools, log, ...rest }) => ({ ...rest, calls: log.length, tools: tools.length })),
    null,
    2,
  ),
);
process.exitCode = results.every((result) => result.success) ? 0 : 1;
