import type { DbRoot } from '../../database/root';
import { expandCopParts, type CopDef } from '../../database/cop';
import { TypedNumber } from '../../types/operands';
import { Address, MemoryMapMode } from '../../types/addressing';
import type { ChunkFile } from '../../types/files';
import type { AsmBlock, Op } from '../../types/assembly';
import { AddressType } from '../../types/addressing';

/** Modes that read data through the data bank with a 2-byte address */
const DATA_MODES = new Set(['Absolute', 'AbsoluteIndexedX', 'AbsoluteIndexedY']);

/**
 * The bank a 2-byte pointer type names after `$`: `&Type$8` (the code that reads it has bank 08 fixed), `&Type$*B`
 * (that code takes the bank from the label, `#$*label`; 0B is where the original ROM has it) or `&Type$$` (the data
 * bank). undefined: no `$`, so the target is in the bank of the code.
 */
export type BankHint = { kind: 'fixed' | 'label'; bank: number } | { kind: 'data' };

export function parseBankHint(type: string): BankHint | undefined {
  const at = type.indexOf('$');
  if (at <= 0) return undefined;
  const text = type.substring(at + 1);
  if (text === '$') return { kind: 'data' };
  const match = /^(\*?)([0-9A-Fa-f]{1,2})$/.exec(text);
  if (!match) throw new Error(`Invalid bank in pointer type '${type}'`);
  return { kind: match[1] ? 'label' : 'fixed', bank: parseInt(match[2], 16) };
}

/**
 * The type of COP operand `index` (0 = first after the id). A command with `conditions` has several operand lists,
 * and a list part has as many items as the operands say: the first operand list that fits them gives the type.
 */
function copOperandType(cop: CopDef, op: Op, index: number): string | undefined {
  const values = op.operands.slice(1).map(o => o instanceof TypedNumber ? o.value : undefined);
  for (const parts of [cop.parts, ...(cop.conditions ?? []).map(condition => condition.parts)]) {
    const types = expandCopParts(parts, values);
    if (types) return types[index];
  }
  return undefined;
}

/**
 * A label operand as the writer reads it: its address-space codes (`#^`, `&`), the label without a file prefix or
 * bank-mirror suffix, and its hex offset (`+430`; undefined for another operator, such as `+M`).
 */
