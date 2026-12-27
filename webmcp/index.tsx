/**
 * Stands in for a separate package such as `@ant-design/webmcp`. antd only registers its
 * components through `WebMCPContext`; everything that knows about WebMCP is in here.
 */
import { useState } from 'react';
import type { ReactNode } from 'react';
import { WebMCPContext } from 'antd/es/_util/webmcp';
import type { WebMCPEntry, WebMCPRegister } from 'antd/es/_util/webmcp';
import { buttonAdapter, searchAdapter } from './actions';
import { formAdapter } from './form';
import { tableAdapter } from './table';
import type { Adapter, Tool } from './types';
import { waitForSettled } from './utils';

interface ModelContext {
  registerTool: (tool: Tool, options: { signal: AbortSignal }) => unknown;
}

const adapters: Record<string, Adapter> = {
  form: formAdapter,
  table: tableAdapter,
  button: buttonAdapter,
  search: searchAdapter,
};

function createRegister(): WebMCPRegister {
  const { modelContext } = document as { modelContext?: ModelContext };
  const entries = new Set<WebMCPEntry>();
  const toolNames = new Set<string>();
  const settled = () => waitForSettled(entries);

  if (!modelContext) {
    console.warn('[webmcp] This browser does not support WebMCP, no tools are registered.');
  }

  const registerTool = async (tool: Tool, signal: AbortSignal) => {
    try {
      await modelContext!.registerTool(
        {
          ...tool,
          description: tool.description.trim(),
          execute: async (input) => {
            try {
              return await tool.execute(input ?? {});
            } catch (error) {
              return { error: (error as Error).message };
            }
          },
        },
        { signal },
      );
    } catch (error) {
      if (!signal.aborted) {
        console.error(`[webmcp] Failed to register "${tool.name}".`, error);
      }
    }
  };

  return (entry) => {
    entries.add(entry);

    const config = entry.props.webMCP;
    const controller = new AbortController();
    const tools =
      modelContext && config
        ? (adapters[entry.type]?.(entry, config, { entries, toolNames, settled }) ?? [])
        : [];
    tools.forEach((tool) => {
      toolNames.add(tool.name);
      registerTool(tool, controller.signal);
    });

    return () => {
      entries.delete(entry);
      controller.abort();
      tools.forEach((tool) => toolNames.delete(tool.name));
    };
  };
}

export function WebMCPProvider({ children }: { children: ReactNode }) {
  const [register] = useState(createRegister);
  return <WebMCPContext.Provider value={register}>{children}</WebMCPContext.Provider>;
}
