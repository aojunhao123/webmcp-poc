import { useEffect, useRef } from 'react';
import dayjs from 'dayjs';
import { TODAY, TODAY_LABEL } from '../shared/clock';
import type { Ticket, TicketInput, TicketQuery, TicketRow, TicketType } from '../shared/types';
import { api } from './api';
import { PRIORITY_LABEL, REGION_LABEL, STATUS_LABEL, TYPE_LABEL } from './options';
import { registerTool } from './registerTool';
import type { ParamSchema } from './registerTool';

/** What the tools need from the page that shows the tickets. */
interface TicketsPageHandle {
  /** The ticket whose edit form is open. */
  editingId?: string;
  showTickets: (query: TicketQuery) => void;
  onSaved: (text: string) => void;
}

type TicketFields = Partial<Omit<TicketInput, 'status'>>;

const oneOf = (labels: Record<string, string>): ParamSchema => ({
  type: 'string',
  enum: Object.keys(labels),
  description: Object.entries(labels)
    .map(([value, label]) => `${value} ${label}`)
    .join(', '),
});

const anyOf = (labels: Record<string, string>): ParamSchema => ({
  type: 'array',
  items: oneOf(labels),
});

const TICKET_ID: ParamSchema = { type: 'string', description: 'Ticket id, e.g. TK-1001' };

const TICKET_PARAMS: Record<Exclude<keyof TicketFields, 'resolution'>, ParamSchema> = {
  title: { type: 'string' },
  description: { type: 'string' },
  type: oneOf(TYPE_LABEL),
  priority: oneOf(PRIORITY_LABEL),
  customerId: {
    type: 'string',
    description: 'Customer id from find_customers. Optional for consult tickets only',
  },
  serialNumber: { type: 'string', description: 'repair only, required: product serial number' },
  visitDate: {
    type: 'string',
    description: `repair only, required: home visit date, YYYY-MM-DD, not before today (${TODAY_LABEL})`,
  },
  orderId: {
    type: 'string',
    description: 'refund only, required: an order of this customer, from find_customers',
  },
  refundAmount: {
    type: 'number',
    minimum: 1,
    description: 'refund only, required: amount in yuan, at most what was paid for the order',
  },
};

const TYPE_FIELDS = {
  consult: [],
  repair: ['serialNumber', 'visitDate'],
  refund: ['orderId', 'refundAmount'],
} as const satisfies Record<TicketType, (keyof TicketFields)[]>;

const COLUMNS = [
  'id',
  'title',
  'customerName',
  'region',
  'type',
  'priority',
  'status',
  'assignee',
  'createdAt',
] as const satisfies (keyof TicketRow)[];

const MAX_CUSTOMERS = 10;

const withoutNulls = (ticket: Ticket) =>
  Object.fromEntries(Object.entries(ticket).filter(([, value]) => value !== null));

async function findTicket(id: string) {
  const { list } = await api.listTickets({ page: 1, pageSize: 100, keyword: id });
  return list.find((ticket) => ticket.id === id);
}

async function getTicket(id: string) {
  const ticket = await findTicket(id);
  if (!ticket) {
    throw new Error(`Ticket ${id} does not exist. Use search_tickets to find the id.`);
  }
  return ticket;
}

