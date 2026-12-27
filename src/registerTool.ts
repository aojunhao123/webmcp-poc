export interface ParamSchema {
  type: 'string' | 'number' | 'integer' | 'array';
  description?: string;
  enum?: readonly (string | number)[];
  minimum?: number;
  minItems?: number;
  items?: ParamSchema;
}

export interface Tool<Input> {
  name: string;
  description: string;
  params: Record<string, ParamSchema>;
  required?: (keyof Input & string)[];
  readOnly?: boolean;
  run: (input: Input) => Promise<object>;
}

interface ModelContext {
  registerTool: (
    tool: {
      name: string;
      description: string;
      inputSchema: object;
      annotations: { readOnlyHint: boolean };
      execute: (input: Record<string, unknown>) => Promise<object>;
    },
    options: { signal: AbortSignal },
  ) => unknown;
}

function checkValue(name: string, value: unknown, schema: ParamSchema): string[] {
  const { type, minimum, minItems, items } = schema;
  if (type === 'array') {
    if (!Array.isArray(value)) {
      return [`${name} must be an array`];
    }
    if (minItems && value.length < minItems) {
      return [`${name} must have at least ${minItems} item(s)`];
    }
    return items ? value.flatMap((item, i) => checkValue(`${name}[${i}]`, item, items)) : [];
  }
  if (type === 'integer' ? !Number.isInteger(value) : typeof value !== type) {
    return [`${name} must be of type ${type}`];
  }
  if (schema.enum && !schema.enum.includes(value as string | number)) {
    return [`${name} must be one of: ${schema.enum.join(', ')}`];
  }
  if (minimum !== undefined && (value as number) < minimum) {
    return [`${name} must be at least ${minimum}`];
  }
  return [];
}

function checkInput<Input>({ params, required = [] }: Tool<Input>, input: Record<string, unknown>) {
  const problems = required
    .filter((name) => input[name] === undefined)
    .map((name) => `${name} is required`);
  Object.entries(input).forEach(([name, value]) => {
    if (!Object.hasOwn(params, name)) {
      problems.push(`unknown parameter ${name} (allowed: ${Object.keys(params).join(', ')})`);
    } else if (value !== undefined) {
      problems.push(...checkValue(name, value, params[name]));
    }
  });
  if (problems.length) {
    throw new Error(`Invalid input: ${problems.join('; ')}`);
  }
}

/** Does nothing in browsers without WebMCP. */
export function registerTool<Input>(tool: Tool<Input>, signal: AbortSignal) {
  const { modelContext } = document as { modelContext?: ModelContext };
  modelContext?.registerTool(
    {
      name: tool.name,
      description: tool.description,
      inputSchema: {
        type: 'object',
        properties: tool.params,
        required: tool.required ?? [],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: !!tool.readOnly },
      // Chrome neither checks the input against the schema nor passes on the message of a thrown
      // error, so both are done here.
      execute: async (input) => {
        try {
          checkInput(tool, input);
          return await tool.run(input as Input);
        } catch (error) {
          return { error: (error as Error).message };
        }
      },
    },
    { signal },
  );
}
