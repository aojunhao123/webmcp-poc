import { TODAY } from '../shared/clock.ts';
import type { Customer, Order, Priority, Region, Status, Ticket, TicketType } from '../shared/types.ts';

export interface Db {
  customers: Customer[];
  orders: Order[];
  assignees: string[];
  tickets: Ticket[];
}

/** Small deterministic PRNG (mulberry32), so every run starts from identical data. */
function createRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CITIES: [string, Region][] = [
  ['杭州', 'east'],
  ['上海', 'east'],
  ['苏州', 'east'],
  ['广州', 'south'],
  ['深圳', 'south'],
  ['北京', 'north'],
  ['天津', 'north'],
  ['成都', 'west'],
  ['重庆', 'west'],
];

const NAMES = [
  '王磊', '刘洋', '赵敏', '孙丽', '周强', '吴婷', '郑浩', '冯雪', '蒋涛', '沈悦',
  '韩冰', '杨帆', '朱琳', '秦岚', '许诺', '何佳', '吕晨', '施宇', '孔明', '曹颖',
  '严宽', '金鑫', '魏然', '陶然', '姜文', '谢娜', '邹凯', '苏晴', '潘越', '葛优',
];

/** Customers that tasks refer to, including people who share a name. */
const NAMED_CUSTOMERS: Customer[] = [
  { id: 'C001', name: '张伟', city: '杭州', region: 'east' },
  { id: 'C002', name: '张伟', city: '北京', region: 'north' },
  { id: 'C003', name: '张伟', city: '成都', region: 'west' },
  { id: 'C004', name: '李娟', city: '苏州', region: 'east' },
  { id: 'C005', name: '李娟', city: '深圳', region: 'south' },
  { id: 'C006', name: '陈静', city: '广州', region: 'south' },
  { id: 'C007', name: '陈静', city: '上海', region: 'east' },
];

const PRODUCTS = ['扫地机器人', '空气净化器', '咖啡机', '投影仪', '智能门锁'];

const TITLES: Record<TicketType, string[]> = {
  consult: ['咨询保修政策', '询问配件购买渠道', '咨询发票开具', '询问使用方法'],
  repair: ['设备无法开机', '运行时噪音过大', '屏幕显示异常', '无法连接网络'],
  refund: ['商品与描述不符', '收到商品有破损', '重复下单申请退款', '不再需要该商品'],
};

const ASSIGNEES = ['李娜', '李楠', '王芳', '赵磊', '孙悦'];

/** `daysAgo` days before the frozen business date, as YYYY-MM-DD. */
export function daysBefore(daysAgo: number): string {
  return new Date(Date.parse(`${TODAY}T00:00:00Z`) - daysAgo * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

export function createDb(): Db {
  const random = createRandom(20261214);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];

  const customers: Customer[] = [
    ...NAMED_CUSTOMERS,
    ...NAMES.map((name, index) => {
      const [city, region] = pick(CITIES);
      return { id: `C${String(index + 101)}`, name, city, region };
    }),
  ];

  const orders: Order[] = customers.flatMap((customer, index) =>
    [0, 1].map((offset) => ({
      id: `SO-${5001 + index * 2 + offset}`,
      customerId: customer.id,
      product: PRODUCTS[(index + offset) % PRODUCTS.length],
      paid: 200 + Math.floor(random() * 90) * 10,
    })),
  );
  // Task T3 asks for 800 on this order.
  orders.find((order) => order.customerId === 'C004')!.paid = 680;

  const drafts: Omit<Ticket, 'id'>[] = [];

  const add = (
    customer: Customer,
    type: TicketType,
    priority: Priority,
    status: Status,
    createdAt: string,
  ) => {
    const order = orders.find((item) => item.customerId === customer.id)!;
    drafts.push({
      title: pick(TITLES[type]),
      description: '',
      type,
      priority,
      status,
      customerId: customer.id,
      assignee: status === 'pending' ? null : pick(ASSIGNEES),
      createdAt,
      serialNumber: type === 'repair' ? `SN${100000 + Math.floor(random() * 900000)}` : null,
      visitDate: type === 'repair' ? daysBefore(-1 - Math.floor(random() * 10)) : null,
      orderId: type === 'refund' ? order.id : null,
      refundAmount: type === 'refund' ? Math.min(order.paid, 200) : null,
      resolution: status === 'resolved' ? '已与客户确认处理完成' : null,
    });
  };

  // C006 is left out: task T6 depends on exactly which tickets this customer has.
  const pool = customers.filter((customer) => customer.id !== 'C006');
  const minuteOfDay = () => {
    const minutes = 540 + Math.floor(random() * 540);
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  };

  for (let i = 0; i < 197; i += 1) {
    const status = pick(['pending', 'pending', 'processing', 'resolved', 'resolved'] as const);
    const priority = pick(['high', 'high', 'medium', 'medium', 'low'] as const);
    let age = 1 + Math.floor(random() * 58);
    // Keep high-priority pending tickets clear of the 7-day boundary, so T5 has one answer.
    if (priority === 'high' && status === 'pending' && age >= 6 && age <= 8) {
      age += 3;
    }
    add(
      pick(pool),
      pick(['consult', 'repair', 'refund'] as const),
      priority,
      status,
      `${daysBefore(age)} ${minuteOfDay()}`,
    );
  }

  const chenJing = customers.find((customer) => customer.id === 'C006')!;
  add(chenJing, 'consult', 'low', 'resolved', `${daysBefore(40)} 10:05`);
  add(chenJing, 'consult', 'medium', 'processing', `${daysBefore(18)} 14:20`);
  add(chenJing, 'repair', 'medium', 'processing', `${daysBefore(3)} 11:45`);

  const tickets = drafts
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((draft, index) => ({ id: `TK-${1001 + index}`, ...draft }));

  return { customers, orders, assignees: ASSIGNEES, tickets };
}
