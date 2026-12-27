import { useEffect, useRef, useState } from 'react';
import { Select } from 'antd';
import type { SelectProps } from 'antd';
import type { Customer } from '../shared/types';
import { api } from './api';

const toOption = (customer: Customer) => ({
  value: customer.id,
  label: `${customer.name}（${customer.city}）`,
});

/** Remote search. Options only exist after the user has typed something. */
export function CustomerSelect({ value, ...props }: SelectProps<string>) {
  const [options, setOptions] = useState<{ value: string; label: string }[]>([]);
  const [loading, setLoading] = useState(false);
  const timer = useRef<number>(undefined);
  const latest = useRef(0);

  const load = async (request: () => Promise<Customer[]>) => {
    latest.current += 1;
    const current = latest.current;
    setLoading(true);
    const customers = await request();
    if (current === latest.current) {
      setOptions(customers.map(toOption));
      setLoading(false);
    }
  };

  // An existing ticket only carries the customer id, so its label has to be fetched.
  const missingLabel = !!value && !options.some((option) => option.value === value);
  useEffect(() => {
    if (missingLabel) {
      load(async () => {
        const customer = await api.getCustomer(value);
        return customer ? [customer] : [];
      });
    }
  }, [missingLabel, value]);

  return (
    <Select
      {...props}
      value={value}
      allowClear
      placeholder="输入姓名搜索"
      loading={loading}
      options={options}
      notFoundContent={loading ? '搜索中…' : '没有匹配的客户'}
      showSearch={{
        filterOption: false,
        onSearch: (keyword) => {
          window.clearTimeout(timer.current);
          if (keyword) {
            timer.current = window.setTimeout(() => load(() => api.searchCustomers(keyword)), 300);
          }
        },
      }}
    />
  );
}
