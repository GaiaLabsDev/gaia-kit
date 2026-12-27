/**
 * The built-in values of `type` in fileTypes.json: what the data of a file is. Extraction and rebuild do not read it,
 * so a change of type never changes a byte; programs that show a game (the ROM explorer, analysis) sort and show
 * files by it. Guide 10 says what each one holds.
 * Converted from GaiaLib/Enum/BinType.cs
 */
export enum BinType {
  /** Tile pixels at any depth: backgrounds, sprites, fonts, mode 7 tiles */
  Bitmap = 'Bitmap',
  /** The cells of a screen, room or world: tile maps, mode 7 maps, map streams */
  Tilemap = 'Tilemap',
  /** Metatile or block definitions: groups of tiles a map places as one */
  Tileset = 'Tileset',
  /** Colours */
  Palette = 'Palette',
  /** Samples and sound effects */
  Sound = 'Sound',
  /** Sequences and songs */
  Music = 'Music',
  /** Program and data uploads of the sound CPU (SPC700 driver) */
  SoundProgram = 'SoundProgram',
  /** A tile map dump that keeps a 4-byte header of its own (a Quintet full-screen map, such as the inventory background of IoG) */
  Meta17 = 'Meta17',
  /** Sprite frame layouts: which tiles a frame places where */
  Spritemap = 'Spritemap',
  /** Recorded controller input, one pad state per frame or per step: attract demos, replays */
  Input = 'Input',
  /** Free space or padding: bytes that nothing reads */
  Filler = 'Filler',
  /** Code and data that blocks.json describes (`isBlock`) */
  Assembly = 'Assembly',
  /** Patches (`isPatch`) */
  Patch = 'Patch',
  /** Transform files */
  Transform = 'Transform',
  /** Data whose kind is not known yet; its file's notes say what it is believed to be */
  Binary = 'Binary'
}

/** Every built-in file type, in the order of the guide. */
export const BUILT_IN_FILE_TYPES: readonly string[] = Object.values(BinType);

/**
 * One line per base type in `fileTypes` that is not built in, with the file types that use it. A warning only:
 * extraction and rebuild do not read the type.
 */
export function fileTypeWarnings(fileTypes: Record<string, { type?: string }> | undefined): string[] {
  const unknown = new Map<string, string[]>();
  for (const [name, fileType] of Object.entries(fileTypes ?? {})) {
    const type = String(fileType?.type);
    if (BUILT_IN_FILE_TYPES.includes(type)) continue;
    unknown.set(type, [...unknown.get(type) ?? [], name]);
  }
  return [...unknown].map(([type, names]) =>
    `type "${type}" of ${names.join(', ')} is not a built-in file type (${BUILT_IN_FILE_TYPES.join(', ')}); `
    + `programs show it as Binary. Bytes do not change with the type: set the one that fits (guide 10)`);
}
