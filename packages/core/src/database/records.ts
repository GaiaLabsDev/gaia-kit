/**
 * A record in RAM (records.json): the byte offset of each field from its start, and the RAM names (mnemonics.json) that
 * hold the address of one. Code that reads a field through X or Y while the register holds such an address (`LDX
 * formationGrid` ... `LDA $0004, X`) prints the field by name, `$R_formationCell_posX, X`, with a define of its offset.
 */
export interface DbRecord {
  /** Field name: byte offset from the start of the record */
  fields: Record<string, number>;
  /** RAM names whose 16-bit value is the address of such a record */
  pointers?: string[];
}
