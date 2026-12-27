import { typeText } from './controls';
import type { Adapter } from './types';
import { isLoading, toText } from './utils';

export const buttonAdapter: Adapter = (entry, config, { settled, toolNames }) => {
  const label = toText(entry.props.children) || entry.props['aria-label'];

  return [
    {
      name: `${config.name}_click`,
      description: `Click the button${label ? ` "${label}"` : ''}. ${config.description ?? ''}`,
      inputSchema: { type: 'object', properties: {} },
      execute: async () => {
        if (entry.disabled) {
          throw new Error('the button is disabled');
        }
        if (isLoading(entry)) {
          throw new Error('the button is loading');
        }
        const before = new Set(toolNames);
        entry.target.current.click();
        await settled();
        const newTools = [...toolNames].filter((name) => !before.has(name));
        return { clicked: true, newTools: newTools.length ? newTools : undefined };
      },
    },
  ];
};

export const searchAdapter: Adapter = (entry, config, { settled }) => [
  {
    name: `${config.name}_search`,
    description: `Search with the search box${entry.props.placeholder ? ` "${entry.props.placeholder}"` : ''}. An empty keyword clears the search. ${config.description ?? ''}`,
    inputSchema: {
      type: 'object',
      properties: { keyword: { type: 'string' } },
      required: ['keyword'],
    },
    execute: async ({ keyword }: { keyword: string }) => {
      if (entry.disabled) {
        throw new Error('the search box is disabled');
      }
      typeText(entry.target.current.input, keyword);
      entry.props.onSearch?.(keyword, undefined, { source: 'input' });
      await settled();
      return { searched: keyword };
    },
  },
];
