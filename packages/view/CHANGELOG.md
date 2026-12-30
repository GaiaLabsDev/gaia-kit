# Changelog

## 0.5.0 (2026-12-30)

- For editors of scenes: `sourceOf` names the file behind a tile, color or metatile, `setCell` and `resized` change maps and metatiles, and `Board.repaint` redraws only the cells that changed

## 0.4.0 (2026-12-30)

- `compose` makes one picture of up to five layers from the values of the PPU registers: main and sub screen, priorities, windows, color math and the fixed color
- `Board.plane`, `mapOf`, `paintMetatiles`, `paintMemory`, `paintColors` and `factsOf` give what a viewer of scenes shows
- **Changed:** `Board` takes a scene of `readScenes` of @gaialabs/core 1.5: loads count in single tiles and metatiles instead of 16 and 8, and `shifted` is in `display`. `Load` and `Scene` are now types of core

## 0.3.0 (2026-12-28)

- **Changed:** needs Node 24 or later when it runs in Node, as `@gaialabs/core` already does

## 0.2.0 (2026-12-27)

- `SoundChip` runs a game's own sound program and gives the sound as two channels at 32 kHz
- `paintTiles` takes a palette for each tile. `Board.seasoning` and `seasoned` make that rule from what the scenes of a game load
- `Board.paintDrawings` and `paintDrawing` show the figures of sprite files
- `extended` and `paintSample` play and draw samples

## 0.1.1 (2026-12-26)

- `encodePng` writes a Picture as PNG, `scaled` enlarges one. The `render` command of @gaialabs/analysis uses them

## 0.1.0 (2026-12-26)

- First release from gaia-kit