/** Applies the rules of TicketFormModal, most of which the server does not check. */
async function toTicketInput(
  changes: TicketFields & Pick<TicketInput, 'status'>,
  ticket?: Ticket,
): Promise<TicketInput> {
  const input: TicketInput = {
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
    ...ticket,
    ...changes,
  };
  const { type } = input;

  // An order belongs to one customer.
  if (ticket && input.customerId !== ticket.customerId) {
    input.orderId = changes.orderId ?? null;
    input.refundAmount = changes.refundAmount ?? null;
  }

  (['repair', 'refund'] as const)
    .filter((other) => other !== type)
    .forEach((other) => {
      TYPE_FIELDS[other].forEach((field) => {
        if (changes[field] !== undefined) {
          throw new Error(`${field} is only for ${other} tickets, this one is ${type}.`);
        }
        Object.assign(input, { [field]: null });
      });
    });
  if (input.status !== 'resolved') {
    if (changes.resolution !== undefined) {
      throw new Error('resolution is only allowed when status is resolved.');
    }
    input.resolution = null;
  }

  const required: (keyof TicketFields)[] = ['title', ...TYPE_FIELDS[type]];
  if (type !== 'consult') {
    required.push('customerId');
  }
  if (input.status === 'resolved') {
    required.push('resolution');
  }
  const missing = required.filter((field) => !String(input[field] ?? '').trim());
  if (missing.length) {
    const status = input.status ? ` with status ${input.status}` : '';
    throw new Error(`A ${type} ticket${status} needs: ${missing.join(', ')}.`);
  }

  // As in the form, a visit date that has passed since may stay.
  const { visitDate } = input;
  if (visitDate && visitDate !== ticket?.visitDate) {
    if (dayjs(visitDate).format('YYYY-MM-DD') !== visitDate) {
      throw new Error(`visitDate ${visitDate} is not a valid YYYY-MM-DD date.`);
    }
    if (visitDate < TODAY) {
      throw new Error(`visitDate ${visitDate} is in the past, today is ${TODAY_LABEL}.`);
    }
  }

  if (changes.customerId && !(await api.getCustomer(changes.customerId))) {
    throw new Error(
      `Customer ${changes.customerId} does not exist. Use find_customers to find the id.`,
    );
  }

  if (type === 'refund') {
    const orders = await api.listOrders(input.customerId!);
    const order = orders.find(({ id }) => id === input.orderId);
    if (!order) {
      const list = orders.map(({ id, product }) => `${id} ${product}`).join(', ') || 'none';
      throw new Error(
        `Order ${input.orderId} is not an order of customer ${input.customerId}. Their orders: ${list}.`,
      );
    }
    if (input.refundAmount! > order.paid) {
      throw new Error(
        `refundAmount ${input.refundAmount} exceeds the ¥${order.paid} paid for order ${order.id}.`,
      );
    }
  }

  return input;
}

