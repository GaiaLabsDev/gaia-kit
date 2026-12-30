# Changelog

## 0.1.0 (2026-12-30)

- First release: the browser base of the GaiaLabs tools, taken out of the ROM explorer so that the map editor and the sprite viewer can use it too
- `openLibrary` and `Library` keep the ROMs a visitor has opened, with a file handle or a copy in the browser, under the names the explorer already uses: a ROM opened there is open in every tool on the same address
- `inspect` reads a ROM file: copier header, cartridge header, checksum, SHA-1 and CRC-32
- `serve` of `@gaialabs/library/worker` makes a worker that loads the map of a game, unpacks its files with `@gaialabs/core` and decodes them; a tool adds its own scan and jobs. `Look` asks it from the page and keeps a scan on the device, in a store that all tools share
- `buildMaps` and `bundle` of `@gaialabs/library/build` turn the game folders of gaia-games into what that worker fetches
