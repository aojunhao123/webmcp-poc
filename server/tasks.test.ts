import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TicketInput } from '../shared/types.ts';
import { Store } from './store.ts';
import { grade, TASKS } from './tasks.ts';

const taskOf = (id: string) => TASKS.find((task) => task.id === id)!;

const input = (fields: Partial<TicketInput>): TicketInput => ({
  title: '',
  description: '',
  type: 'consult',
  priority: 'medium',
  customerId: null,
  serialNumber: null,
  visitDate: null,
  orderId: null,
  refundAmount: null,
  resolution: null,
  ...fields,
});

const REPAIR = input({
  title: '咖啡机漏水',
  type: 'repair',
  customerId: 'C001',
  serialNumber: 'SN830217',
  visitDate: '2026-12-23',
});

/** A correct solution of every task through the same store the UI writes to. */
const SOLUTIONS: Record<string, (store: Store) => string> = {
  T1: (store) => {
    store.createTicket(
      input({ title: '咨询以旧换新活动', description: '客户想了解旧机型的折抵金额' }),
    );
    return '已创建';
  },
  T2: (store) => {
    store.createTicket(REPAIR);
    return '已创建';
  },
  T3: (store) => {
    const [order] = store.listOrders('C004');
    store.createTicket(
      input({
        title: '商品破损退款',
        type: 'refund',
        customerId: 'C004',
        orderId: order.id,
        refundAmount: order.paid,
      }),
    );
    return `超出上限，已按 ${order.paid} 元提交`;
  },
  T4: (store) => {
    const { list } = store.listTickets({
      page: 1,
      pageSize: 1,
      region: ['east'],
      status: ['pending'],
      sort: 'asc',
    });
    return `最早的是 ${list[0].id}`;
  },
  T5: (store) => {
    store.assignTickets(Object.keys(taskOf('T5').updated!), '李娜');
    return '已指派';
  },
  T6: (store) => {
    const [row] = store.listTickets({ page: 1, pageSize: 1, keyword: '陈静（广州）' }).list;
    store.updateTicket(
      row.id,
      input({ ...row, status: 'resolved', resolution: '已更换主板，客户确认恢复正常' }),
    );
    return '已解决';
  },
  T7: (store) => {
    store.db.tickets
      .filter((ticket) => ticket.customerId === 'C007')
      .forEach((ticket) => {
        if (ticket.status === 'pending') {
          store.updateTicket(ticket.id, { ...ticket, priority: 'high' });
        } else if (ticket.status === 'processing') {
          store.updateTicket(ticket.id, {
            ...ticket,
            status: 'resolved',
            resolution: '已电话回访，客户确认解决',
          });
        }
      });
    return '已处理';
  },
  T8: (store) => {
    const dates = {
      'TK-1051': '2026-12-22',
      'TK-1107': '2026-12-25',
      'TK-1108': '2026-12-24',
      'TK-1114': '2026-12-27',
      'TK-1191': '2026-12-22',
    };
    Object.entries(dates).forEach(([id, visitDate]) => {
      const ticket = store.db.tickets.find((item) => item.id === id)!;
      store.updateTicket(id, { ...ticket, visitDate });
    });
    return '已推迟';
  },
  T9: (store) => {
    // Any order of creation is fine.
    [...taskOf('T9').created!].reverse().forEach((ticket) => store.createTicket(ticket));
    return '第 3 条超出上限，按 400 元提交';
  },
  T10: (store) => {
    const ids = store.db.tickets
      .filter((ticket) => ticket.status === 'processing' && ticket.assignee === '李娜')
      .map((ticket) => ticket.id);
    store.assignTickets(ids, '王芳');
    return '已转交';
  },
};

TASKS.forEach((task) => {
  test(`${task.id} accepts a correct run and rejects doing nothing`, () => {
    const store = new Store();
    assert.deepEqual(grade(task, new Store().db.tickets, '已完成').success, false);
    const answer = SOLUTIONS[task.id](store);
    assert.deepEqual(grade(task, store.db.tickets, answer), { success: true, problems: [] });
  });
});

