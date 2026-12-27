import type { WebMCPConfig, WebMCPEntry } from 'antd/es/_util/webmcp';

export interface Tool {
  name: string;
  description: string;
  inputSchema: object;
  annotations?: { readOnlyHint?: boolean };
  execute: (input: any) => unknown;
}

export interface AdapterContext {
  /** Every mounted component that registered itself. */
  entries: Set<WebMCPEntry>;
  /** Names of the tools available right now. */
  toolNames: Set<string>;
  /** Resolves once the page has stopped changing and nothing is loading. */
  settled: () => Promise<void>;
}

/** Turns a component into its tools. `entry` stays up to date, so read it inside `execute`. */
export type Adapter = (entry: WebMCPEntry, config: WebMCPConfig, context: AdapterContext) => Tool[];
