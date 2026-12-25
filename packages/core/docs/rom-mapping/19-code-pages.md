# 19 Code pages

How to write the pages in `docs/code/` of a game. For names, notes and comments see [14](14-naming-notes-docs.md).

A page lets a reader understand how a system of the game works without reading the assembly: what it does in the game, what starts it, how its parts connect. Register tricks and single steps belong in the comments of the `.asm`.

## Which pages

- **One page per system, not per block.** Six blocks that together move the player are one page. Several small helpers without a role of their own in the game share one page.
- **Length:** 50 to 400 lines is good. Merge a shorter page into a neighbor. Split a page of more than 900 lines by system.
- **One `README.md` per folder** is the way in. Only it holds what concerns the whole bank or folder: overview, memory map, list of blocks with their pages, how the pages relate, shared RAM. Other pages link to it and do not repeat it.
- **Every page is linked:** from its `README.md`, and to at least one related page.

## What is on a page

1. Title, a link to the `README.md`, one line on what the system does in the game, and the blocks it covers.
2. **Overview**, two to four paragraphs: what it does, what starts it, what the player sees, how it connects to other systems. A state machine or a pipeline gets one Mermaid diagram here, with at most 15 nodes that carry names, not addresses.
3. **Routines**, one table with a line each.
4. A section for each routine that needs more than its line, grouped by what they do and not by address.
5. **See also.**

## Describing a routine

Answer when it runs, what the player sees, and why it is a routine of its own.

| | Example |
|---|---|
| Too thin | Spawns 4 fragments at 0°, 64°, 128° and 192° |
| Good | Runs when an upgraded Dark Friar trail hits an enemy. Spawns three fragments and turns the trail itself into the fourth, so that one hit becomes a burst in four directions |

- **Length follows complexity.** Fewer than 10 instructions: the line in the table is enough. Up to 80: two to four sentences. A state machine or a pipeline: a paragraph and its steps.
- **Variants** (north and south, left and right): describe one in full. For the others say what differs: the axis, the variable, the button. "Mirror of X" alone sends the reader away.
- **Avoid** "handles", "processes", "helper", "various checks", "updates state". Say what is blocked, which data, which conditions, which variable gets which value.
- **References** only where they tell something: callers from other systems, pairs such as save and restore, a variable that one system writes and another reads. The extract already shows the rest.
- **Assembly** only where the code itself is the explanation, such as a table of constants or a handshake. Never an excerpt that is cut off.
- **Leave out** sizes in bytes, decimal offsets next to hex ones, counts of parts, and empty sections.

## Checking a page

Work in this order. A wrong page is worse than a missing one.

1. **Facts.** Read the code of each routine first, then the text. Check names of blocks and labels against the current extract, and claims about timing, flags, formats and sizes against the instructions. A name can be wrong too: two Illusion of Gaia routines that build Mode 7 graphics were long described as 4bpp converters, because their names suggest it.
2. **Structure:** split, merge, repair links.
3. **Text:** thin descriptions, empty tables, cut-off excerpts.

Mark each claim as confirmed, inferred or open, as in [14](14-naming-notes-docs.md#documents).
