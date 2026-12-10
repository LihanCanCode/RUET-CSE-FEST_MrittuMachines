/**
 * Owner: Member 3 (Facts).
 * Reads one field of an event by dotted path. Spec: RL 1.5 item 1.
 * Kept in its own file so lookup, built-ins and features can all use it without an import cycle.
 */
import type { BankEvent, FactValue } from '../contract/types.js';

/**
 * Dotted path into the event. Absent, null, objects and arrays -> missing (RL 1.5).
 * Only the event's own fields count: "event.constructor" or "event.customer.toString" is missing.
 */
export function readEventPath(event: BankEvent, path: string): FactValue {
  let node: unknown = event;
  for (const part of path.split('.')) {
    if (node === null || typeof node !== 'object' || Array.isArray(node)) return undefined;
    if (!Object.hasOwn(node, part)) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') return node;
  return undefined;
}
