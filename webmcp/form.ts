import type { FormInstance } from 'antd';
import type { WebMCPEntry } from 'antd/es/_util/webmcp';
import { controls, getOnSearch, listOptions } from './controls';
import type { Control } from './controls';
import type { Adapter } from './types';
import { sleep, toText } from './utils';

interface Field {
  item: WebMCPEntry;
  path: (string | number)[];
  /** Missing when the field holds something other than a known input. */
  input?: { entry: WebMCPEntry; control: Control };
}

const toPath = (name: unknown) => [name].flat() as (string | number)[];
const toKey = (name: unknown) => toPath(name).join('.');

function getFields(entries: Set<WebMCPEntry>, form: FormInstance) {
  const own = [...entries].filter((entry) => entry.form === form);
  const fields = new Map<string, Field>();

  own.forEach((item) => {
    const { name } = item.props;
    if (item.type !== 'formItem' || name === undefined || name === null) {
      return;
    }
    const key = toKey(name);
    const entry = own.find(
      ({ type, field }) => controls[type] && field !== undefined && toKey(field) === key,
    );
    fields.set(key, {
      item,
      path: toPath(name),
      input: entry && { entry, control: controls[entry.type] },
    });
  });

  return fields;
}

const isRequired = ({ props }: WebMCPEntry) =>
  props.required ?? !!props.rules?.some((rule: any) => typeof rule === 'object' && rule.required);

export const formAdapter: Adapter = (entry, config, { entries, settled }) => {
  const { name, description = '' } = config;
  const form: FormInstance = entry.target;

  const getState = () => ({
    fields: [...getFields(entries, form)].map(([key, { item, path, input }]) => {
      const value = form.getFieldValue(path);
      const errors = form.getFieldError(path);
      const isSet = value !== undefined && value !== null;
      return {
        name: key,
        label: toText(item.props.label) || undefined,
        required: isRequired(item) || undefined,
        disabled: input?.entry.disabled || undefined,
        value: isSet && input?.control.format ? input.control.format(value, input.entry) : value,
        ...(input ? input.control.describe(input.entry) : { type: 'unsupported' }),
        errors: errors.length ? errors : undefined,
      };
    }),
  });

  /** Tries once and returns why it could not be set. */
  const trySet = (key: string, value: unknown) => {
    const field = getFields(entries, form).get(key);
    if (!field) {
      return 'there is no such field at the moment';
    }
    if (!field.input) {
      return 'this field is not supported, operate it on the page';
    }
    if (field.input.entry.disabled) {
      return 'the field is disabled';
    }
    try {
      field.input.control.set(field.input.entry, value);
      return null;
    } catch (error) {
      return (error as Error).message;
    }
  };

  /** Setting a field may add, enable or reset other fields, so what failed is tried again. */
  const fill = async (values: Record<string, unknown>) => {
    const rejected: Record<string, string> = {};
    const applied = new Map<string, unknown>();
    let remaining = Object.keys(values);

    while (remaining.length) {
      const failed: string[] = [];
      for (const key of remaining) {
        const reason = trySet(key, values[key]);
        if (reason) {
          rejected[key] = reason;
          failed.push(key);
        } else {
          delete rejected[key];
          await sleep(50);
          applied.set(key, form.getFieldValue(key.split('.')));
        }
      }
      if (failed.length === remaining.length) {
        break;
      }
      await settled();
      remaining = failed;
    }

    const reset = [...applied.keys()].filter(
      (key) => form.getFieldValue(key.split('.')) !== applied.get(key),
    );
    for (const key of reset) {
      const reason = trySet(key, values[key]);
      if (reason) {
        rejected[key] = `another field reset it, and then ${reason}`;
      }
    }
    if (reset.length) {
      await settled();
    }
    return rejected;
  };

  return [
    {
      name: `${name}_get_state`,
      description: `Read the form: its current fields with value, options, limits and validation errors. ${description}`,
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true },
      execute: getState,
    },
    {
      name: `${name}_fill`,
      description: `Set fields of the form without submitting it, and return the new state. Fields can depend on each other: fields that only appear after another one is set can be given in the same call. ${description}`,
      inputSchema: {
        type: 'object',
        properties: {
          values: {
            type: 'object',
            description: `Values by field name, as listed by ${name}_get_state. Use an option's value for selects and radios, null to clear.`,
            additionalProperties: true,
          },
        },
        required: ['values'],
      },
      execute: async ({ values }: { values: Record<string, unknown> }) => {
        const rejected = await fill(values);
        return { rejected: Object.keys(rejected).length ? rejected : undefined, ...getState() };
      },
    },
    {
      name: `${name}_search_options`,
      description: `Find options of a select field in the form by keyword. Needed for fields with remoteSearch, whose options are loaded on demand.`,
      inputSchema: {
        type: 'object',
        properties: { field: { type: 'string' }, keyword: { type: 'string' } },
        required: ['field', 'keyword'],
      },
      annotations: { readOnlyHint: true },
      execute: async ({ field, keyword }: { field: string; keyword: string }) => {
        const input = getFields(entries, form).get(field)?.input;
        if (input?.entry.type !== 'select') {
          throw new Error(`"${field}" is not a select field of this form`);
        }
        if (input.entry.disabled) {
          throw new Error(`"${field}" is disabled`);
        }
        const onSearch = getOnSearch(input.entry);
        if (!onSearch) {
          return listOptions(input.entry, keyword);
        }
        onSearch(keyword);
        await settled();
        return listOptions(input.entry);
      },
    },
    {
      name: `${name}_submit`,
      description: `Validate and submit the form. ${description}`,
      inputSchema: { type: 'object', properties: {} },
      execute: async () => {
        form.submit();
        await settled();

        const errors = form
          .getFieldsError()
          .filter((field) => field.errors.length)
          .map((field) => ({ field: toKey(field.name), errors: field.errors }));
        if (errors.length) {
          return { submitted: false, errors };
        }
        return {
          submitted: true,
          formClosed: !entries.has(entry),
          note: 'Validation passed. The form does not know whether the request succeeded, check the page.',
        };
      },
    },
  ];
};
