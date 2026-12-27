import { useEffect, useRef } from 'react';
import dayjs from 'dayjs';
import { TODAY, TODAY_LABEL } from '../shared/clock';
import type { Customer, TicketInput, TicketQuery, TicketRow } from '../shared/types';
import { api } from './api';
import { PRIORITY_LABEL, REGION_LABEL, STATUS_LABEL, TYPE_LABEL } from './options';
import { registerTool } from './registerTool';
import type { ParamSchema } from './registerTool';

interface Page {
  /** The ticket whose edit form is open. */
  editingId?: string;
  /** What the table shows, a new object after every load. */
  data: object;
  /** Tells the user what was done and refreshes the table. */
  onSaved: (text: string) => void;
}

type TicketFields = Partial<Omit<TicketInput, 'customerId'>> & { customer?: string };

interface FindInput {
  keyword?: string;
  region?: TicketQuery['region'];
  type?: TicketQuery['type'];
  priority?: TicketQuery['priority'];
  status?: TicketQuery['status'];
  assignee?: string;
  createdFrom?: string;
  createdTo?: string;
  sort?: 'newest' | 'oldest';
  page?: number;
}

const PAGE_SIZE = 10;
const MAX_TICKETS = 1000;

const enumOf = (labels: Record<string, string>): ParamSchema => ({
  type: 'string',
  enum: Object.keys(labels),
  description: Object.entries(labels)
    .map(([value, label]) => `${value} ${label}`)
    .join(', '),
});

const listOf = (labels: Record<string, string>): ParamSchema => {
  const { description, ...items } = enumOf(labels);
  return { type: 'array', items, description };
};

const customerLabel = ({ name, city }: Customer) => `${name}（${city}）`;

const withoutEmpty = (record: object) =>
  Object.fromEntries(Object.entries(record).filter(([, value]) => value !== null && value !== ''));

const isDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && dayjs(value).format('YYYY-MM-DD') === value;

async function listAll(query: Omit<TicketQuery, 'page' | 'pageSize'>) {
  const { total, list } = await api.listTickets({ ...query, page: 1, pageSize: MAX_TICKETS });
  if (total > list.length) {
    throw new Error(`${total} tickets match, which is too many. Add more filters.`);
  }
  return list;
}

async function checkAssignee(assignee: string) {
  const assignees = await api.listAssignees();
  if (!assignees.includes(assignee)) {
    throw new Error(`Unknown assignee "${assignee}". Assignees: ${assignees.join(', ')}`);
  }
}

async function findCustomer(text: string): Promise<Customer> {
  if (/^C\d+$/.test(text)) {
    const customer = await api.getCustomer(text);
    if (customer) {
      return customer;
    }
  }
  const candidates = text ? await api.searchCustomers(text) : [];
  const exact = candidates.filter(
    (customer) => customer.name === text || customerLabel(customer) === text,
  );
  if (exact.length === 1) {
    return exact[0];
  }
  const found = (exact.length ? exact : candidates)
    .slice(0, 20)
    .map((customer) => `${customer.id} ${customerLabel(customer)}`);
  throw new Error(
    found.length
      ? `customer "${text}" is not one exact match. Pass the id of the right one: ${found.join(', ')}`
      : `No customer matches "${text}"`,
  );
}

async function findTickets(input: FindInput) {
  const { assignee, createdFrom, createdTo, sort, page = 1, ...query } = input;
  Object.entries({ createdFrom, createdTo }).forEach(([name, value]) => {
    if (value !== undefined && !isDate(value)) {
      throw new Error(`${name} must be a date as YYYY-MM-DD`);
    }
  });
  if (assignee !== undefined && assignee !== 'none') {
    await checkAssignee(assignee);
  }

  const list = await listAll({ ...query, sort: sort === 'oldest' ? 'asc' : 'desc' });
  const found = list.filter((ticket) => {
    const date = ticket.createdAt.slice(0, 10);
    return (
      (assignee === undefined || (ticket.assignee ?? 'none') === assignee) &&
      (!createdFrom || date >= createdFrom) &&
      (!createdTo || date <= createdTo)
    );
  });

  const rows = found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  return {
    total: found.length,
    page,
    pages: Math.ceil(found.length / PAGE_SIZE),
    ids: found.map((ticket) => ticket.id),
    tickets: rows.map((ticket) => {
      if (found.length <= 3) {
        return withoutEmpty(ticket);
      }
      const { id, title, customerName, type, priority, status, assignee: owner, createdAt } = ticket;
      return withoutEmpty({
        id,
        title,
        customerName,
        type,
        priority,
        status,
        assignee: owner,
        createdAt,
      });
    }),
  };
}

