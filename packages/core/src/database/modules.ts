import type { DbRecord } from './records';
import { DbAddressingMode, DbStringType, CopDef, DbConfig, DbStruct, DbBlock, DbGroup, DbTransform, DbFile, DbFileType, DbHeader } from ".";
import { PackageFileEntry } from "../static/types";
import type { MemoryMapMode } from "../types/addressing";
import type { ICompressionProvider } from "../types/compression";
import type { ViewCodec } from "../views/types";
import type { GameScenes } from "../project/scenes";

/** What a module member type knows of the place it reads or writes a value. */
export interface MemberTypeContext {
    /** ROM location of the blocks.json part (or file) that holds the value: a table's start */
    part: { location: number }
    /**
     * Extraction only: the members of the struct read before this one. A number is a plain value, `{ target }` a
     * reference (a pointer member or another module member).
     */
    members: (number | { target: number } | undefined)[]
    /** The rebuild keeps everything at its original location (`pinnedLayout`) */
    pinned: boolean
    memoryMode: MemoryMapMode
    /** The CPU address of a ROM location, as the rebuild writes a 3-byte pointer (memory map, FastROM bank, config.bankMirror) */
    address(location: number): number
    /**
     * The ROM location of a label of the map being read or built: a table's start, when the value is an offset into a
     * table that does not hold it. Extraction knows the names of names/*.json, the blocks and parts of blocks.json and
     * the files of files.json; the rebuild every label of the build. Throws for a label it does not know.
     */
    locationOf(label: string): number
}

/** Extraction: name (upper case) → ROM location of the names, parts and files a map declares (context.locationOf) */
const declaredLocations = new WeakMap<object, Map<string, number>>();
export function declaredLocation(root: { names?: Record<number, string>; overrides?: Record<number, Record<string, unknown>>; blocks: { name: string; location: number; parts: { name?: string; start: number }[] }[]; files: { name: string; start: number }[] }, label: string): number | undefined {
    let map = declaredLocations.get(root);
    if (!map) {
        map = new Map();
        const add = (name: unknown, at: number) => { if (typeof name === 'string' && name && !map!.has(name.toUpperCase())) map!.set(name.toUpperCase(), at); };
        for (const [at, name] of Object.entries(root.names ?? {})) add(name, Number(at));
        for (const [at, values] of Object.entries(root.overrides ?? {})) add(values.name, Number(at));
        for (const block of root.blocks) for (const part of block.parts) add(part.name, part.start);
        for (const block of root.blocks) add(block.name, block.location);
        for (const file of root.files) add(file.name, file.start);
        declaredLocations.set(root, map);
    }
    const dot = label.indexOf('.');
    return map.get((dot > 0 ? label.substring(dot + 1) : label).toUpperCase());
}

/**
 * A struct member type supplied by a baserom module, for values a game computes in its own way: a pointer counted in
 * half banks, an offset from a table's start, the size of the data another member points at. In asm a reference
 * through such a member is written `!label`; outside a struct member of a module type, `!` is an error.
 */
export interface DbMemberType {
    /** Bytes the value takes in the ROM */
    size: number
    /** Struct or file type of the data a reference leads to, for extraction (`Binary`) */
    target?: string
    /** Extraction: the ROM location the value refers to (written `!label`), or a plain number */
    read(rom: Uint8Array, position: number, context: MemberTypeContext): number | { target: number }
    /**
     * Rebuild: the bytes, little end first as they go in the ROM, that refer to `target` from `position`. `size` is
     * that of the file or the blocks.json part the label names, in bytes as built; undefined for another label inside
     * one, and for `!label+N`. Throws if the game cannot reach it.
     */
    write(target: { location: number; size?: number }, position: number, context: MemberTypeContext): number[]
    /**
     * Rebuild: the bytes of a plain number written in a member of this type (`#$0047`), little end first as they go in
     * the ROM. Without it a number is written little-endian, in `size` bytes.
     */
    encode?(value: number): number[]
}

export interface DbGameRomModule {
    projectFiles?: PackageFileEntry[]
    baseRomFiles?: PackageFileEntry[]
    mnemonics: Record<number, string>
    overrides: Record<number, Record<string, number>>
    rewrites: Record<string, number>
    blocks: Record<string, Record<string, Partial<DbBlock>>>
    files: Record<string, Record<string, Record<string, Partial<DbFile>>>>
    config: DbConfig
    labels: Record<number, string>
    structs: Record<string, DbStruct>
    copdef: Record<string, Partial<CopDef>>
    strings: Record<string, Partial<DbStringType>>
    transforms: Record<string, Partial<DbTransform>[]>
    addrModes: Record<string, Partial<DbAddressingMode>>
    headers: Partial<DbHeader>[]
    groups: Record<string, Partial<DbGroup>>
    fileTypes: Record<string, Partial<DbFileType>>
    names?: Record<number, string>
    types?: Record<number, string>
    comments?: Record<number, string>
    blockNotes?: Record<string, string>
    partNotes?: Record<string, string>
    /** Layouts of records in RAM (records.json), by name: see DbRecord */
    records?: Record<string, DbRecord>
    /** Struct member types of this game, by name, beside the built-in ones (`Byte`, `Word`, `Address`, ...) */
    memberTypes?: Record<string, DbMemberType>
    /** Compression codecs of this game, by name, beside the built-in ones; `compression` in config, files and file types may name them */
    compression?: Record<string, () => ICompressionProvider>
    /** View codecs of this game, by name, beside the built-in ones; `view` of files and file types may name them */
    codecs?: Record<string, ViewCodec>
    /** What the game says about its scenes, for this region: see `GameScenes` and `readScenes` */
    scenes?: GameScenes
}
