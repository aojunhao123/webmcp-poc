import { isValidElement } from 'react';
import type { ReactNode } from 'react';
import type { WebMCPEntry } from 'antd/es/_util/webmcp';

const QUIET_TIME = 500;
const MAX_WAIT = 10_000;

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Text of a node, as far as it can be read without rendering it. */
export function toText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(toText).join('');
  }
  return isValidElement<{ children?: ReactNode }>(node) ? toText(node.props.children) : '';
}

export function isLoading({ props }: WebMCPEntry) {
  const { loading } = props;
  return typeof loading === 'object' && loading ? loading.spinning !== false : !!loading;
}

/** Waits until the page has been quiet for a moment and no component is loading. */
export async function waitForSettled(entries: Set<WebMCPEntry>) {
  const start = performance.now();
  let lastChange = start;
  const observer = new MutationObserver(() => {
    lastChange = performance.now();
  });
  observer.observe(document.body, { childList: true, characterData: true, subtree: true });

  try {
    while (performance.now() - start < MAX_WAIT) {
      await sleep(50);
      if ([...entries].some(isLoading)) {
        lastChange = performance.now();
      } else if (performance.now() - lastChange >= QUIET_TIME) {
        return;
      }
    }
  } finally {
    observer.disconnect();
  }
}
