import { randomUUID } from "node:crypto";
import { vi } from "vitest";

// An in-memory stand-in for the Supabase client: just enough of PostgREST's query builder for the
// server code under test, with SQL's null rules (a null never equals anything). Database functions
// (`rpc`) answer from handlers each test supplies, because their logic lives in SQL.

export type Row = Record<string, unknown>;
type Answer = { data: unknown; error: { code?: string; message: string } | null; count?: number };
type Op = "select" | "insert" | "update" | "upsert" | "delete";
type RpcHandler = (args: Record<string, unknown>) => unknown;

function likeToRegex(pattern: string, flags: string): RegExp {
  let source = "";
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === "\\" && i + 1 < pattern.length) {
      source += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    } else if (char === "%") source += ".*";
    else if (char === "_") source += ".";
    else source += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`, flags);
}

function compare(a: unknown, b: unknown): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}

/** One PostgREST operator on one value; null and undefined follow SQL (never equal). */
function test(op: string, value: unknown, arg: unknown): boolean {
  switch (op) {
    case "eq":
      return value != null && arg != null && value === arg;
    case "neq":
      return value != null && arg != null && value !== arg;
    case "is":
      return arg === null ? value == null : value === arg;
    case "in":
      return value != null && (arg as unknown[]).includes(value);
    case "gt":
      return value != null && compare(value, arg) > 0;
    case "gte":
      return value != null && compare(value, arg) >= 0;
    case "lt":
      return value != null && compare(value, arg) < 0;
    case "lte":
      return value != null && compare(value, arg) <= 0;
    case "like":
      return typeof value === "string" && likeToRegex(String(arg), "").test(value);
    case "ilike":
      return typeof value === "string" && likeToRegex(String(arg), "i").test(value);
    default:
      throw new Error(`fake db: operator ${op} is not supported`);
  }
}

/** Splits on commas that sit outside parentheses and quotes. */
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === "(") depth++;
    else if (!quoted && char === ")") depth--;
    else if (!quoted && depth === 0 && char === ",") {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function parseArg(op: string, raw: string): unknown {
  if (op === "in") {
    return splitTop(raw.replace(/^\(|\)$/g, "")).map((part) => part.replace(/^"|"$/g, ""));
  }
  if (op === "is") return raw === "null" ? null : raw === "true";
  return raw.replace(/^"|"$/g, "");
}

/** The text form `.or()` takes: `a.eq.1,and(b.is.null,c.in.(x,y))`. */
function orFilter(text: string): (row: Row) => boolean {
  const terms = splitTop(text).map((term): ((row: Row) => boolean) => {
    const group = /^(and|or)\((.*)\)$/.exec(term);
    if (group) {
      const inner = splitTop(group[2]).map((part) => orFilter(part));
      return group[1] === "and"
        ? (row) => inner.every((check) => check(row))
        : (row) => inner.some((check) => check(row));
    }
    const [column, first, ...rest] = term.split(".");
    // `column.not.op.value` negates, with SQL's null rule as `.not()` applies it.
    const negated = first === "not";
    const op = negated ? (rest.shift() ?? "") : first;
    const arg = parseArg(op, rest.join("."));
    if (negated) {
      return (row) => (op === "is" || row[column] != null) && !test(op, row[column], arg);
    }
    return (row) => test(op, row[column], arg);
  });
  return (row) => terms.some((check) => check(row));
}

/** The foreign key a left embed joins on, as `child.parent`. */
const FOREIGN_KEYS: Record<string, string> = { "emails.people": "person_id" };

export type FakeDb = ReturnType<typeof fakeDb>;

export function fakeDb(
  options: {
    tables?: Record<string, Row[]>;
    /** Columns a new row gets when the insert leaves them out, as the table's defaults would. */
    defaults?: Record<string, () => Row>;
    /** Unique keys: two rows that answer true conflict, and the insert fails with 23505. */
    unique?: Record<string, ((a: Row, b: Row) => boolean)[]>;
  } = {},
) {
  const tables: Record<string, Row[]> = {};
  for (const [name, rows] of Object.entries(options.tables ?? {})) {
    tables[name] = rows.map((row) => ({ ...row }));
  }
  const rows = (table: string) => {
    tables[table] ??= [];
    return tables[table];
  };
  const handlers: Record<string, RpcHandler> = {};
  const failures: { table: string; op: Op; error: { code?: string; message: string } }[] = [];

  const rpc = vi.fn(async (name: string, args: Record<string, unknown> = {}) => {
    const handler = handlers[name];
    if (!handler) return { data: null, error: null };
    const out = await handler(args);
    if (out && typeof out === "object" && "error" in out) return out;
    return { data: out ?? null, error: null };
  });

  function from(table: string) {
    let op: Op = "select";
    let payload: Row | Row[] | null = null;
    let upsertOptions: { onConflict?: string; ignoreDuplicates?: boolean } = {};
    let returning = false;
    let countMode = false;
    let head = false;
    let single: "single" | "maybe" | null = null;
    const filters: ((row: Row) => boolean)[] = [];
    let order: { column: string; ascending: boolean } | null = null;
    let limit: number | null = null;

    // Left-joined embeds named in the select (`alias:table!left(...)`): filters on `alias.column`
    // narrow the joined rows, and `.is(alias, null)` keeps the rows with none (an anti-join).
    const embeds: Record<string, { table: string; filters: ((row: Row) => boolean)[] }> = {};
    const joined = (alias: string, parent: Row) => {
      const embed = embeds[alias];
      const key = FOREIGN_KEYS[`${embed.table}.${table}`];
      if (!key) throw new Error(`fake db: no join from ${table} to ${embed.table}`);
      return rows(embed.table).filter(
        (child) => child[key] === parent.id && embed.filters.every((check) => check(child)),
      );
    };

    const matching = () => rows(table).filter((row) => filters.every((check) => check(row)));

    const conflicts = (candidate: Row, except?: Row) =>
      (options.unique?.[table] ?? []).some((same) =>
        rows(table).some((row) => row !== except && same(row, candidate)),
      );

    function run(): Answer {
      const failure = failures.findIndex((entry) => entry.table === table && entry.op === op);
      if (failure >= 0) {
        const [{ error }] = failures.splice(failure, 1);
        return { data: null, error };
      }
      let out: Row[] = [];
      if (op === "select") {
        out = matching();
      } else if (op === "insert" || op === "upsert") {
        const list = Array.isArray(payload) ? payload : [payload ?? {}];
        for (const values of list) {
          const keys = upsertOptions.onConflict?.split(",").map((key) => key.trim());
          const existing = keys
            ? rows(table).find((row) => keys.every((key) => row[key] === values[key]))
            : undefined;
          if (op === "upsert" && existing) {
            if (!upsertOptions.ignoreDuplicates) Object.assign(existing, values);
            out.push(existing);
            continue;
          }
          const row: Row = {
            id: randomUUID(),
            created_at: new Date().toISOString(),
            ...options.defaults?.[table]?.(),
            ...values,
          };
          if (conflicts(row)) {
            return { data: null, error: { code: "23505", message: "duplicate key value" } };
          }
          rows(table).push(row);
          out.push(row);
        }
      } else if (op === "update") {
        out = matching();
        for (const row of out) Object.assign(row, payload);
      } else if (op === "delete") {
        out = matching();
        tables[table] = rows(table).filter((row) => !out.includes(row));
      }
      if (op !== "select" && !returning) return { data: null, error: null };

      if (order) {
        const { column, ascending } = order;
        out = [...out].sort((a, b) => compare(a[column], b[column]) * (ascending ? 1 : -1));
      }
      if (limit !== null) out = out.slice(0, limit);
      const copies = out.map((row) => ({ ...row }));
      if (countMode && head) return { data: null, error: null, count: copies.length };
      if (single === "single") {
        return copies.length === 1
          ? { data: copies[0], error: null }
          : { data: null, error: { code: "PGRST116", message: "not exactly one row" } };
      }
      if (single === "maybe") {
        return copies.length <= 1
          ? { data: copies[0] ?? null, error: null }
          : { data: null, error: { code: "PGRST116", message: "more than one row" } };
      }
      return { data: copies, error: null, ...(countMode ? { count: copies.length } : {}) };
    }

    const where = (column: string, op: string, arg: unknown) => {
      const [alias, inner] = column.split(".");
      if (inner && embeds[alias]) {
        embeds[alias].filters.push((row) => test(op, row[inner], arg));
      } else if (embeds[column] && op === "is" && arg === null) {
        filters.push((row) => joined(column, row).length === 0);
      } else {
        filters.push((row) => test(op, row[column], arg));
      }
      return builder;
    };

    const builder = {
      select(columns?: string, opts?: { count?: string; head?: boolean }) {
        for (const [, alias, embedded] of (columns ?? "").matchAll(/(\w+):(\w+)!left\(/g)) {
          embeds[alias] = { table: embedded, filters: [] };
        }
        if (op !== "select") returning = true;
        countMode = !!opts?.count;
        head = !!opts?.head;
        return builder;
      },
      insert(values: Row | Row[]) {
        op = "insert";
        payload = values;
        return builder;
      },
      upsert(values: Row | Row[], opts: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
        op = "upsert";
        payload = values;
        upsertOptions = opts;
        return builder;
      },
      update(values: Row) {
        op = "update";
        payload = values;
        return builder;
      },
      delete() {
        op = "delete";
        return builder;
      },
      eq: (column: string, value: unknown) => where(column, "eq", value),
      neq: (column: string, value: unknown) => where(column, "neq", value),
      is: (column: string, value: unknown) => where(column, "is", value),
      in: (column: string, values: unknown[]) => where(column, "in", values),
      gt: (column: string, value: unknown) => where(column, "gt", value),
      gte: (column: string, value: unknown) => where(column, "gte", value),
      lt: (column: string, value: unknown) => where(column, "lt", value),
      lte: (column: string, value: unknown) => where(column, "lte", value),
      like: (column: string, value: string) => where(column, "like", value),
      ilike: (column: string, value: string) => where(column, "ilike", value),
      filter: (column: string, op: string, value: unknown) =>
        where(column, op, typeof value === "string" ? parseArg(op, value) : value),
      not(column: string, op: string, value: unknown) {
        const arg = typeof value === "string" ? parseArg(op, value) : value;
        // SQL: `not (x = y)` is still unknown, so not false, when x is null (except for `is`).
        filters.push((row) => (op === "is" || row[column] != null) && !test(op, row[column], arg));
        return builder;
      },
      match(values: Row) {
        for (const [column, value] of Object.entries(values)) where(column, "eq", value);
        return builder;
      },
      or(text: string) {
        filters.push(orFilter(text));
        return builder;
      },
      order(column: string, opts: { ascending?: boolean } = {}) {
        order = { column, ascending: opts.ascending !== false };
        return builder;
      },
      limit(count: number) {
        limit = count;
        return builder;
      },
      abortSignal: () => builder,
      single() {
        single = "single";
        returning = true;
        return builder;
      },
      maybeSingle() {
        single = "maybe";
        returning = true;
        return builder;
      },
      // biome-ignore lint/suspicious/noThenProperty: the real builder is awaited the same way.
      then<T>(resolve: (value: Answer) => T, reject?: (reason: unknown) => T) {
        try {
          return Promise.resolve(run()).then(resolve, reject);
        } catch (error) {
          return Promise.reject(error).then(resolve, reject);
        }
      },
    };
    return builder;
  }

  return {
    tables,
    rows,
    rpc,
    client: { from, rpc },
    /** The database function's stand-in for this test. */
    on(name: string, handler: RpcHandler) {
      handlers[name] = handler;
    },
    /** The next `op` on `table` answers this error. */
    fail(table: string, op: Op, error: { code?: string; message: string } = { message: "down" }) {
      failures.push({ table, op, error });
    },
    find(table: string, id: unknown): Row | undefined {
      return rows(table).find((row) => row.id === id);
    },
  };
}
