/**
 * Structure definition
 * Converted from GaiaLib/Types/StructDef.cs
 */
export interface StructDef {
  name: string;
  parts: unknown[];
  location: number;
} 

/**
 * Set on a parsed list of a delimited struct type (not enumerable) when the list stopped before its delimiter at a
 * location another reference points at: the rest of the list is then its own entry, and the ROM has no delimiter
 * between the two. The writer closes such an array with `]!`, which the rebuild writes without a delimiter.
 */
export const LIST_CUT = Symbol('listCut');

export function isListCut(arr: unknown[]): boolean {
  return (arr as unknown as { [LIST_CUT]?: boolean })[LIST_CUT] === true;
}

export function markListCut(arr: unknown[]): void {
  Object.defineProperty(arr, LIST_CUT, { value: true, enumerable: false, configurable: true });
}

/**
 * Set on a parsed list of a delimited struct type (not enumerable) when the list ended at its delimiter: where the
 * delimiter is and the list's struct type. A pointer to that location is an empty list of the same type (the tail
 * of this one), which the block reader then reads as its own entry.
 */
export const LIST_DELIMITER = Symbol('listDelimiter');

/**
 * Set on a list of plain values whose count an earlier member of its struct holds (`Byte[@1]`, not enumerable): the
 * writer puts it on one line, `[ #00, #03 ]`.
 */
export const COUNTED_VALUES = Symbol('countedValues');

export function isCountedValues(arr: unknown[]): boolean {
  return (arr as unknown as { [COUNTED_VALUES]?: boolean })[COUNTED_VALUES] === true;
}

export function markCountedValues(arr: unknown[]): void {
  Object.defineProperty(arr, COUNTED_VALUES, { value: true, enumerable: false, configurable: true });
}

export function getListDelimiter(arr: unknown[]): { location: number; type: string } | undefined {
  return (arr as unknown as { [LIST_DELIMITER]?: { location: number; type: string } })[LIST_DELIMITER];
}

export function markListDelimiter(arr: unknown[], location: number, type: string): void {
  Object.defineProperty(arr, LIST_DELIMITER, { value: { location, type }, enumerable: false, configurable: true });
}

/**
 * A struct member present only by flag bits of an earlier member of the same record: `Type?[@N & mask]`, present when
 * the value of member N (decimal, counted from 0, a `Byte` or `Word`) AND `mask` (`0x` hex or decimal) is non-zero.
 * An absent member takes no bytes and is not written.
 */
export interface OptionalMember {
  /** The member's type when it is present */
  type: string;
  /** Index of the earlier member that holds the flags */
  member: number;
  mask: number;
}

const OPTIONAL_MEMBER = /^(.+)\?\[@(\d+)\s*&\s*(0[xX][0-9A-Fa-f]+|\d+)\]$/;

/** The parts of an optional member type `Type?[@N & mask]`, or undefined for any other type */
export function parseOptionalMember(type: string): OptionalMember | undefined {
  const m = OPTIONAL_MEMBER.exec(type);
  if (!m) return undefined;
  const mask = /^0[xX]/.test(m[3]) ? parseInt(m[3].substring(2), 16) : parseInt(m[3], 10);
  return { type: m[1], member: parseInt(m[2], 10), mask };
}
