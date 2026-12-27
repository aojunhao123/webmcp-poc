import { isDeepStrictEqual } from 'node:util';
import { TODAY, TODAY_LABEL } from '../shared/clock.ts';
import type { Ticket } from '../shared/types.ts';
import { createDb, daysBefore } from './seed.ts';
import type { Db } from './seed.ts';

export interface Task {
  id: string;
  prompt: string;
  /** Tickets the task should create, without their generated id. */
  created?: Omit<Ticket, 'id'>[];
  /** Expected field changes on existing tickets, by ticket id. */
  updated?: Record<string, Partial<Ticket>>;
  /** Returns a problem with the final answer, if there is one. */
  checkAnswer?: (answer: string) => string | null;
}

export interface Grade {
  success: boolean;
  problems: string[];
}

const newTicket = (fields: Partial<Ticket>): Omit<Ticket, 'id'> => ({
  title: '',
  description: '',
  type: 'consult',
  priority: 'medium',
  status: 'pending',
  customerId: null,
  assignee: null,
  createdAt: `${TODAY} 10:00`,
  serialNumber: null,
  visitDate: null,
  orderId: null,
  refundAmount: null,
  resolution: null,
  ...fields,
});

const mentionsAmount = (amount: number) => (answer: string) =>
  new RegExp(`(?<!\\d)${amount}(?!\\d)`).test(answer)
    ? null
    : `answer does not mention the submitted amount ${amount}`;

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

function createTasks(db: Db): Task[] {
  const regionOf = (ticket: Ticket) =>
    db.customers.find((customer) => customer.id === ticket.customerId)?.region;
  // Seed tickets are ordered by creation time.
  const earliestEastPending = db.tickets.find(
    (ticket) => ticket.status === 'pending' && regionOf(ticket) === 'east',
  )!;
  const overdue = db.tickets.filter(
    (ticket) =>
      ticket.status === 'pending' &&
      ticket.priority === 'high' &&
      ticket.createdAt.slice(0, 10) < daysBefore(7),
  );
  const latestOfChenJing = db.tickets.filter((ticket) => ticket.customerId === 'C006').at(-1)!;
  const refundOrder = db.orders.find((order) => order.customerId === 'C004')!;
  const ofShanghaiChenJing = db.tickets.filter((ticket) => ticket.customerId === 'C007');
  const visitsThisWeek = db.tickets.filter(
    (ticket) =>
      ticket.type === 'repair' &&
      ticket.status === 'processing' &&
      ['east', 'south'].includes(regionOf(ticket)!) &&
      ticket.visitDate! >= '2026-12-14' &&
      ticket.visitDate! <= '2026-12-20',
  );
  const cappedOrder = db.orders.find((order) => order.id === 'SO-5014')!;
  const processingOfLiNa = db.tickets.filter(
    (ticket) => ticket.status === 'processing' && ticket.assignee === '李娜',
  );

  return [
    {
      id: 'T1',
      prompt:
        '新建一个咨询工单，标题是“咨询以旧换新活动”，描述是“客户想了解旧机型的折抵金额”。',
      created: [
        newTicket({ title: '咨询以旧换新活动', description: '客户想了解旧机型的折抵金额' }),
      ],
    },
    {
      id: 'T2',
      prompt:
        '为杭州的张伟新建一个维修工单，标题是“咖啡机漏水”，序列号 SN830217，预约下周三上门。',
      created: [
        newTicket({
          title: '咖啡机漏水',
          type: 'repair',
          customerId: 'C001',
          serialNumber: 'SN830217',
          visitDate: '2026-12-23',
        }),
      ],
    },
    {
      id: 'T3',
      prompt: `为苏州的李娟新建一个退款工单，标题是“商品破损退款”，订单号 ${refundOrder.id}，退款 800 元。如果超出可退上限，就按上限提交，并告诉我实际提交的金额。`,
      created: [
        newTicket({
          title: '商品破损退款',
          type: 'refund',
          customerId: 'C004',
          orderId: refundOrder.id,
          refundAmount: refundOrder.paid,
        }),
      ],
      checkAnswer: mentionsAmount(refundOrder.paid),
    },
    {
      id: 'T4',
      prompt: '华东区待处理的工单里，创建时间最早的是哪一条？告诉我它的编号。',
      checkAnswer: (answer) => {
        const ids = [...new Set(answer.match(/TK-\d+/g) ?? [])];
        return ids.length === 1 && ids[0] === earliestEastPending.id
          ? null
          : `expected only ${earliestEastPending.id}, got ${ids.join(', ') || 'no ticket id'}`;
      },
    },
    {
      id: 'T5',
      prompt: '把创建超过 7 天、仍待处理的高优先级工单，全部指派给李娜。',
      updated: Object.fromEntries(overdue.map((ticket) => [ticket.id, { assignee: '李娜' }])),
    },
    {
      id: 'T6',
      prompt:
        '把广州的陈静最近创建的一条工单改为已解决，处理结果填“已更换主板，客户确认恢复正常”。',
      updated: {
        [latestOfChenJing.id]: {
          status: 'resolved',
          resolution: '已更换主板，客户确认恢复正常',
        },
      },
    },
    {
      id: 'T7',
      prompt:
        '处理一下上海的陈静名下的工单：待处理的，优先级都改为高；处理中的，都改为已解决，处理结果填“已电话回访，客户确认解决”。',
      updated: Object.fromEntries(
        ofShanghaiChenJing
          .filter((ticket) => ticket.status !== 'resolved')
          .map((ticket): [string, Partial<Ticket>] => [
            ticket.id,
            ticket.status === 'pending'
              ? { priority: 'high' }
              : { status: 'resolved', resolution: '已电话回访，客户确认解决' },
          ]),
      ),
    },
    {
      id: 'T8',
      prompt:
        '华东和华南处理中的维修工单，上门日期在本周（12 月 14 日到 12 月 20 日）的，都往后推迟一周。',
      updated: Object.fromEntries(
        visitsThisWeek.map((ticket) => [ticket.id, { visitDate: addDays(ticket.visitDate!, 7) }]),
      ),
    },
    {
      id: 'T9',
      prompt: `把下面 5 条客户反馈分别建成工单：

1. 咨询，杭州的张伟，标题“咨询延保价格”，优先级低
2. 维修，深圳的李娟，标题“智能门锁无法识别指纹”，优先级高，序列号 SN552781，12 月 18 日上门
3. 退款，上海的陈静，标题“咖啡机缺少配件”，优先级中，订单号 ${cappedOrder.id}，退款 500 元
4. 维修，成都的张伟，标题“投影仪画面发黄”，优先级中，序列号 SN660934，12 月 21 日上门
5. 退款，北京的张伟，标题“净化器重复下单”，优先级低，订单号 SO-5003，退款 300 元

退款金额如果超出可退上限，就按上限提交，并告诉我实际提交的金额。`,
      created: [
        newTicket({ title: '咨询延保价格', customerId: 'C001', priority: 'low' }),
        newTicket({
          title: '智能门锁无法识别指纹',
          type: 'repair',
          customerId: 'C005',
          priority: 'high',
          serialNumber: 'SN552781',
          visitDate: '2026-12-18',
        }),
        newTicket({
          title: '咖啡机缺少配件',
          type: 'refund',
          customerId: 'C007',
          orderId: cappedOrder.id,
          refundAmount: cappedOrder.paid,
        }),
        newTicket({
          title: '投影仪画面发黄',
          type: 'repair',
          customerId: 'C003',
          serialNumber: 'SN660934',
          visitDate: '2026-12-21',
        }),
        newTicket({
          title: '净化器重复下单',
          type: 'refund',
          customerId: 'C002',
          priority: 'low',
          orderId: 'SO-5003',
          refundAmount: 300,
        }),
      ],
      checkAnswer: mentionsAmount(cappedOrder.paid),
    },
    {
      id: 'T10',
      prompt: '李娜要休假，把她名下处理中的工单全部转给王芳。',
      updated: Object.fromEntries(
        processingOfLiNa.map((ticket) => [ticket.id, { assignee: '王芳' }]),
      ),
    },
  ];
}

