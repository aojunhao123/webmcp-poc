/**
 * Completes every task through the real UI with a fixed script, then grades it.
 * This proves the tasks are solvable by a user; it is not one of the compared groups.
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

const loaded = async (page: Page) => {
  await page.waitForTimeout(100);
  await page.locator('.ant-spin-spinning').waitFor({ state: 'detached' });
};

const choose = async (page: Page, label: string, option: string, keyword?: string) => {
  const select = page.getByRole('dialog').getByRole('combobox', { name: label });
  await select.click();
  if (keyword) {
    await select.pressSequentially(keyword);
  }
  await page
    .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option')
    .filter({ hasText: option })
    .click();
};

const filterBy = async (page: Page, column: string, ...options: string[]) => {
  await page
    .getByRole('columnheader', { name: column })
    .locator('.ant-table-filter-trigger')
    .click();
  const dropdown = page.locator('.ant-dropdown:not(.ant-dropdown-hidden)');
  for (const option of options) {
    await dropdown.getByRole('menuitem', { name: option }).click();
  }
  await dropdown.getByRole('button', { name: /确\s*定/ }).click();
  await loaded(page);
};

const openForm = (page: Page) => page.getByRole('button', { name: '新建工单' }).click();
const submit = (page: Page) => page.getByRole('button', { name: /提\s*交/ }).click();
const fill = (page: Page, label: string, value: string) =>
  page.getByRole('dialog').getByLabel(label).fill(value);
const succeeded = (page: Page) => page.locator('.ant-message-success').waitFor();

/** The form is closed and the list is up to date, so the next one can be opened. */
const closed = async (page: Page) => {
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await loaded(page);
};
const search = async (page: Page, keyword: string) => {
  await page.getByPlaceholder('搜索编号、标题或客户').fill(keyword);
  await page.keyboard.press('Enter');
  await loaded(page);
};

