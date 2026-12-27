export type TicketType = 'consult' | 'repair' | 'refund';
export type Priority = 'high' | 'medium' | 'low';
export type Status = 'pending' | 'processing' | 'resolved';
export type Region = 'east' | 'south' | 'north' | 'west';

export interface Customer {
  id: string;
  name: string;
  city: string;
  region: Region;
}

export interface Order {
  id: string;
  customerId: string;
  product: string;
  /** Amount actually paid, which is also the refund limit. */
  paid: number;
}

export interface Ticket {
  id: string;
  title: string;
  description: string;
  type: TicketType;
  priority: Priority;
  status: Status;
  customerId: string | null;
  assignee: string | null;
  /** YYYY-MM-DD HH:mm */
  createdAt: string;
  serialNumber: string | null;
  /** YYYY-MM-DD */
  visitDate: string | null;
  orderId: string | null;
  refundAmount: number | null;
  resolution: string | null;
}

export type TicketInput = Omit<Ticket, 'id' | 'createdAt' | 'assignee' | 'status'> & {
  status?: Status;
};

/** A ticket as listed in the table, joined with its customer. */
export interface TicketRow extends Ticket {
  customerName: string | null;
  region: Region | null;
}

export interface TicketQuery {
  page: number;
  pageSize: number;
  keyword?: string;
  region?: Region[];
  type?: TicketType[];
  priority?: Priority[];
  status?: Status[];
  sort?: 'asc' | 'desc';
}