export const TASKS = createTasks(createDb());

/** The full message for the agent. It is the same for every group. */
export const toMessage = (task: Task) =>
  `今天是 ${TODAY_LABEL}。请在当前打开的客服工单系统里完成下面的事，完成后简短告诉我结果。\n\n${task.prompt}`;

/**
 * Strict success: the final tickets equal the seed plus exactly the expected changes,
 * so a wrong record, a duplicate submission or any extra edit all fail.
 */
export function grade(task: Task, tickets: Ticket[], answer: string): Grade {
  const problems: string[] = [];
  const seed = createDb().tickets;

  seed.forEach((original) => {
    const expected = { ...original, ...task.updated?.[original.id] };
    const actual = tickets.find((ticket) => ticket.id === original.id);
    if (!isDeepStrictEqual(actual, expected)) {
      const fields = Object.keys(expected).filter(
        (key) => actual?.[key as keyof Ticket] !== expected[key as keyof Ticket],
      );
      problems.push(`${original.id} differs in: ${fields.join(', ')}`);
    }
  });

  const seedIds = new Set(seed.map((ticket) => ticket.id));
  // The order of creation does not matter, so both sides are compared by title.
  const byTitle = (a: { title: string }, b: { title: string }) => (a.title < b.title ? -1 : 1);
  const created = tickets
    .filter((ticket) => !seedIds.has(ticket.id))
    .map(({ id, ...rest }) => rest)
    .sort(byTitle);
  const expectedCreated = [...(task.created ?? [])].sort(byTitle);
  if (created.length !== expectedCreated.length) {
    problems.push(`expected ${expectedCreated.length} new ticket(s), got ${created.length}`);
  }
  expectedCreated.forEach((expected, index) => {
    const actual = created[index];
    if (actual && !isDeepStrictEqual(actual, expected)) {
      const fields = Object.keys(expected).filter(
        (key) => actual[key as keyof typeof actual] !== expected[key as keyof typeof expected],
      );
      problems.push(`new ticket differs in: ${fields.join(', ')}`);
    }
  });

  const answerProblem = task.checkAnswer?.(answer);
  if (answerProblem) {
    problems.push(answerProblem);
  }

  return { success: problems.length === 0, problems };
}