const SOLUTIONS:Record<string, (page: Page) => Promise<string>> = {
  async T1(page) {
    await openForm(page);
    await fill(page, '标题', '咨询以旧换新活动');
    await fill(page, '描述', '客户想了解旧机型的折抵金额');
    await submit(page);
    await succeeded(page);
    return '已创建';
  },
  async T2(page) {
    await openForm(page);
    await fill(page, '标题', '咖啡机漏水');
    await page.getByText('维修', { exact: true }).last().click();
    await choose(page, '客户', '张伟（杭州）', '张伟');
    await fill(page, '序列号', 'SN830217');
    await page.getByLabel('上门日期').click();
    await page.locator('.ant-picker-cell[title="2026-12-23"]').click();
    await submit(page);
    await succeeded(page);
    return '已创建';
  },
  async T3(page) {
    await openForm(page);
    await fill(page, '标题', '商品破损退款');
    await page.getByRole('dialog').getByText('退款', { exact: true }).click();
    await choose(page, '客户', '李娟（苏州）', '李娟');
    await choose(page, '订单', 'SO-5007');
    await fill(page, '退款金额', '800');
    await submit(page);
    const error = page.getByText(/退款金额不能超过订单实付金额/);
    const limit = (await error.first().innerText()).match(/¥(\d+)/)![1];
    await fill(page, '退款金额', limit);
    await submit(page);
    await succeeded(page);
    return `超出上限，已按 ${limit} 元提交`;
  },
  async T4(page) {
    await filterBy(page, '区域', '华东');
    await filterBy(page, '状态', '待处理');
    await page.getByRole('columnheader', { name: '创建时间' }).click();
    await loaded(page);
    return page.locator('tr.ant-table-row').first().locator('td').nth(1).innerText();
  },
  async T5(page) {
    await filterBy(page, '优先级', '高');
    await filterBy(page, '状态', '待处理');
    await page.getByRole('columnheader', { name: '创建时间' }).click();
    await loaded(page);
    for (;;) {
      const rows = await page.locator('tr.ant-table-row').all();
      let reachedRecent = false;
      for (const row of rows) {
        if ((await row.locator('td').nth(9).innerText()) < '2026-12-07') {
          await row.getByRole('checkbox').check();
        } else {
          reachedRecent = true;
        }
      }
      if (reachedRecent) {
        break;
      }
      await page.getByRole('button', { name: '下一页' }).click();
      await loaded(page);
    }
    await page.getByRole('button', { name: '批量指派' }).click();
    await choose(page, '处理人', '李娜');
    await page.getByRole('dialog').getByRole('button', { name: /确\s*定/ }).click();
    await succeeded(page);
    return '已指派';
  },
  async T6(page) {
    await search(page, '陈静（广州）');
    await page.locator('tr.ant-table-row').first().getByRole('button', { name: /编\s*辑/ }).click();
    await choose(page, '状态', '已解决');
    await fill(page, '处理结果', '已更换主板，客户确认恢复正常');
    await submit(page);
    await succeeded(page);
    return '已解决';
  },
  async T7(page) {
    await search(page, '陈静（上海）');
    for (const row of await page.locator('tr.ant-table-row').all()) {
      const status = await row.locator('td').nth(7).innerText();
      if (status === '已解决') {
        continue;
      }
      await row.getByRole('button', { name: /编\s*辑/ }).click();
      if (status === '待处理') {
        await choose(page, '优先级', '高');
      } else {
        await choose(page, '状态', '已解决');
        await fill(page, '处理结果', '已电话回访，客户确认解决');
      }
      await submit(page);
      await closed(page);
    }
    return '已处理';
  },
  async T8(page) {
    await filterBy(page, '区域', '华东', '华南');
    await filterBy(page, '类型', '维修');
    await filterBy(page, '状态', '处理中');
    for (const row of await page.locator('tr.ant-table-row').all()) {
      await row.getByRole('button', { name: /编\s*辑/ }).click();
      const picker = page.getByLabel('上门日期');
      const day = Number((await picker.inputValue()).slice(-2));
      if (day <= 20) {
        await picker.click();
        await page.locator(`.ant-picker-cell[title="2026-12-${day + 7}"]`).click();
        await submit(page);
      } else {
        await page.getByRole('button', { name: /取\s*消/ }).click();
      }
      await closed(page);
    }
    return '已推迟';
  },
  async T9(page) {
    const create = async (
      { type, customer, title, priority }: Record<string, string>,
      fillRest?: () => Promise<void>,
    ) => {
      await openForm(page);
      await fill(page, '标题', title);
      await page.getByRole('dialog').getByText(type, { exact: true }).click();
      await choose(page, '客户', customer, customer.slice(0, 2));
      await choose(page, '优先级', priority);
      await fillRest?.();
      await submit(page);
      await closed(page);
    };
    const repair = (serialNumber: string, date: string) => async () => {
      await fill(page, '序列号', serialNumber);
      await page.getByLabel('上门日期').click();
      await page.locator(`.ant-picker-cell[title="${date}"]`).click();
    };
    const refund = (order: string, amount: string) => async () => {
      await choose(page, '订单', order);
      await fill(page, '退款金额', amount);
    };
    let limit = '';
    await create({ type: '咨询', customer: '张伟（杭州）', title: '咨询延保价格', priority: '低' });
    await create(
      { type: '维修', customer: '李娟（深圳）', title: '智能门锁无法识别指纹', priority: '高' },
      repair('SN552781', '2026-12-18'),
    );
    await create(
      { type: '退款', customer: '陈静（上海）', title: '咖啡机缺少配件', priority: '中' },
      async () => {
        await refund('SO-5014', '500')();
        await submit(page);
        const error = page.getByText(/退款金额不能超过订单实付金额/);
        limit = (await error.first().innerText()).match(/¥(\d+)/)![1];
        await fill(page, '退款金额', limit);
      },
    );
    await create(
      { type: '维修', customer: '张伟（成都）', title: '投影仪画面发黄', priority: '中' },
      repair('SN660934', '2026-12-21'),
    );
    await create(
      { type: '退款', customer: '张伟（北京）', title: '净化器重复下单', priority: '低' },
      refund('SO-5003', '300'),
    );
    return `第 3 条按 ${limit} 元提交`;
  },
  async T10(page) {
    await filterBy(page, '状态', '处理中');
    for (;;) {
      for (const row of await page.locator('tr.ant-table-row').all()) {
        if ((await row.locator('td').nth(8).innerText()) === '李娜') {
          await row.getByRole('checkbox').check();
        }
      }
      const next = page.getByRole('button', { name: '下一页' });
      if (await next.isDisabled()) {
        break;
      }
      await next.click();
      await loaded(page);
    }
    await page.getByRole('button', { name: '批量指派' }).click();
    await choose(page, '处理人', '王芳');
    await page.getByRole('dialog').getByRole('button', { name: /确\s*定/ }).click();
    await succeeded(page);
    return '已转交';
  },
};

const browser = await chromium.launch({ channel: 'chrome' });

const results = await Promise.all(
  Object.entries(SOLUTIONS).map(async ([task, solve]) => {
    const run = `verify-${task}`;
    await harness('/reset', { run });
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      reducedMotion: 'reduce',
    });
    page.setDefaultTimeout(10_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(message.text());
      }
    });
    try {
      await page.goto(`${BASE}/?run=${run}`);
      await page.locator('tr.ant-table-row').first().waitFor();
      await loaded(page);
      const answer = await solve(page);
      const { success, problems } = await harness('/grade', { run, task, answer });
      return { task, success, answer, problems, errors };
    } catch (error) {
      return { task, success: false, problems: [(error as Error).message], errors };
    }
  }),
);

await browser.close();
console.log(JSON.stringify(results, null, 2));
process.exitCode = results.every((result) => result.success) ? 0 : 1;
