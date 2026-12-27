import { useEffect, useState } from 'react';
import { App, Form, Modal, Select } from 'antd';
import { api } from './api';

interface AssignModalProps {
  open: boolean;
  ticketIds: string[];
  onClose: () => void;
  onSaved: () => void;
}

export function AssignModal({ open, ticketIds, onClose, onSaved }: AssignModalProps) {
  const { message } = App.useApp();
  const [form] = Form.useForm<{ assignee: string }>();
  const [assignees, setAssignees] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.listAssignees().then(setAssignees);
  }, []);

  const onFinish = async ({ assignee }: { assignee: string }) => {
    setSaving(true);
    try {
      const { count } = await api.assignTickets(ticketIds, assignee);
      message.success(`已将 ${count} 条工单指派给${assignee}`);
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
      title={`批量指派 ${ticketIds.length} 条工单`}
      okText="确定"
      cancelText="取消"
      confirmLoading={saving}
      destroyOnHidden
      onOk={form.submit}
      onCancel={onClose}
    >
      <Form
        form={form}
        name="assign"
        layout="vertical"
        preserve={false}
        onFinish={onFinish}
        webMCP={{ name: 'assign_form', description: '把选中的工单指派给一位处理人' }}
      >
        <Form.Item name="assignee" label="处理人" rules={[{ required: true }]}>
          <Select options={assignees.map((name) => ({ value: name, label: name }))} />
        </Form.Item>
      </Form>
    </Modal>
  );
}
