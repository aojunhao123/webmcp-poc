import type { Key } from 'react';
import type { TableColumnType } from 'antd';
import type { Adapter } from './types';
import { isLoading, toText } from './utils';

type Column = TableColumnType<any>;
type SortOrder = 'ascend' | 'descend';

interface QueryInput {
  filters?: Record<string, unknown>;
  sort?: { column: string; order: SortOrder } | null;
  page?: number;
  pageSize?: number;
}

const getColumnKey = ({ key, dataIndex }: Column) =>
  String(key ?? (Array.isArray(dataIndex) ? dataIndex.join('.') : dataIndex));

const getCell = (column: Column, record: any, index: number) => {
  const path = [column.dataIndex].flat() as string[];
  const value = path.reduce((current, key) => current?.[key], record);
  const text = column.render && toText(column.render(value, record, index) as React.ReactNode);
  return text || (value ?? null);
};

export const tableAdapter: Adapter = (entry, config, { settled }) => {
  const { name, description = '' } = config;

  /** Everything is read from props, so only controlled filters, sorting and paging are known. */
  const read = () => {
    const { props } = entry;
    const columns: Column[] = (props.columns ?? []).flatMap(
      (column: any) => column.children ?? column,
    );
    const pagination = props.pagination || {};
    const pageSize: number = pagination.pageSize ?? 10;
    const page: number = pagination.current ?? 1;
    const dataSource: any[] = props.dataSource ?? [];
    const rows =
      props.pagination !== false && dataSource.length > pageSize
        ? dataSource.slice((page - 1) * pageSize, page * pageSize)
        : dataSource;

    return {
      props,
      columns,
      rows,
      page,
      pageSize,
      pagination,
      total: (pagination.total ?? dataSource.length) as number,
      filterable: columns.filter((column) => column.filters && 'filteredValue' in column),
      sortable: columns.filter((column) => column.sorter && 'sortOrder' in column),
      getKey: (record: any): Key =>
        typeof props.rowKey === 'function' ? props.rowKey(record) : record[props.rowKey ?? 'key'],
      selectedKeys: props.rowSelection?.selectedRowKeys as Key[] | undefined,
    };
  };

  const getState = () => {
    const state = read();
    const sorted = state.sortable.find((column) => column.sortOrder);
    return {
      rows: state.rows.map((record, index) => ({
        key: state.getKey(record),
        ...Object.fromEntries(
          state.columns
            .filter((column) => column.dataIndex !== undefined)
            .map((column) => [
              toText(column.title as React.ReactNode) || getColumnKey(column),
              getCell(column, record, index),
            ]),
        ),
      })),
      page: state.page,
      pageSize: state.pageSize,
      total: state.total,
      sort: sorted ? { column: getColumnKey(sorted), order: sorted.sortOrder } : null,
      filters: Object.fromEntries(
        state.filterable
          .filter((column) => column.filteredValue?.length)
          .map((column) => [getColumnKey(column), column.filteredValue]),
      ),
      selectedKeys: state.selectedKeys,
      loading: isLoading(entry) || undefined,
    };
  };

  const getColumns = () => {
    const { filterable, sortable } = read();
    return {
      sortableColumns: sortable.map((column) => ({
        column: getColumnKey(column),
        title: toText(column.title as React.ReactNode),
      })),
      filterableColumns: filterable.map((column) => ({
        column: getColumnKey(column),
        title: toText(column.title as React.ReactNode),
        options: column.filters!.map(({ value, text }) => ({ value, text: toText(text) })),
      })),
    };
  };

  const query = async (input: QueryInput) => {
    const state = read();
    const { props, filterable, sortable } = state;

    const unknown = Object.keys(input.filters ?? {}).find(
      (key) => !filterable.some((column) => getColumnKey(column) === key),
    );
    if (unknown) {
      throw new Error(`"${unknown}" is not a filterable column`);
    }

    const filters = Object.fromEntries(
      filterable.map((column) => {
        const key = getColumnKey(column);
        const wanted = input.filters?.[key];
        if (wanted === undefined) {
          return [key, column.filteredValue ?? null];
        }
        const values = (wanted === null ? [] : [wanted].flat()).map((item) => {
          const option = column.filters!.find(
            ({ value, text }) => value === item || toText(text) === item,
          );
          if (!option) {
            throw new Error(`${JSON.stringify(item)} is not a filter option of "${key}"`);
          }
          return option.value;
        });
        return [key, values.length ? values : null];
      }),
    );

    let sorted = sortable.find((column) => column.sortOrder);
    let order = sorted?.sortOrder;
    if (input.sort) {
      sorted = sortable.find((column) => getColumnKey(column) === input.sort!.column);
      order = input.sort.order;
      if (!sorted) {
        throw new Error(`"${input.sort.column}" is not a sortable column`);
      }
      if (order !== 'ascend' && order !== 'descend') {
        throw new Error('order must be "ascend" or "descend"');
      }
    } else if (input.sort === null) {
      order = undefined;
    }

    const pageSize = input.pageSize ?? state.pageSize;
    // Same as the UI: a new filter or page size starts from the first page.
    const resets = !!input.filters || pageSize !== state.pageSize;
    const page = input.page ?? (resets ? 1 : state.page);
    if (page !== state.page || pageSize !== state.pageSize) {
      if (state.pagination.current === undefined) {
        throw new Error('paging of this table is not supported, operate it on the page');
      }
      if (!resets && (page < 1 || page > Math.ceil(state.total / pageSize))) {
        throw new Error(`there is no page ${page}`);
      }
      state.pagination.onChange?.(page, pageSize);
    }

    let action = 'paginate';
    if (input.filters) {
      action = 'filter';
    } else if (input.sort !== undefined) {
      action = 'sort';
    }
    props.onChange?.(
      { ...state.pagination, current: page, pageSize },
      filters,
      {
        column: order ? sorted : undefined,
        order,
        field: sorted?.dataIndex,
        columnKey: sorted?.key,
      },
      { currentDataSource: props.dataSource, action },
    );
    await settled();
    return getState();
  };

  const selectRows = async ({ keys, selected = true }: { keys: Key[]; selected?: boolean }) => {
    const { props, rows, getKey, selectedKeys = [] } = read();
    const { rowSelection } = props;

    keys.forEach((key) => {
      const record = rows.find((row) => getKey(row) === key);
      if (!record) {
        throw new Error(`${JSON.stringify(key)} is not on the current page`);
      }
      if (rowSelection.getCheckboxProps?.(record)?.disabled) {
        throw new Error(`${JSON.stringify(key)} cannot be selected`);
      }
    });
    if (rowSelection.type === 'radio' && (keys.length !== 1 || !selected)) {
      throw new Error('this table selects exactly one row');
    }

    let next = selectedKeys.filter((key) => !keys.includes(key));
    if (rowSelection.type === 'radio') {
      next = keys;
    } else if (selected) {
      next = [...new Set([...selectedKeys, ...keys])];
    }
    rowSelection.onChange?.(
      next,
      next.map((key) => rows.find((row) => getKey(row) === key)),
      { type: rowSelection.type === 'radio' ? 'single' : 'multiple' },
    );
    await settled();
    return { selectedKeys: read().selectedKeys };
  };

  const { filterable, sortable, pagination, selectedKeys } = read();

  return [
    {
      name: `${name}_get_state`,
      description: `Read the table: rows of the current page, total, filters, sorting, selected rows, and which columns can be filtered or sorted. ${description}`,
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true },
      execute: () => ({ ...getState(), ...getColumns() }),
    },
    ...(filterable.length || sortable.length || pagination.current !== undefined
      ? [
          {
            name: `${name}_query`,
            description: `Filter, sort and page the table in one call, and return the resulting rows. What is left out stays as it is. Column names and filter options are listed by ${name}_get_state. ${description}`,
            inputSchema: {
              type: 'object',
              properties: {
                filters: {
                  type: 'object',
                  description:
                    'Filter values by column, e.g. {"column": ["value"]}. null clears a column.',
                  additionalProperties: true,
                },
                sort: {
                  type: ['object', 'null'],
                  description: 'null removes the sorting.',
                  properties: {
                    column: { type: 'string' },
                    order: { type: 'string', enum: ['ascend', 'descend'] },
                  },
                  required: ['column', 'order'],
                },
                page: { type: 'integer', minimum: 1 },
                pageSize: { type: 'integer', minimum: 1 },
              },
            },
            execute: query,
          },
        ]
      : []),
    ...(selectedKeys
      ? [
          {
            name: `${name}_select_rows`,
            description: `Select or deselect rows of the current page by key. The selection of other rows is kept. ${description}`,
            inputSchema: {
              type: 'object',
              properties: {
                keys: { type: 'array', items: { type: ['string', 'number'] } },
                selected: { type: 'boolean', default: true },
              },
              required: ['keys'],
            },
            execute: selectRows,
          },
        ]
      : []),
  ];
};
