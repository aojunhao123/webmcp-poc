import type { Priority, Region, Status, TicketType } from '../shared/types';

export const TYPE_LABEL: Record<TicketType, string> = {
  consult: '咨询',
  repair: '维修',
  refund: '退款',
};

export const PRIORITY_LABEL: Record<Priority, string> = { high: '高', medium: '中', low: '低' };

export const STATUS_LABEL: Record<Status, string> = {
  pending: '待处理',
  processing: '处理中',
  resolved: '已解决',
};

export const REGION_LABEL: Record<Region, string> = {
  east: '华东',
  south: '华南',
  north: '华北',
  west: '西南',
};

export const toOptions = <T extends string>(labels: Record<T, string>) =>
  (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }));

export const toFilters = <T extends string>(labels: Record<T, string>) =>
  (Object.keys(labels) as T[]).map((value) => ({ value, text: labels[value] }));
