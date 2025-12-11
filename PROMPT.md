# Overview
This is a tool to help architects and interior designers create realistic seamless, tiled, textures called *tile maps*.

## Target Workflow
- Designed for mid-design visualization so architects and interior designers can quickly iterate on palettes, proportions, and layouts.
- Generates top-down, seamless texture maps that can be exported into 3D modeling workflows with minimal cleanup.

## Spec
- Web-based application that runs entirely within the browser.
- Lightweight implementation: no databases or external services, relying on browser APIs and local storage only.
- Modular, tidy architecture so new tile patterns, render modes, or controls can be added without rewrites.
- Preview canvas shows only flat, top-down views and highlights a repeat block (default 4 tiles wide × 6 tiles tall) that seamlessly tiles outward across the viewport.
- Users adjust repeat block dimensions, grout width/color/noise, RNG seed, tile variant weights, and pattern-specific parameters through simple sliders or numeric inputs.

## Input Assets
- Accept PNG tiles on transparent backgrounds; no cropping, color correction, or normal/specular maps are required.
- Expected tile sizes range roughly from 200×200 px up to about 200×800 px. The app should detect the tile extents automatically for tiling.
- Each tile map can load multiple tile variants, each with a weight slider. Seeded randomness mixes them deterministically according to the user-provided seed.
- Tile assets stay on the user's machine; we reference filenames rather than embedding image data.
- After import, each tile variant exposes both weight and rotation (0–360°) controls so users can align veining or directionality before tiling; those values persist in presets.

## Pattern Controls & Preview
- Sliders for repeat width and height define the tile block that is outlined on the canvas while the pattern repeats seamlessly beyond it.
- Grout controls include width, a simple color picker, and a noise-intensity slider to add subtle variation.
- Preview canvas renders a simple line drawing of the active pattern (plus repeat box) before any tiles are added so users can confirm layout and rotation immediately.
- Hexagonal patterns enforce equal side lengths and provide sliders for side length and XY frequency to scale tiles and create larger or smaller grout joints.
- Hexagonal patterns also expose a flat-vs-pointy orientation toggle so the pattern can rotate to match imported tile imagery without rotating the PNGs themselves.
- Every adjustment should feel immediate on a midrange MacBook using Chrome; avoid heavy processing.

## Persistence & Export
- Provide a downloadable JSON blob containing the pattern type, all control values, the RNG seed, and references to the tile filenames. On import, the UI surfaces any missing assets so users can relink them.
- Offer a downloadable seamless texture image of the repeat block at roughly 1000×2000 px (pattern-dependent). Allow reasonable width/height tweaking while keeping export performance acceptable.
- Store working settings in local storage for convenience, but long-term persistence lives in the JSON/text files that sit alongside the tile images.

## Tile Maps
Initial patterns (all fully adjustable):
- Stacked bond rectangular
- Running bond rectangular
- Hexagonal (equal side lengths with adjustable side length and XY frequency controls)

## User Story & Flow
**Story**  
As an architect refining materials mid-design, I want to drop in a few tile images, tweak grout/pattern settings, and immediately see a seamless preview so I can export both a texture map and a JSON preset that reproduces the exact look inside my 3D tools.

**Primary Flow**
1. Launch the web app (Chrome) and land on the top-down canvas with default 4×6 repeat block highlighted.
2. Choose a tile pattern (stacked, running, hex) and import one or more PNG tiles; assign weights per variant while the preview updates using the current RNG seed.
3. Adjust repeat width/height, grout width/color/noise, hex side length/frequency, and the seed via sliders/inputs until the outlined block and infinite preview look correct.
4. Toggle the repeat block bounding box or zoom to inspect grout seams and ensure performance stays smooth.
5. Export the roughly 1000×2000 px seamless texture alongside the JSON preset (containing control values, seed, pattern type, and filenames). Save both next to the tile assets.
6. Later, reopen the app and import the JSON. Relink any missing tile files when prompted, confirm the seeded layout matches, and continue iterating or export updated assets.

## JSON Schema (Draft)
Downloadable presets capture the full state needed to rebuild a tile map. Proposed structure:

```json
{
  "version": "1.0.0",             // migrate safely when schema evolves
  "pattern": "stacked-bond",      // enum: stacked-bond | running-bond | hex
  "seed": "A1B2C3",               // user-editable alphanumeric seed
  "repeatBlock": {
    "widthTiles": 4,              // integer tile count horizontally
    "heightTiles": 6              // integer tile count vertically
  },
  "exportResolution": {
    "widthPx": 1000,
    "heightPx": 2000
  },
  "grout": {
    "widthPx": 4,
    "color": "#dcd7cf",
    "noise": 0.2                  // normalized slider 0–1
  },
  "patternParams": {
    "hexSideLengthPx": 150,       // only when pattern === hex
    "xyFrequency": 1.2,           // scales grout spacing
    "hexOrientation": "pointy",   // enum: pointy | flat
    "stagger": 0.5                // only when pattern === running-bond
  },
  "tiles": [
    {
      "id": "variant-1",          // stable identifier
      "filename": "clay-tile-a.png",
      "weight": 0.5,
      "rotation": 15,             // degrees applied clockwise
      "dimensions": { "widthPx": 200, "heightPx": 300 } // optional metadata
    }
  ],
  "preview": {
    "showRepeatOutline": true,
    "zoom": 1.0
  }
}
```

Notes:
- Tiles reference filenames only; on import, missing files trigger a relink prompt.
- `patternParams` is sparse—only include keys relevant to the active pattern so the schema stays forward-compatible.
- Per-tile `rotation` (degrees) lets users align artwork consistently and is applied before tiling considers grout spacing. Hex orientation lives under `patternParams.hexOrientation`.
- Keep `seed` exact to guarantee deterministic variant placement between export/import.
- `exportResolution` persists the user’s last texture size so subsequent exports are predictable.