function registerTicketTools(getPage: () => TicketsPageHandle, signal: AbortSignal) {
  registerTool<Partial<TicketQuery>>(
    {
      name: 'search_tickets',
      description:
        'Search tickets and show the result in the table on the page. Each call is a new search: filters left out are cleared. Returns the total and one page of rows, newest first by default. To act on every match, use a larger pageSize and read all pages.',
      params: {
        keyword: {
          type: 'string',
          description:
            'One piece of text contained in the ticket id, title or customer name. Customers are written 姓名（城市）',
        },
        type: anyOf(TYPE_LABEL),
        priority: anyOf(PRIORITY_LABEL),
        status: anyOf(STATUS_LABEL),
        region: { ...anyOf(REGION_LABEL), description: 'Region of the customer' },
        sort: {
          type: 'string',
          enum: ['asc', 'desc'],
          description: 'By creation time: asc is oldest first',
        },
        page: { type: 'integer', minimum: 1, description: 'Default 1' },
        pageSize: { type: 'integer', enum: [10, 20, 50], description: 'Default 10' },
      },
      readOnly: true,
      run: async (input) => {
        const query = { page: 1, pageSize: 10, ...input, keyword: input.keyword?.trim() };
        const { total, list } = await api.listTickets(query);
        const pageCount = Math.max(1, Math.ceil(total / query.pageSize));
        if (query.page > pageCount) {
          throw new Error(`page ${query.page} does not exist, the last page is ${pageCount}.`);
        }
        getPage().showTickets(query);
        return {
          total,
          page: query.page,
          pageCount,
          columns: COLUMNS,
          rows: list.map((ticket) => COLUMNS.map((column) => ticket[column])),
        };
      },
    },
    signal,
  );

  registerTool<{ ticketId: string }>(
    {
      name: 'get_ticket',
      description:
        'Read all fields of one ticket, including those search_tickets leaves out: description, customer id, serial number, visit date, order, refund amount and resolution. Empty fields are omitted.',
      params: { ticketId: TICKET_ID },
      required: ['ticketId'],
      readOnly: true,
      run: async ({ ticketId }) => withoutNulls(await getTicket(ticketId)),
    },
    signal,
  );

  registerTool<{ keyword: string }>(
    {
      name: 'find_customers',
      description:
        'Find customers by name or city, with their orders (id, product, amount paid in yuan). Use it to get the customerId and orderId for create_ticket and update_ticket. Different customers can share a name: tell them apart by city or orders, and ask the user if it is still unclear.',
      params: { keyword: { type: 'string', description: 'Part of the name or the city' } },
      required: ['keyword'],
      readOnly: true,
      run: async ({ keyword }) => {
        const text = keyword.trim();
        if (!text) {
          throw new Error('keyword must not be empty.');
        }
        const customers = await api.searchCustomers(text);
        return {
          total: customers.length,
          customers: await Promise.all(
            customers.slice(0, MAX_CUSTOMERS).map(async (customer) => ({
              ...customer,
              orders: (await api.listOrders(customer.id)).map(({ id, product, paid }) => ({
                id,
                product,
                paid,
              })),
            })),
          ),
          ...(customers.length > MAX_CUSTOMERS && {
            note: `Only the first ${MAX_CUSTOMERS} are listed, use a longer keyword.`,
          }),
        };
      },
    },
    signal,
  );

  registerTool<TicketFields>(
    {
      name: 'create_ticket',
      description:
        'Create and save a ticket; it starts as pending and unassigned. Repair tickets also need customerId, serialNumber and visitDate; refund tickets also need customerId, orderId and refundAmount. Returns the saved ticket. Use assign_tickets to assign it.',
      params: {
        ...TICKET_PARAMS,
        priority: {
          ...TICKET_PARAMS.priority,
          description: `${TICKET_PARAMS.priority.description}. Default medium`,
        },
      },
      required: ['title', 'type'],
      run: async (fields) => {
        const ticket = await api.createTicket(await toTicketInput(fields));
        getPage().onSaved(`工单 ${ticket.id} 已创建`);
        return withoutNulls(ticket);
      },
    },
    signal,
  );

  registerTool<TicketFields & Pick<TicketInput, 'status'> & { ticketId: string }>(
    {
      name: 'update_ticket',
      description:
        'Change and save fields of one ticket. Pass only the fields to change, the others are kept. Changing type drops the fields of the old type and needs those of the new one; changing the customer of a refund ticket needs a new orderId and refundAmount; reopening a resolved ticket drops its resolution. Returns the saved ticket. To change the assignee use assign_tickets.',
      params: {
        ticketId: TICKET_ID,
        ...TICKET_PARAMS,
        status: oneOf(STATUS_LABEL),
        resolution: {
          type: 'string',
          description: 'How the ticket was resolved. Required for status resolved, else not allowed',
        },
      },
      required: ['ticketId'],
      run: async ({ ticketId, ...changes }) => {
        const input = await toTicketInput(changes, await getTicket(ticketId));
        // Saving that form later would undo this change.
        if (getPage().editingId === ticketId) {
          throw new Error(
            `Ticket ${ticketId} is open in the edit form on the page. Nothing was saved. Submit or cancel that form first; ask the user if they opened it.`,
          );
        }
        const ticket = await api.updateTicket(ticketId, input);
        getPage().onSaved(`工单 ${ticketId} 已保存`);
        return withoutNulls(ticket);
      },
    },
    signal,
  );

  registerTool<{ ticketIds: string[]; assignee: string }>(
    {
      name: 'assign_tickets',
      description:
        'Assign one or more tickets to one person, replacing the current assignee. The ticket status does not change. If any ticket or the person does not exist, nothing is assigned.',
      params: {
        ticketIds: { type: 'array', items: TICKET_ID, minItems: 1 },
        assignee: {
          type: 'string',
          description: 'Full name of the person. An unknown name returns the list of valid names',
        },
      },
      required: ['ticketIds', 'assignee'],
      run: async ({ ticketIds, assignee }) => {
        const assignees = await api.listAssignees();
        if (!assignees.includes(assignee)) {
          throw new Error(`Unknown assignee ${assignee}. Valid names: ${assignees.join(', ')}.`);
        }
        const ids = [...new Set(ticketIds)];
        const tickets = await Promise.all(ids.map(findTicket));
        const unknown = ids.filter((_, index) => !tickets[index]);
        if (unknown.length) {
          throw new Error(`Nothing was assigned, these tickets do not exist: ${unknown.join(', ')}.`);
        }
        const { count } = await api.assignTickets(ids, assignee);
        getPage().onSaved(`已将 ${count} 条工单指派给${assignee}`);
        return { assigned: count, assignee };
      },
    },
    signal,
  );
}

/** Lets an AI agent in the browser work with tickets through WebMCP. */
export function useTicketTools(enabled: boolean, page: TicketsPageHandle) {
  const latest = useRef(page);
  useEffect(() => {
    latest.current = page;
  });

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    const controller = new AbortController();
    registerTicketTools(() => latest.current, controller.signal);
    return () => controller.abort();
  }, [enabled]);
}
