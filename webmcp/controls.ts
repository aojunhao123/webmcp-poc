import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import type { WebMCPEntry } from 'antd/es/_util/webmcp';
import { isLoading, toText } from './utils';

const MAX_OPTIONS = 50;

interface Option {
  value: unknown;
  label: string;
  disabled?: boolean;
}

export interface Control {
  /** What an agent needs to know to give a valid value. */
  describe: (entry: WebMCPEntry) => object;
  /** Sets the value the way a user would, or throws with the reason it cannot be set. */
  set: (entry: WebMCPEntry, value: any) => void;
  /** Converts the value for output. */
  format?: (value: any, entry: WebMCPEntry) => unknown;
}

const isEmpty = (value: unknown) => value === null || value === undefined;

// ============================== Text ==============================
/** Goes through the native event, so `onChange` gets a real event and an inner value stays in sync. */
export function typeText(element: HTMLInputElement | HTMLTextAreaElement, text: string) {
  const { set } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')!;
  set!.call(element, text);
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

const createText = (getElement: (ref: any) => HTMLInputElement | HTMLTextAreaElement): Control => ({
  describe: ({ props }) => ({ type: 'text', maxLength: props.maxLength }),
  set: ({ props, target }, value) => {
    const text = isEmpty(value) ? '' : String(value);
    if (props.readOnly) {
      throw new Error('it is read-only');
    }
    if (props.maxLength && text.length > props.maxLength) {
      throw new Error(`it allows at most ${props.maxLength} characters`);
    }
    typeText(getElement(target.current), text);
  },
});

// ============================= Number =============================
const number: Control = {
  describe: ({ props }) => ({ type: 'number', min: props.min, max: props.max }),
  set: ({ props }, value) => {
    if (isEmpty(value)) {
      props.onChange?.(null);
      return;
    }
    const next = Number(value);
    if (value === '' || Number.isNaN(next)) {
      throw new Error('it needs a number');
    }
    if (next < (props.min ?? -Infinity) || next > (props.max ?? Infinity)) {
      throw new Error(`it must be between ${props.min ?? '-∞'} and ${props.max ?? '∞'}`);
    }
    props.onChange?.(next);
  },
};

// ============================= Options ============================
const getOptions = ({ props }: WebMCPEntry) => {
  const names = { label: 'label', value: 'value', options: 'options', ...props.fieldNames };
  const flatten = (options: any[]): { raw: any; option: Option }[] =>
    options.flatMap((raw) => {
      if (typeof raw !== 'object') {
        return [{ raw, option: { value: raw, label: String(raw) } }];
      }
      if (Array.isArray(raw[names.options])) {
        return flatten(raw[names.options]);
      }
      const value = raw[names.value];
      const label = toText(raw[names.label]) || String(value);
      return [{ raw, option: { value, label, disabled: raw.disabled || undefined } }];
    });
  return flatten(props.options ?? []);
};

export const getOnSearch = ({ props }: WebMCPEntry): ((keyword: string) => void) | undefined =>
  props.showSearch?.onSearch ?? props.onSearch;

export const listOptions = (entry: WebMCPEntry, keyword = '') => {
  const all = getOptions(entry)
    .map(({ option }) => option)
    .filter(({ label }) => label.toLowerCase().includes(keyword.toLowerCase()));
  return {
    options: all.slice(0, MAX_OPTIONS),
    totalOptions: all.length > MAX_OPTIONS ? all.length : undefined,
  };
};

/** Finds an option by its value, or by its label when only one option has it. */
const findOption = (entry: WebMCPEntry, input: unknown) => {
  const options = getOptions(entry);
  const labelled = options.filter(({ option }) => option.label === input);
  const found =
    options.find(({ option }) => option.value === input) ??
    (labelled.length === 1 ? labelled[0] : undefined);
  if (!found) {
    throw new Error(
      getOnSearch(entry)
        ? `${JSON.stringify(input)} is not among the loaded options, find its value with search_options first`
        : `${JSON.stringify(input)} is not one of the options`,
    );
  }
  if (found.option.disabled) {
    throw new Error(`the option ${JSON.stringify(input)} is disabled`);
  }
  return found;
};

const select: Control = {
  describe: (entry) => ({
    type: entry.props.mode ? 'multiple select' : 'select',
    loading: isLoading(entry) || undefined,
    remoteSearch: !!getOnSearch(entry) || undefined,
    ...listOptions(entry),
  }),
  set: (entry, value) => {
    const { props } = entry;
    if (props.mode) {
      const found = (isEmpty(value) ? [] : [value].flat()).map((item) => findOption(entry, item));
      props.onChange?.(
        found.map(({ option }) => option.value),
        found.map(({ raw }) => raw),
      );
      return;
    }
    if (isEmpty(value)) {
      if (!props.allowClear) {
        throw new Error('it cannot be cleared');
      }
      props.onChange?.(undefined, undefined);
      return;
    }
    const { option, raw } = findOption(entry, value);
    props.onChange?.(option.value, raw);
  },
};

const radioGroup: Control = {
  describe: (entry) => ({ type: 'radio', ...listOptions(entry) }),
  set: (entry, value) => {
    const { option } = findOption(entry, value);
    entry.props.onChange?.({ target: { value: option.value } });
  },
};

// ============================== Date ==============================
const getDateFormat = ({ props }: WebMCPEntry) =>
  props.showTime ? 'YYYY-MM-DD HH:mm:ss' : 'YYYY-MM-DD';

const datePicker: Control = {
  describe: (entry) => ({ type: 'date', format: getDateFormat(entry) }),
  format: (value: Dayjs, entry) => value.format(getDateFormat(entry)),
  set: (entry, value) => {
    const { props } = entry;
    if ((props.picker ?? 'date') !== 'date' || props.multiple) {
      throw new Error('this kind of picker is not supported, operate it on the page');
    }
    if (isEmpty(value)) {
      props.onChange?.(null, null);
      return;
    }
    const format = getDateFormat(entry);
    const date = dayjs(value);
    // dayjs rolls invalid dates over, such as 02-30 to 03-02.
    if (!date.isValid() || date.format(format) !== value) {
      throw new Error(`it needs a valid date in the format ${format}`);
    }
    if (
      props.disabledDate?.(date, { type: 'date' }) ||
      (props.minDate && date.isBefore(props.minDate, 'day')) ||
      (props.maxDate && date.isAfter(props.maxDate, 'day'))
    ) {
      throw new Error(`the date ${value} is disabled`);
    }
    props.onChange?.(date, value);
  },
};

export const controls: Record<string, Control> = {
  input: createText((ref) => ref.input),
  textArea: createText((ref) => ref.resizableTextArea.textArea),
  inputNumber: number,
  select,
  radioGroup,
  datePicker,
};
