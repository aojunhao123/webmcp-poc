import { useEffect, useState } from 'react';
import { App, DatePicker, Form, Input, InputNumber, Modal, Radio, Select } from 'antd';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import type { Order, TicketInput, TicketRow } from '../shared/types';
import { api } from './api';
import { CustomerSelect } from './CustomerSelect';
import { PRIORITY_LABEL, STATUS_LABEL, toOptions, TYPE_LABEL } from './options';

type FormValues = Partial<Omit<TicketInput, 'visitDate'>> & { visitDate?: Dayjs | null };

function RepairFields() {
  return (
    <>
      <Form.Item name="serialNumber" label="序列号" rules={[{ required: true }]}>
        <Input />
      </Form.Item>
      <Form.Item name="visitDate" label="上门日期" rules={[{ required: true }]}>
        <DatePicker
          style={{ width: '100%' }}
          disabledDate={(date) => date.isBefore(dayjs(), 'day')}
        />
      </Form.Item>
    </>
  );
}

function RefundFields() {
  const customerId = Form.useWatch<string | undefined>('customerId');
  const [orders, setOrders] = useState<Order[]>([]);

  useEffect(() => {
    let active = true;
    setOrders([]);
    if (customerId) {
      api.listOrders(customerId).then((list) => {
        if (active) {
          setOrders(list);
        }
      });
    }
    return () => {
      active = false;
    };
  }, [customerId]);

  return (
    <>
      <Form.Item name="orderId" label="订单" rules={[{ required: true }]}>
        <Select
          disabled={!customerId}
          placeholder={customerId ? '请选择订单' : '请先选择客户'}
          options={orders.map((order) => ({
            value: order.id,
            label: `${order.id} ${order.product}`,
          }))}
        />
      </Form.Item>
      <Form.Item
        name="refundAmount"
        label="退款金额"
        dependencies={['orderId']}
        rules={[
          { required: true },
          ({ getFieldValue }) => ({
            validator: async (_, amount?: number) => {
              const order = orders.find((item) => item.id === getFieldValue('orderId'));
              if (order && amount && amount > order.paid) {
                throw new Error(`退款金额不能超过订单实付金额 ¥${order.paid}`);
              }
            },
          }),
        ]}
      >
        <InputNumber min={1} prefix="¥" style={{ width: '100%' }} />
      </Form.Item>
    </>
  );
}

interface TicketFormModalProps {
  open: boolean;
  /** The ticket to edit. A new one is created without it. */
  ticket: TicketRow | null;
  onClose: () => void;
  onSaved: () => void;
}

export function TicketFormModal({ open, ticket, onClose, onSaved }: TicketFormModalProps) {
  const { message } = App.useApp();
  const [form] = Form.useForm<FormValues>();
  const [saving, setSaving] = useState(false);

  const type = Form.useWatch('type', form);
  const status = Form.useWatch('status', form);

  const initialValues: FormValues = ticket
    ? { ...ticket, visitDate: ticket.visitDate ? dayjs(ticket.visitDate) : null }
    : { type: 'consult', priority: 'medium' };

  const onValuesChange = (changed: FormValues) => {
    // An order belongs to one customer.
    if ('customerId' in changed) {
      form.setFieldsValue({ orderId: undefined, refundAmount: undefined });
    }
  };

  const onFinish = async (values: FormValues) => {
    const input = {
      ...values,
      visitDate: values.visitDate?.format('YYYY-MM-DD') ?? null,
    } as TicketInput;

    setSaving(true);
    try {
      if (ticket) {
        await api.updateTicket(ticket.id, input);
        message.success(`工单 ${ticket.id} 已保存`);
      } else {
        const created = await api.createTicket(input);
        message.success(`工单 ${created.id} 已创建`);
      }
      onSaved();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={ticket ? `编辑工单 ${ticket.id}` : '新建工单'}
      okText="提交"
      cancelText="取消"
      confirmLoading={saving}
      destroyOnHidden
      onOk={form.submit}
      onCancel={onClose}
    >
      <Form
        form={form}
        name="ticket"
        layout="vertical"
        preserve={false}
        initialValues={initialValues}
        onValuesChange={onValuesChange}
        onFinish={onFinish}
        webMCP={{
          name: 'ticket_form',
          description: ticket ? `编辑工单 ${ticket.id}` : '新建工单',
        }}
      >
        <Form.Item name="title" label="标题" rules={[{ required: true }]}>
          <Input />
        </Form.Item>
        <Form.Item name="description" label="描述">
          <Input.TextArea rows={2} />
        </Form.Item>
        <Form.Item name="type" label="工单类型" rules={[{ required: true }]}>
          <Radio.Group options={toOptions(TYPE_LABEL)} />
        </Form.Item>
        <Form.Item name="customerId" label="客户" rules={[{ required: type !== 'consult' }]}>
          <CustomerSelect />
        </Form.Item>
        <Form.Item name="priority" label="优先级" rules={[{ required: true }]}>
          <Select options={toOptions(PRIORITY_LABEL)} />
        </Form.Item>
        {type === 'repair' && <RepairFields />}
        {type === 'refund' && <RefundFields />}
        {ticket && (
          <Form.Item name="status" label="状态" rules={[{ required: true }]}>
            <Select options={toOptions(STATUS_LABEL)} />
          </Form.Item>
        )}
        {ticket && status === 'resolved' && (
          <Form.Item name="resolution" label="处理结果" rules={[{ required: true }]}>
            <Input.TextArea rows={2} />
          </Form.Item>
        )}
      </Form>
    </Modal>
  );
}
