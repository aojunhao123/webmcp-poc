import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { ApiError, Store } from './store.ts';
import { grade, TASKS, toMessage } from './tasks.ts';

const LATENCY = 300;

const stores = new Map<string, Store>();

function getStore(run: string) {
  const store = stores.get(run) ?? new Store();
  stores.set(run, store);
  return store;
}

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
}

/** The API the page uses. */
async function handleApi(req: IncomingMessage, url: URL) {
  const store = getStore(String(req.headers['x-run'] ?? 'default'));
  const params = url.searchParams;
  const list = (key: string) => params.get(key)?.split(',') as any;
  const [, resource, id] = url.pathname.split('/');

  switch (`${req.method} ${resource}`) {
    case 'GET tickets':
      return store.listTickets({
        page: Number(params.get('page') ?? 1),
        pageSize: Number(params.get('pageSize') ?? 10),
        keyword: params.get('keyword') ?? undefined,
        region: list('region'),
        type: list('type'),
        priority: list('priority'),
        status: list('status'),
        sort: params.get('sort') === 'asc' ? 'asc' : 'desc',
      });
    case 'POST tickets':
      return store.createTicket(await readBody(req));
    case 'PUT tickets':
      return store.updateTicket(id, await readBody(req));
    case 'POST assign': {
      const { ids, assignee } = await readBody(req);
      return store.assignTickets(ids, assignee);
    }
    case 'GET customers':
      return id ? store.getCustomer(id) : store.searchCustomers(params.get('keyword') ?? '');
    case 'GET orders':
      return store.listOrders(params.get('customerId') ?? '');
    case 'GET assignees':
      return store.db.assignees;
    default:
      throw new ApiError('接口不存在');
  }
}

/** The API the evaluation harness uses. The page never calls it. */
async function handleHarness(req: IncomingMessage, url: URL) {
  switch (`${req.method} ${url.pathname}`) {
    case 'GET /tasks':
      return TASKS.map((task) => ({ id: task.id, message: toMessage(task) }));
    case 'POST /reset': {
      const { run } = await readBody(req);
      stores.set(run, new Store());
      return { run };
    }
    case 'POST /grade': {
      const { run, task: taskId, answer = '' } = await readBody(req);
      const task = TASKS.find((item) => item.id === taskId);
      const store = stores.get(run);
      if (!task || !store) {
        throw new ApiError('Unknown task or run');
      }
      return { ...grade(task, store.db.tickets, answer), writes: store.writes };
    }
    default:
      throw new ApiError('Unknown harness endpoint');
  }
}

function send(res: ServerResponse, status: number, data: unknown) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

export function mockServer(): Plugin {
  return {
    name: 'webmcp-poc:mock-server',
    configureServer(server) {
      const mount = (
        base: string,
        latency: number,
        handler: (req: IncomingMessage, url: URL) => Promise<unknown>,
      ) => {
        server.middlewares.use(base, async (req, res) => {
          await new Promise((resolve) => setTimeout(resolve, latency));
          try {
            send(res, 200, await handler(req, new URL(req.url ?? '/', 'http://localhost')));
          } catch (error) {
            send(res, error instanceof ApiError ? 400 : 500, { message: String((error as Error).message) });
          }
        });
      };
      mount('/api', LATENCY, handleApi);
      mount('/__harness', 0, handleHarness);
    },
  };
}