/** Applies the rules of the ticket form, as the server does not check all of them. */
async function toTicketInput(fields: TicketFields, ticket?: TicketRow): Promise<TicketInput> {
  const { customer: customerText, ...changes } = fields;
  const customer = customerText === undefined ? undefined : await findCustomer(customerText);
  const customerId = customer?.id ?? ticket?.customerId ?? null;
  // An order belongs to one customer.
  const kept =
    ticket && customerId !== ticket.customerId
      ? { ...ticket, orderId: null, refundAmount: null }
      : ticket;
  const merged = { type: 'consult', priority: 'medium', ...kept, ...changes } as TicketInput;
  const { type, status } = merged;
  const problems: string[] = [];

  const useOnlyIf = (applies: boolean, when: string, names: (keyof typeof changes)[]) => {
    names.forEach((name) => {
      if (!applies && changes[name] !== undefined) {
        problems.push(`${name} is only for ${when}`);
      }
    });
  };
  useOnlyIf(type === 'repair', 'type repair', ['serialNumber', 'visitDate']);
  useOnlyIf(type === 'refund', 'type refund', ['orderId', 'refundAmount']);
  useOnlyIf(status === 'resolved', 'status resolved', ['resolution']);

  if (!merged.title?.trim()) {
    problems.push('title is required');
  }
  if (type !== 'consult' && !customerId) {
    problems.push(`customer is required for type ${type}`);
  }
  if (type === 'repair') {
    if (!merged.serialNumber?.trim()) {
      problems.push('serialNumber is required for type repair');
    }
    if (!merged.visitDate) {
      problems.push('visitDate is required for type repair');
    } else if (merged.visitDate !== ticket?.visitDate) {
      if (!isDate(merged.visitDate)) {
        problems.push('visitDate must be a date as YYYY-MM-DD');
      } else if (merged.visitDate < TODAY) {
        problems.push(`visitDate must not be in the past, today is ${TODAY}`);
      }
    }
  }
  if (type === 'refund' && customerId) {
    const orders = await api.listOrders(customerId);
    const order = orders.find((item) => item.id === merged.orderId);
    if (!order) {
      const options = orders.map((item) => `${item.id} ${item.product} (paid ¥${item.paid})`);
      problems.push(
        `orderId must be an order of customer ${customerId}: ${options.join(', ') || 'there are none'}`,
      );
    }
    if (!merged.refundAmount) {
      problems.push('refundAmount is required for type refund');
    } else if (order && merged.refundAmount > order.paid) {
      problems.push(`refundAmount must not exceed the ¥${order.paid} paid for ${order.id}`);
    }
  }
  if (status === 'resolved' && !merged.resolution?.trim()) {
    problems.push('resolution is required for status resolved');
  }
  if (problems.length) {
    throw new Error(`Nothing was saved: ${problems.join('; ')}`);
  }

  return {
    title: merged.title,
    description: merged.description ?? '',
    type,
    priority: merged.priority,
    status,
    customerId,
    serialNumber: type === 'repair' ? merged.serialNumber : null,
    visitDate: type === 'repair' ? merged.visitDate : null,
    orderId: type === 'refund' ? merged.orderId : null,
    refundAmount: type === 'refund' ? merged.refundAmount : null,
    resolution: status === 'resolved' ? merged.resolution : null,
  };
}

const TICKET_PARAMS: Record<string, ParamSchema> = {
  title: { type: 'string' },
  description: { type: 'string' },
  type: enumOf(TYPE_LABEL),
  customer: {
    type: 'string',
    description:
      'Full name, name（city） or id. Required for repair and refund. If several customers share the name, the error lists them.',
  },
  priority: enumOf(PRIORITY_LABEL),
  serialNumber: { type: 'string', description: 'Required for repair' },
  visitDate: {
    type: 'string',
    description: `Required for repair. YYYY-MM-DD, not in the past. Today is ${TODAY_LABEL}`,
  },
  orderId: {
    type: 'string',
    description:
      'Required for refund. If unknown, leave it out: nothing is saved and the error lists the orders of the customer with the amounts paid.',
  },
  refundAmount: {
    type: 'number',
    minimum: 1,
    description: 'Required for refund, at most the amount paid for the order',
  },
};

