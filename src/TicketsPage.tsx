import { useEffect, useState } from 'react';
import { PlusOutlined } from '@ant-design/icons';
import { App, Button, Flex, Input, Table, Tag } from 'antd';
import type { TableColumnsType, TableProps } from 'antd';
import type { Priority, Status, TicketQuery, TicketRow, TicketType } from '../shared/types';
import { api } from './api';
import { AssignModal } from './AssignModal';
import { useExtraTools } from './extraTools';
import { PRIORITY_LABEL, REGION_LABEL, STATUS_LABEL, toFilters, TYPE_LABEL } from './options';
import { TicketFormModal } from './TicketFormModal';
import { useTicketTools } from './ticketTools';

const STATUS_COLOR: Record<Status, string> = {
  pending: 'orange',
  processing: 'blue',
  resolved: 'green',
};

const SORT_ORDER = { asc: 'ascend', desc: 'descend' } as const;

interface TicketsPageProps {
  /** Registers the WebMCP tools for an AI agent in the browser. */
  agentTools: boolean;
  /** Registers the business tools that complement the ones built into antd. */
  extraTools: boolean;
}

export function TicketsPage({ agentTools, extraTools }: TicketsPageProps) {
  const { message } = App.useApp();
  const [query, setQuery] = useState<TicketQuery>({ page: 1, pageSize: 10 });
  const [searchKey, setSearchKey] = useState(0);
  const [version, setVersion] = useState(0);
  const [data, setData] = useState<{ total: number; list: TicketRow[] }>({ total: 0, list: [] });
  const [loading, setLoading] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editing, setEditing] = useState<{ open: boolean; ticket: TicketRow | null }>({
    open: false,
    ticket: null,
  });
  // Every opening gets its own form, or it would start with the values of the previous ticket.
  const [formKey, setFormKey] = useState(0);
  const [assigning, setAssigning] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .listTickets(query)
      .then((result) => active && setData(result))
      .catch((error: Error) => active && message.error(error.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [query, version, message]);

  const reload = () => setVersion((current) => current + 1);

  const openForm = (ticket: TicketRow | null) => {
    setFormKey((current) => current + 1);
    setEditing({ open: true, ticket });
  };

  useTicketTools(agentTools, {
    editingId: editing.open ? editing.ticket?.id : undefined,
    showTickets: (next) => {
      setQuery(next);
      // The search box is uncontrolled, a new key makes it show the new keyword.
      setSearchKey((current) => current + 1);
    },
    onSaved: (text) => {
      message.success(text);
      reload();
    },
  });

  useExtraTools(extraTools, {
    editingId: editing.open ? editing.ticket?.id : undefined,
    data,
    onSaved: (text) => {
      message.success(text);
      reload();
    },
  });

  const columns: TableColumnsType<TicketRow> = [
    { title: '编号', dataIndex: 'id', width: 100 },
    { title: '标题', dataIndex: 'title', width: 180 },
    { title: '客户', dataIndex: 'customerName', width: 140 },
    {
      title: '区域',
      dataIndex: 'region',
      width: 90,
      filters: toFilters(REGION_LABEL),
      filteredValue: query.region ?? null,
      render: (region: TicketRow['region']) => region && REGION_LABEL[region],
    },
    {
      title: '类型',
      dataIndex: 'type',
      width: 90,
      filters: toFilters(TYPE_LABEL),
      filteredValue: query.type ?? null,
      render: (type: TicketType) => TYPE_LABEL[type],
    },
    {
      title: '优先级',
      dataIndex: 'priority',
      width: 100,
      filters: toFilters(PRIORITY_LABEL),
      filteredValue: query.priority ?? null,
      render: (priority: Priority) => PRIORITY_LABEL[priority],
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      filters: toFilters(STATUS_LABEL),
      filteredValue: query.status ?? null,
      render: (status: Status) => <Tag color={STATUS_COLOR[status]}>{STATUS_LABEL[status]}</Tag>,
    },
    { title: '处理人', dataIndex: 'assignee', width: 90 },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      width: 160,
      sorter: true,
      sortOrder: query.sort ? SORT_ORDER[query.sort] : null,
    },
    {
      title: '操作',
      key: 'action',
      width: 80,
      render: (_, ticket) => (
        <Button
          type="link"
          size="small"
          onClick={() => openForm(ticket)}
          webMCP={{ name: `edit_${ticket.id}`, description: `打开工单 ${ticket.id} 的编辑表单` }}
        >
          编辑
        </Button>
      ),
    },
  ];

  const onChange: TableProps<TicketRow>['onChange'] = (pagination, filters, sorter) => {
    const order = Array.isArray(sorter) ? undefined : sorter.order;
    setQuery((current) => ({
      ...current,
      page: pagination.current ?? 1,
      pageSize: pagination.pageSize ?? 10,
      region: (filters.region ?? undefined) as TicketQuery['region'],
      type: (filters.type ?? undefined) as TicketQuery['type'],
      priority: (filters.priority ?? undefined) as TicketQuery['priority'],
      status: (filters.status ?? undefined) as TicketQuery['status'],
      sort: order ? (order === 'ascend' ? 'asc' : 'desc') : undefined,
    }));
  };

  return (
    <Flex vertical gap="middle">
      <Flex justify="space-between">
        <Input.Search
          key={searchKey}
          defaultValue={query.keyword}
          allowClear
          placeholder="搜索编号、标题或客户"
          style={{ width: 280 }}
          webMCP={{ name: 'tickets', description: '按编号、标题或客户搜索工单列表' }}
          onSearch={(keyword) => setQuery((current) => ({ ...current, page: 1, keyword }))}
        />
        <Flex gap="small" align="center">
          {selectedIds.length > 0 && <span>已选 {selectedIds.length} 条</span>}
          <Button
            disabled={!selectedIds.length}
            onClick={() => setAssigning(true)}
            webMCP={{ name: 'batch_assign', description: '打开批量指派表单，需先选中工单' }}
          >
            批量指派
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => openForm(null)}
            webMCP={{ name: 'create_ticket', description: '打开新建工单表单' }}
          >
            新建工单
          </Button>
        </Flex>
      </Flex>

      <Table<TicketRow>
        rowKey="id"
        size="small"
        scroll={{ x: 1180 }}
        loading={loading}
        columns={columns}
        dataSource={data.list}
        pagination={{
          current: query.page,
          pageSize: query.pageSize,
          total: data.total,
          showTotal: (total) => `共 ${total} 条`,
        }}
        rowSelection={{
          selectedRowKeys: selectedIds,
          preserveSelectedRowKeys: true,
          onChange: (keys) => setSelectedIds(keys as string[]),
        }}
        onChange={onChange}
        webMCP={{ name: 'tickets_table', description: '工单列表' }}
      />

      <TicketFormModal
        key={formKey}
        {...editing}
        onClose={() => setEditing((current) => ({ ...current, open: false }))}
        onSaved={() => {
          setEditing((current) => ({ ...current, open: false }));
          reload();
        }}
      />
      <AssignModal
        open={assigning}
        ticketIds={selectedIds}
        onClose={() => setAssigning(false)}
        onSaved={() => {
          setAssigning(false);
          setSelectedIds([]);
          reload();
        }}
      />
    </Flex>
  );
}
