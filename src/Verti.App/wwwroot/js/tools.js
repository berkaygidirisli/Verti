// The assistant's actions. Each card declares its own in its widget file (defineTools), so a new card brings its
// own: the assistant's AI model can only ask for these, and each one runs through the same functions, and so the same
// checks, as the card's buttons. An action returns { result } for the model, `done` (a line for the owner, in their
// language) when it changed something, and `undo` (a function) to take that change back.
//
// Parameters are a small JSON Schema: { name: { type, description, required?, enum?, min?, max?, maxLength?, format? } },
// type 'string' | 'integer' | 'number' | 'boolean'; format 'date' (YYYY-MM-DD), 'time' (HH:mm) or 'datetime'
// (YYYY-MM-DDTHH:mm). runTool checks the model's arguments against it before the action sees them.

const tools = new Map(); // name → { card, name, description, params, run }

/** Adds a card's actions. */
export function defineTools(card, list) {
  for (const tool of list) tools.set(tool.name, { card, ...tool });
}

const FORMATS = {
  date: /^\d{4}-\d{2}-\d{2}$/,
  time: /^([01]\d|2[0-3]):[0-5]\d$/,
  datetime: /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/,
};
const realDate = (s) => !Number.isNaN(new Date(`${s.slice(0, 10)}T12:00`).getTime()) && new Date(`${s.slice(0, 10)}T12:00`).toISOString().startsWith(s.slice(0, 10));

/** The actions as the host passes them to the model: [{ name, description, parameters (JSON Schema) }]. */
export function toolSpecs() {
  return [...tools.values()].map(({ name, description, params = {} }) => ({
    name,
    description,
    parameters: {
      type: 'object',
      properties: Object.fromEntries(Object.entries(params).map(([key, p]) => {
        const schema = { type: p.type, description: p.description };
        if (p.enum) schema.enum = p.enum;
        if (p.min != null) schema.minimum = p.min;
        if (p.max != null) schema.maximum = p.max;
        if (p.maxLength != null) schema.maxLength = p.maxLength;
        if (p.format) schema.description = `${p.description ?? ''} Format: ${{ date: 'YYYY-MM-DD', time: 'HH:mm (24-hour)', datetime: 'YYYY-MM-DDTHH:mm' }[p.format]}.`.trim();
        return [key, schema];
      })),
      required: Object.entries(params).filter(([, p]) => p.required).map(([key]) => key),
      additionalProperties: false,
    },
  }));
}

/** Why these arguments don't fit the action, or null. Unknown arguments are refused, missing optional ones left out. */
export function checkArgs(params = {}, args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return 'The arguments must be an object.';
  for (const key of Object.keys(args)) if (!(key in params)) return `Unknown argument "${key}".`;
  for (const [key, p] of Object.entries(params)) {
    const v = args[key];
    if (v == null) {
      if (p.required) return `"${key}" is required.`;
      continue;
    }
    const kind = p.type === 'integer' ? Number.isInteger(v) : p.type === 'number' ? Number.isFinite(v) : typeof v === p.type;
    if (!kind) return `"${key}" must be ${p.type === 'integer' ? 'a whole number' : `a ${p.type}`}.`;
    if (p.type === 'string') {
      if (!v.trim() && p.required) return `"${key}" can't be empty.`;
      if (v.length > (p.maxLength ?? 1000)) return `"${key}" is too long.`;
      if (p.format && !(FORMATS[p.format].test(v) && realDate(p.format === 'time' ? '2000-01-01' : v))) return `"${key}" must look like ${{ date: 'YYYY-MM-DD', time: 'HH:mm', datetime: 'YYYY-MM-DDTHH:mm' }[p.format]}.`;
    }
    if (p.enum && !p.enum.includes(v)) return `"${key}" must be one of: ${p.enum.join(', ')}.`;
    if (p.min != null && v < p.min) return `"${key}" must be at least ${p.min}.`;
    if (p.max != null && v > p.max) return `"${key}" must be at most ${p.max}.`;
  }
  return null;
}

/**
 * Runs an action the model asked for: { result } for the model (an error when the arguments or the card refuse it),
 * plus `done` and `undo` when something changed.
 */
export async function runTool(name, args) {
  const tool = tools.get(name);
  if (!tool) return { result: { error: `There is no action called ${name}.` } };
  const bad = checkArgs(tool.params, args ?? {});
  if (bad) return { result: { error: bad } };
  try {
    const out = (await tool.run(clean(tool.params, args ?? {}))) ?? {};
    return { result: out.result ?? (out.error ? { error: out.error } : { ok: true }), done: out.done, undo: out.undo };
  } catch (e) {
    return { result: { error: e?.message ?? String(e) } };
  }
}

// Strings trimmed; missing optional arguments left out.
const clean = (params, args) => Object.fromEntries(Object.entries(args)
  .filter(([, v]) => v != null)
  .map(([k, v]) => [k, typeof v === 'string' && params[k]?.type === 'string' ? v.trim() : v]));

/** Finds items by words: an exact id first, else those whose text holds every word (case and Turkish İ/ı aside). */
export function findItems(items, query, text = (i) => i.text) {
  const exact = items.filter((i) => i.id === query);
  if (exact.length) return exact;
  const fold = (s) => String(s).toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i');
  const words = fold(query).split(/\s+/).filter(Boolean);
  return items.filter((i) => words.every((w) => fold(text(i)).includes(w)));
}

/** One item from `findItems`, or an error that says why not (none, or which ones match). */
export function findOne(items, query, what, text = (i) => i.text) {
  const found = findItems(items, query, text);
  if (found.length === 1) return { item: found[0] };
  if (!found.length) return { error: `No ${what} matches "${query}".` };
  return { error: `Several ${what}s match "${query}"; use the id of one.`, result: { error: `Several ${what}s match "${query}".`, matches: found.slice(0, 10).map((i) => ({ id: i.id, text: text(i) })) } };
}