/** Business tools that complement the ones built into antd. */
export function useExtraTools(enabled: boolean, page: Page) {
  const latest = useRef(page);
  useEffect(() => {
    latest.current = page;
  });

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    const controller = new AbortController();
    const { signal } = controller;

    // Returns once the table shows the change, or the agent could go on with outdated rows.
    const saved = async (text: string) => {
      const { data, onSaved } = latest.current;
      const deadline = Date.now() + 3000;
      onSaved(text);
      while (latest.current.data === data && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    };

    registerTool<FindInput>(
      {
        name: 'find_tickets',
        description:
          'Find tickets by any combination of filters, including assignee and creation date, which the table cannot filter. Returns the total, the ids of all matches and 10 tickets per page; with at most 3 matches, all their fields. Searches all tickets regardless of what the table shows, and does not change the page: to show the user a list, use the tickets_table tools.',
        params: {
          keyword: {
            type: 'string',
            description: 'Part of the ticket id, title or customer, e.g. 张伟 or 张伟（北京）',
          },
          region: listOf(REGION_LABEL),
          type: listOf(TYPE_LABEL),
          priority: listOf(PRIORITY_LABEL),
          status: listOf(STATUS_LABEL),
          assignee: { type: 'string', description: 'Exact name, or "none" for unassigned' },
          createdFrom: {
            type: 'string',
            description: `First day, YYYY-MM-DD. Today is ${TODAY_LABEL}`,
          },
          createdTo: { type: 'string', description: 'Last day (inclusive), YYYY-MM-DD' },
          sort: {
            type: 'string',
            enum: ['newest', 'oldest'],
            description: 'By creation time, default newest first',
          },
          page: { type: 'integer', minimum: 1 },
        },
        readOnly: true,
        run: findTickets,
      },
      signal,
    );

    registerTool<TicketFields>(
      {
        name: 'create_ticket',
        description:
          'Create a ticket in one call, without the form. Returns the saved ticket with its id. New tickets are pending and unassigned. If something is missing or invalid, nothing is saved and the error says what to correct.',
        params: {
          ...TICKET_PARAMS,
          priority: {
            ...TICKET_PARAMS.priority,
            description: `${TICKET_PARAMS.priority.description}. Default medium`,
          },
        },
        required: ['title', 'type'],
        run: async (input) => {
          const ticket = await api.createTicket(await toTicketInput(input));
          await saved(`工单 ${ticket.id} 已创建`);
          return { created: withoutEmpty(ticket) };
        },
      },
      signal,
    );

    registerTool<TicketFields & { id: string }>(
      {
        name: 'update_ticket',
        description:
          'Change fields of one ticket in one call, without the form. Fields left out keep their value. Changing the customer of a refund needs a new orderId and refundAmount. Returns the saved ticket. If something is missing or invalid, nothing is saved and the error says what to correct. To change the assignee use assign_tickets.',
        params: {
          id: { type: 'string', description: 'e.g. TK-1200' },
          ...TICKET_PARAMS,
          status: enumOf(STATUS_LABEL),
          resolution: {
            type: 'string',
            description: 'How it was resolved. Required for status resolved',
          },
        },
        required: ['id'],
        run: async ({ id, ...fields }) => {
          if (!Object.keys(fields).length) {
            throw new Error('Pass at least one field to change');
          }
          // Submitting that form later would undo the change.
          if (latest.current.editingId === id) {
            throw new Error(
              `The edit form of ${id} is open on the page. Use the ticket_form tools, or close it first.`,
            );
          }
          const ticket = (await listAll({ keyword: id })).find((item) => item.id === id);
          if (!ticket) {
            throw new Error(`Ticket ${id} does not exist`);
          }
          const updated = await api.updateTicket(id, await toTicketInput(fields, ticket));
          await saved(`工单 ${id} 已保存`);
          return { updated: withoutEmpty(updated) };
        },
      },
      signal,
    );

    registerTool<{ ids: string[]; assignee: string }>(
      {
        name: 'assign_tickets',
        description:
          'Assign one or more tickets to a person in one call, on whatever page of the table they are. Replaces their current assignee and does not change their status. An unknown ticket or name changes nothing and is reported.',
        params: {
          ids: {
            type: 'array',
            items: { type: 'string' },
            minItems: 1,
            description: 'Ticket ids, e.g. from find_tickets',
          },
          assignee: {
            type: 'string',
            description: 'Exact name. An unknown name returns the list of assignees',
          },
        },
        required: ['ids', 'assignee'],
        run: async ({ ids, assignee }) => {
          await checkAssignee(assignee);
          const existing = new Set((await listAll({})).map((ticket) => ticket.id));
          const unknown = ids.filter((id) => !existing.has(id));
          if (unknown.length) {
            throw new Error(`Nothing was assigned, unknown tickets: ${unknown.join(', ')}`);
          }
          const { count } = await api.assignTickets([...new Set(ids)], assignee);
          await saved(`已将 ${count} 条工单指派给${assignee}`);
          return { assigned: count, assignee };
        },
      },
      signal,
    );

    return () => controller.abort();
  }, [enabled]);
}
