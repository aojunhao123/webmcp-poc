import { TODAY } from '../shared/clock.ts';
import type { Ticket, TicketInput, TicketQuery, TicketRow } from '../shared/types.ts';
import { createDb } from './seed.ts';

export class ApiError extends Error {}

/** All business data of one run. Every run gets its own store. */
export class Store {
  readonly db = createDb();
  /** Every accepted write, kept for failure analysis. */
  readonly writes: { action: string; payload: unknown }[] = [];

  private toRow = (ticket: Ticket): TicketRow => {
    const customer = this.db.customers.find((item) => item.id === ticket.customerId);
    return {
      ...ticket,
      customerName: customer ? `${customer.name}（${customer.city}）` : null,
      region: customer?.region ?? null,
    };
  };

  listTickets(query: TicketQuery) {
    const keyword = query.keyword?.trim();
    const matches = <T>(accepted: T[] | undefined, value: T | null) =>
      !accepted?.length || (value !== null && accepted.includes(value));

    const rows = this.db.tickets
      .map(this.toRow)
      .filter(
        (row) =>
          matches(query.region, row.region) &&
          matches(query.type, row.type) &&
          matches(query.priority, row.priority) &&
          matches(query.status, row.status) &&
          (!keyword ||
            [row.id, row.title, row.customerName].some((text) => text?.includes(keyword))),
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

    if (query.sort !== 'asc') {
      rows.reverse();
    }

    const start = (query.page - 1) * query.pageSize;
    return { total: rows.length, list: rows.slice(start, start + query.pageSize) };
  }

  searchCustomers(keyword: string) {
    const text = keyword.trim();
    return text
      ? this.db.customers.filter((item) => `${item.name}（${item.city}）`.includes(text))
      : [];
  }

  getCustomer(id: string) {
    return this.db.customers.find((item) => item.id === id) ?? null;
  }

  listOrders(customerId: string) {
    return this.db.orders.filter((item) => item.customerId === customerId);
  }

  private normalize(input: TicketInput) {
    const fail = (message: string): never => {
      throw new ApiError(message);
    };
    const { type, status = 'pending' } = input;

    if (!input.title?.trim()) {
      fail('请输入标题');
    }
    if (type !== 'consult' && !input.customerId) {
      fail('请选择客户');
    }
    if (type === 'repair' && (!input.serialNumber?.trim() || !input.visitDate)) {
      fail('请填写序列号和上门日期');
    }
    if (type === 'refund') {
      const order = this.db.orders.find(
        (item) => item.id === input.orderId && item.customerId === input.customerId,
      );
      if (!order) {
        fail('请选择该客户的订单');
      } else if (!input.refundAmount || input.refundAmount > order.paid) {
        fail(`退款金额不能超过订单实付金额 ¥${order.paid}`);
      }
    }
    if (status === 'resolved' && !input.resolution?.trim()) {
      fail('请填写处理结果');
    }

    return {
      title: input.title.trim(),
      description: input.description?.trim() ?? '',
      type,
      priority: input.priority,
      status,
      customerId: input.customerId ?? null,
      serialNumber: type === 'repair' ? input.serialNumber!.trim() : null,
      visitDate: type === 'repair' ? input.visitDate : null,
      orderId: type === 'refund' ? input.orderId : null,
      refundAmount: type === 'refund' ? input.refundAmount : null,
      resolution: status === 'resolved' ? input.resolution!.trim() : null,
    };
  }

  createTicket(input: TicketInput) {
    const ticket: Ticket = {
      id: `TK-${1001 + this.db.tickets.length}`,
      assignee: null,
      createdAt: `${TODAY} 10:00`,
      ...this.normalize({ ...input, status: 'pending' }),
    };
    this.db.tickets.push(ticket);
    this.writes.push({ action: 'create', payload: { ...ticket } });
    return ticket;
  }

  updateTicket(id: string, input: TicketInput) {
    const ticket = this.db.tickets.find((item) => item.id === id);
    if (!ticket) {
      throw new ApiError('工单不存在');
    }
    Object.assign(ticket, this.normalize(input));
    this.writes.push({ action: 'update', payload: { ...ticket } });
    return ticket;
  }

  assignTickets(ids: string[], assignee: string) {
    if (!ids.length || !this.db.assignees.includes(assignee)) {
      throw new ApiError('请选择工单和处理人');
    }
    this.db.tickets
      .filter((ticket) => ids.includes(ticket.id))
      .forEach((ticket) => {
        ticket.assignee = assignee;
      });
    this.writes.push({ action: 'assign', payload: { ids, assignee } });
    return { count: ids.length };
  }
}