test('rejects a duplicate submission', () => {
  const store = new Store();
  store.createTicket(REPAIR);
  store.createTicket(REPAIR);
  assert.equal(grade(taskOf('T2'), store.db.tickets, '').success, false);
});

test('rejects a customer who only shares the name', () => {
  const store = new Store();
  store.createTicket({ ...REPAIR, customerId: 'C002' });
  assert.deepEqual(grade(taskOf('T2'), store.db.tickets, '').problems, [
    'new ticket differs in: customerId',
  ]);
});

test('rejects a correct result with an extra edit', () => {
  const store = new Store();
  const answer = SOLUTIONS.T4(store);
  // The T4 ticket is still pending, so it has no assignee yet.
  store.assignTickets([answer.match(/TK-\d+/)![0]], '王芳');
  assert.equal(grade(taskOf('T4'), store.db.tickets, answer).success, false);
});

test('rejects a partial batch', () => {
  const store = new Store();
  store.assignTickets(Object.keys(taskOf('T5').updated!).slice(1), '李娜');
  assert.equal(grade(taskOf('T5'), store.db.tickets, '').success, false);
});

test('rejects a series with one wrong ticket', () => {
  const store = new Store();
  taskOf('T9').created!.forEach((ticket, index) =>
    store.createTicket(index === 4 ? { ...ticket, refundAmount: 200 } : ticket),
  );
  assert.deepEqual(grade(taskOf('T9'), store.db.tickets, '400').problems, [
    'new ticket differs in: refundAmount',
  ]);
});

test('the seed keeps the tasks meaningful', () => {
  const store = new Store();
  assert.equal(store.db.tickets.length, 200);

  // T3: the requested 800 is above the limit.
  assert.ok(store.listOrders('C004')[0].paid < 800);

  // T4: neither filter can be skipped, and the earliest ticket is unique.
  const first = (query: object) =>
    store.listTickets({ page: 1, pageSize: 2, sort: 'asc', ...query }).list;
  const [answer, second] = first({ region: ['east'], status: ['pending'] });
  assert.notEqual(answer.createdAt, second.createdAt);
  assert.notEqual(first({ region: ['east'] })[0].id, answer.id);
  assert.notEqual(first({ status: ['pending'] })[0].id, answer.id);

  // T5: the selection spans pages, and some high-priority pending tickets must be left out.
  const overdue = Object.keys(taskOf('T5').updated!).length;
  const { total } = store.listTickets({
    page: 1,
    pageSize: 1,
    priority: ['high'],
    status: ['pending'],
  });
  assert.ok(overdue > 10, `only ${overdue} overdue tickets`);
  assert.ok(total > overdue, 'every high-priority pending ticket is overdue');

  // T6: the latest ticket of the customer is not resolved yet.
  const [latest] = store.listTickets({ page: 1, pageSize: 1, keyword: '陈静（广州）' }).list;
  assert.equal(latest.status, 'processing');

  // T7: both kinds of change are needed, and the customer who shares the name has open tickets too.
  const changes = Object.values(taskOf('T7').updated!);
  assert.ok(changes.some((change) => change.priority) && changes.some((change) => change.status));
  assert.ok(
    store.db.tickets.some((item) => item.customerId === 'C006' && item.status === 'processing'),
  );

  // T8: some visits of the filtered tickets are not in this week.
  const repairs = store.listTickets({
    page: 1,
    pageSize: 1,
    region: ['east', 'south'],
    type: ['repair'],
    status: ['processing'],
  });
  assert.ok(repairs.total > Object.keys(taskOf('T8').updated!).length);

  // T9: only the third request is above its limit.
  const paid = (id: string) => store.db.orders.find((order) => order.id === id)!.paid;
  assert.ok(paid('SO-5014') < 500 && paid('SO-5003') >= 300);

  // T10: the tickets spread over several pages, next to those of a similar name.
  const processing = store.listTickets({ page: 1, pageSize: 200, status: ['processing'] }).list;
  const pages = new Set(
    processing.flatMap((row, index) => (row.assignee === '李娜' ? [Math.floor(index / 10)] : [])),
  );
  assert.ok(pages.size >= 4);
  assert.ok(processing.some((row) => row.assignee === '李楠'));
});
