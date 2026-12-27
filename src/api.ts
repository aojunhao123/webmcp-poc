import type { Customer, Order, Ticket, TicketInput, TicketQuery, TicketRow } from '../shared/types';

/** `?run=<id>` selects the data of one evaluation run. */
const run = new URLSearchParams(window.location.search).get('run') ?? 'default';

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-run': run },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message);
  }
  return data;
}

function toSearch(query: object) {
  const params = new URLSearchParams();
  Object.entries(query).forEach(([key, value]) => {
    if (Array.isArray(value) ? value.length : value) {
      params.set(key, String(value));
    }
  });
  return params;
}

export const api = {
  listTickets: (query: TicketQuery) =>
    request<{ total: number; list: TicketRow[] }>(`/tickets?${toSearch(query)}`),
  createTicket: (input: TicketInput) => request<Ticket>('/tickets', 'POST', input),
  updateTicket: (id: string, input: TicketInput) => request<Ticket>(`/tickets/${id}`, 'PUT', input),
  assignTickets: (ids: string[], assignee: string) =>
    request<{ count: number }>('/assign', 'POST', { ids, assignee }),
  searchCustomers: (keyword: string) => request<Customer[]>(`/customers?${toSearch({ keyword })}`),
  getCustomer: (id: string) => request<Customer | null>(`/customers/${id}`),
  listOrders: (customerId: string) => request<Order[]>(`/orders?${toSearch({ customerId })}`),
  listAssignees: () => request<string[]>('/assignees'),
};