function parseLabelOperand(operand: unknown): { codes: string; label: string; offset: number | undefined; text: string } | undefined {
  if (typeof operand !== 'string') return undefined;
  const match = /^([@&^#$%*!<>]*)(.*)$/.exec(operand)!;
  let label = match[2].replace(/\.b[0-9A-F]{2}$/, '');
  let offset: number | undefined = 0;
  const at = label.search(/[+-]/);
  if (at > 0) {
    const digits = label.substring(at + 1);
    offset = /^[0-9A-Fa-f]+$/.test(digits) ? parseInt(digits, 16) * (label[at] === '-' ? -1 : 1) : undefined;
    label = label.substring(0, at);
  }
  const dot = label.indexOf('.');
  if (dot > 0) label = label.substring(dot + 1);
  if (!label) return undefined;
  return { codes: match[1], label: label.toUpperCase(), offset, text: match[2].toUpperCase() };
}

const hex = (bank: number): string => '$' + bank.toString(16).toUpperCase().padStart(2, '0');

/**
 * Collects the 2-byte references whose target ended up in a bank they cannot reach. Checked are JSR, JMP, branches
 * and COP operands, and, for a file that a patch freed with `?NOBANK`, every
 * other 2-byte reference between two files that shared a bank before.
 */
export class CrossBankCheck {
  public readonly errors: string[] = [];
  private readonly allowed: Set<string>;
  /** `LDA #$^X` seen, waiting for `PHA` (step 0) and `PLB` (step 1) in the same file */
  private pendingBank?: { file: string; label: string; location: number; step: number };
  /** By file: the labels whose bank the code loads into the data bank (`LDA #$^X`, `PHA`, `PLB`) */
  private readonly dataBanks = new Map<string, { label: string; location: number }[]>();
  /** 2-byte data operands (`LDA $&Y, X`), checked against the data banks of their file at the end */
  private readonly dataReads: { file: string; source: AsmBlock; op: Op; label: string; location: number }[] = [];
  private original?: Map<string, number>;
  private dataChecked = false;

  constructor(private readonly root: DbRoot) {
    this.allowed = new Set((root.config.allowCrossBank ?? []).map(label => label.toUpperCase()));
  }

  private bankOf(location: number): number {
    return Address.resolveBank(location, this.root.config.memoryMode) & 0x3F;
  }

  /** Same bank, and not from the upper half of a HiROM bank ($80+) into the lower half, which only $C0+ shows. */
  private reaches(from: number, to: number): boolean {
    if (this.bankOf(from) !== this.bankOf(to)) return false;
    if (this.root.config.memoryMode === MemoryMapMode.Lo) return true;
    return (from & 0x8000) === 0 || (to & 0x8000) !== 0 || ((this.root.config.bankMirror ?? 0) & 0x40) !== 0;
  }

  /**
   * A COP command that carries the bank of the same label in another operand (`^label` or `*label`) as its 2-byte
   * address (`&label`): the code gets both halves of one address, wherever the label is. A hex offset on either
   * (`&label+430`) counts when both places are in one bank.
   */
  private bankInSameCommand(op: Op, operandIndex: number, location: number): boolean {
    const address = parseLabelOperand(op.operands[operandIndex]);
    if (!address) return false;
    return op.operands.some((operand, index) => {
      if (index === operandIndex) return false;
      const bank = parseLabelOperand(operand);
      if (!bank || !/[\^*]/.test(bank.codes) || /[&@%!<>]/.test(bank.codes) || bank.label !== address.label) return false;
      if (bank.offset === undefined || address.offset === undefined) return bank.text === address.text;
      return this.bankOf(location + bank.offset) === this.bankOf(location + address.offset);
    });
  }

  public check(source: AsmBlock, op: Op | undefined, operandIndex: number, label: string, target: AsmBlock | undefined, location: number): void {
    if (source.label && this.allowed.has(source.label.toUpperCase())) return;
    const freed = source.file?.freedBy ?? target?.file?.freedBy;
    const isCop = op?.mnem === 'COP';
    const isBranch = op?.mode === 'PCRelative' || op?.mode === 'PCRelativeLong';
    const isCall = op?.mnem === 'JSR' || op?.mnem === 'JMP';
    if (!isCop && !isCall && !isBranch) {
      // Data and other operands: their bank is not known. What `?NOBANK` can break is a pair that shared a bank before.
      // An immediate is half of an address whose bank is loaded elsewhere (#$&label with #$*label).
      if (!freed || op?.mode === 'Immediate') return;
      const before = (file: ChunkFile | undefined): number | undefined => file?.freedBank ?? file?.bank;
      if (before(source.file) === undefined || before(source.file) !== before(target?.file)) return;
    }

    let expected = this.bankOf(source.location);
    let reason = '';
    const type = isCop && op!.copDef ? copOperandType(op!.copDef, op!, operandIndex - 1) : undefined;
    const hint = type ? parseBankHint(type) : undefined;
    if (hint?.kind === 'label') return;
    // The command has the bank of the same label as another operand: ( ^label, &label+430 )
    if (isCop && this.bankInSameCommand(op!, operandIndex, location)) return;
    if (hint?.kind === 'fixed') {
      expected = hint.bank & 0x3F;
      reason = ` (${type} of ${op!.copDef!.name})`;
      if (this.bankOf(location) === expected) return;
    } else if (hint?.kind === 'data') {
      // The data bank is not known here. It is that of the code (PHK, PLB), the default one, or one that was set for a
      // target that keeps its bank.
      if (this.reaches(source.location, location)) return;
      if (target?.file?.bank !== undefined && this.bankOf(location) === (target.file.bank & 0x3F)) return;
      expected = (this.root.config.defaultBank ?? 0x81) & 0x3F;
      reason = ` (${type} of ${op!.copDef!.name})`;
      if (this.bankOf(location) === expected) return;
    } else if (this.reaches(source.location, location)) {
      return;
    }

    const name = (block: AsmBlock | undefined, fallback: string): string =>
      block?.file && block.file.name !== block.label ? `${block.file.name}.${block.label ?? '(start)'}` : (block?.label ?? fallback);
    this.errors.push(
      `${name(source, '(start)')}: ${op ? op.mnem + ' ' : ''}&${name(target, label)} is in bank ${hex(this.bankOf(location))}, ` +
      `not in bank ${hex(expected)}${reason}${freed ? `; ${freed} removed a bank with ?NOBANK` : ''}`
    );
  }

  /** Every instruction, in order: follows `LDA #$^X`, `PHA`, `PLB`, which sets the data bank to that of X. */
  public op(block: AsmBlock, op: Op): void {
    const pending = this.pendingBank;
    this.pendingBank = undefined;
    if (!pending || pending.file !== block.file?.name) return;
    if (pending.step === 0 && op.mnem === 'PHA') this.pendingBank = { ...pending, step: 1 };
    else if (pending.step === 1 && op.mnem === 'PLB') {
      const list = this.dataBanks.get(pending.file) ?? [];
      if (!list.some(entry => entry.label === pending.label)) list.push({ label: pending.label, location: pending.location });
      this.dataBanks.set(pending.file, list);
    }
  }

  /** A label operand of an instruction, with the place of its target in this build. */
  public operand(block: AsmBlock, op: Op | undefined, label: string, location: number, type: AddressType): void {
    const file = block.file?.name;
    if (!op || file === undefined || location < 0) return;
    if (op.mnem === 'LDA' && op.mode === 'Immediate' && (type === AddressType.Bank || type === AddressType.WBank)) {
      this.pendingBank = { file, label, location, step: 0 };
    } else if (type === AddressType.Offset && DATA_MODES.has(op.mode) && op.mnem !== 'JSR' && op.mnem !== 'JMP') {
      this.dataReads.push({ file, source: block, op, label, location });
    }
  }

  /** Where a part or a file starts in the original ROM, by its name */
  private originalLocation(label: string): number | undefined {
    if (!this.original) {
      this.original = new Map();
      for (const block of this.root.blocks ?? []) for (const part of block.parts ?? []) {
        if (part.name) this.original.set(part.name.toUpperCase(), part.start);
      }
      for (const file of this.root.files ?? []) this.original.set(file.name.toUpperCase(), file.start);
    }
    return this.original.get(label.toUpperCase());
  }

  /**
   * A file that sets the data bank to that of X (`LDA #$^X`, `PHA`, `PLB`) and reads Y with a 2-byte address, where X and
   * Y shared a bank in the original ROM: they must share one in this build too. The code may read Y with another data
   * bank; core cannot tell, so it asks for the safe layout.
   */
  private checkDataBanks(): void {
    if (this.dataChecked) return;
    this.dataChecked = true;
    const seen = new Set<string>();
    for (const read of this.dataReads) {
      const banks = this.dataBanks.get(read.file);
      if (!banks || (read.source.label && this.allowed.has(read.source.label.toUpperCase()))) continue;
      const from = this.originalLocation(read.label);
      if (from === undefined) continue;
      for (const bank of banks) {
        if (bank.label.toUpperCase() === read.label.toUpperCase()) continue;
        const origin = this.originalLocation(bank.label);
        if (origin === undefined || this.bankOf(origin) !== this.bankOf(from)) continue;
        if (this.bankOf(read.location) === this.bankOf(bank.location)) continue;
        const key = `${read.file}|${read.label}|${bank.label}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const where = read.source.label ? `${read.file}.${read.source.label}` : read.file;
        this.errors.push(
          `${where}: ${read.op.mnem} &${read.label} is in bank ${hex(this.bankOf(read.location))}, but ${read.file} sets the data bank ` +
          `to that of ${bank.label} (#$^${bank.label}, PHA, PLB), now ${hex(this.bankOf(bank.location))}; both were in bank ${hex(this.bankOf(from))}`
        );
      }
    }
  }

  public throwIfAny(): void {
    this.checkDataBanks();
    if (!this.errors.length) return;
    const shown = this.errors.slice(0, 50);
    if (this.errors.length > shown.length) shown.push(`... and ${this.errors.length - shown.length} more`);
    // `errors`: every message, also those past the first 50 of the text
    throw Object.assign(new Error(
      `${this.errors.length} reference(s) to another bank with a 2-byte address:\n  ${shown.join('\n  ')}\n` +
      `Keep both files in one bank (files.json \`sameBank\`), use a 3-byte reference, or declare the bank in copdef.json (&Type$8, &Type$*8).`
    ), { errors: [...this.errors] });
  }
}
