import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type MouseEvent,
} from "react";
import "./App.css";

type PatternType = "rectangular" | "hex";

type TileStatus = "ready" | "loading" | "missing";

interface TileVariant {
  id: string;
  filename: string;
  weight: number;
  rotation: number;
  width?: number;
  height?: number;
  dataUrl?: string;
  image?: HTMLImageElement;
  status: TileStatus;
  error?: string;
}

type TileOverrideMap = Record<string, string>;
const PATTERN_VALUES: PatternType[] = ["rectangular", "hex"];
const LEGACY_PATTERN_ALIASES: Record<string, PatternType> = {
  "stacked-bond": "rectangular",
  "running-bond": "rectangular",
};

const isPatternType = (value: string): value is PatternType =>
  PATTERN_VALUES.includes(value as PatternType);

const normalizePattern = (value: string): PatternType | null =>
  isPatternType(value) ? value : (LEGACY_PATTERN_ALIASES[value] ?? null);

const createOverrideKey = (pattern: PatternType, row: number, col: number) =>
  `${pattern}:${row}:${col}`;

const parseOverrideKey = (key: string) => {
  const [pattern, rowStr, colStr] = key.split(":");
  if (!pattern || !rowStr || !colStr) return null;
  const normalizedPattern = normalizePattern(pattern);
  if (!normalizedPattern) return null;
  const row = Number(rowStr);
  const col = Number(colStr);
  if (!Number.isFinite(row) || !Number.isFinite(col)) return null;
  return { pattern: normalizedPattern, row, col };
};

interface RepeatBlock {
  widthTiles: number;
  heightTiles: number;
}

interface GroutSettings {
  widthPx: number;
  heightPx?: number;
  widthInches: number;
  heightInches?: number;
  color: string;
  noise: number;
}

interface HexSettings {
  sideLengthPx: number;
  orientation: "flat" | "pointy";
}

interface RunningBondSettings {
  stagger: number;
}

interface TileSizeInches {
  width: number;
  height: number;
}

interface NormalizeTileWeightsOptions {
  pinnedTileId?: string;
}

const getTilesPerSheet = (repeatBlock: RepeatBlock) => {
  const width = Number.isFinite(repeatBlock.widthTiles)
    ? Math.max(1, Math.round(repeatBlock.widthTiles))
    : 1;
  const height = Number.isFinite(repeatBlock.heightTiles)
    ? Math.max(1, Math.round(repeatBlock.heightTiles))
    : 1;
  return width * height;
};

const clampTileWeight = (value: number, max: number) => {
  const numeric = Number.isFinite(value) ? Number(value) : 0;
  return Math.max(0, Math.min(max, Math.round(numeric)));
};

const normalizeTileWeights = (
  tiles: TileVariant[],
  targetTotal: number,
  options?: NormalizeTileWeightsOptions,
) => {
  if (!tiles.length) return tiles;
  const normalizedTotal = Math.max(0, Math.round(targetTotal));
  const sanitizedWeights = tiles.map((tile) =>
    clampTileWeight(tile.weight ?? 0, normalizedTotal),
  );
  const pinnedIndex =
    options?.pinnedTileId != null
      ? tiles.findIndex((tile) => tile.id === options.pinnedTileId)
      : -1;
  const nextWeights = rebalanceWeights(
    sanitizedWeights,
    normalizedTotal,
    pinnedIndex,
  );
  let changed = false;
  const nextTiles = tiles.map((tile, index) => {
    const nextWeight = nextWeights[index] ?? 0;
    if (tile.weight !== nextWeight) {
      changed = true;
      return { ...tile, weight: nextWeight };
    }
    return tile;
  });
  return changed ? nextTiles : tiles;
};

const rebalanceWeights = (
  weights: number[],
  targetTotal: number,
  pinnedIndex: number,
) => {
  if (!weights.length) return weights;
  if (targetTotal <= 0) return weights.map(() => 0);
  const result = weights.slice();
  const hasPinned = pinnedIndex >= 0 && pinnedIndex < result.length;
  const adjustableIndices: number[] = [];
  for (let index = 0; index < result.length; index++) {
    if (hasPinned && index === pinnedIndex) continue;
    adjustableIndices.push(index);
  }
  let pinnedWeight = 0;
  if (hasPinned) {
    pinnedWeight = Math.min(targetTotal, result[pinnedIndex]);
    result[pinnedIndex] = pinnedWeight;
  }
  if (!adjustableIndices.length) {
    if (hasPinned) {
      result[pinnedIndex] = targetTotal;
    }
    return result;
  }
  const targetForOthers = Math.max(0, targetTotal - pinnedWeight);
  if (targetForOthers === 0) {
    adjustableIndices.forEach((idx) => {
      result[idx] = 0;
    });
    return result;
  }
  const currentForOthers = adjustableIndices.reduce(
    (sum, idx) => sum + result[idx],
    0,
  );
  if (currentForOthers === 0) {
    distributeEvenly(result, adjustableIndices, targetForOthers);
    return result;
  }
  const factor = targetForOthers / currentForOthers;
  let allocated = 0;
  adjustableIndices.forEach((idx) => {
    const scaled = Math.max(0, Math.round(result[idx] * factor));
    result[idx] = scaled;
    allocated += scaled;
  });
  const diff = targetForOthers - allocated;
  if (diff !== 0) {
    adjustRemainder(result, adjustableIndices, diff, weights);
  }
  return result;
};

const distributeEvenly = (
  weights: number[],
  indices: number[],
  total: number,
) => {
  if (!indices.length) return;
  const clampedTotal = Math.max(total, 0);
  const base = Math.floor(clampedTotal / indices.length);
  let remainder = clampedTotal - base * indices.length;
  indices.forEach((idx) => {
    const extra = remainder > 0 ? 1 : 0;
    weights[idx] = base + extra;
    if (remainder > 0) remainder -= 1;
  });
};

const adjustRemainder = (
  weights: number[],
  indices: number[],
  diff: number,
  reference: number[],
) => {
  if (!diff || !indices.length) return;
  const sorted = indices.slice().sort((a, b) => {
    const refDiff = reference[b] - reference[a];
    if (refDiff !== 0) return refDiff;
    return b - a;
  });
  const direction = diff > 0 ? 1 : -1;
  let remaining = diff;
  while (remaining !== 0) {
    let moved = false;
    for (const idx of sorted) {
      if (direction < 0 && weights[idx] <= 0) continue;
      weights[idx] += direction;
      remaining -= direction;
      moved = true;
      if (remaining === 0) break;
    }
    if (!moved) break;
  }
};

type TileAssignmentGrid = Array<Array<string | null>>;

const createTileAssignments = (
  tiles: TileVariant[],
  repeatBlock: RepeatBlock,
  seed: string,
  pattern: PatternType,
): TileAssignmentGrid => {
  const rows = Math.max(
    1,
    Number.isFinite(repeatBlock.heightTiles)
      ? Math.round(repeatBlock.heightTiles)
      : 0,
  );
  const cols = Math.max(
    1,
    Number.isFinite(repeatBlock.widthTiles)
      ? Math.round(repeatBlock.widthTiles)
      : 0,
  );
  const totalCells = rows * cols;
  if (!totalCells) return [];
  const pool: string[] = [];
  for (const tile of tiles) {
    const count = clampTileWeight(tile.weight ?? 0, totalCells);
    for (let i = 0; i < count; i++) {
      pool.push(tile.id);
    }
  }
  if (!pool.length) {
    return Array.from({ length: rows }, () =>
      Array.from({ length: cols }, () => null),
    );
  }
  if (pool.length > totalCells) {
    pool.length = totalCells;
  } else if (pool.length < totalCells) {
    const filler = pool[0];
    while (pool.length < totalCells) {
      pool.push(filler);
    }
  }
  const rng = createRng(`assign-${pattern}-${seed}`);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const grid: TileAssignmentGrid = [];
  let index = 0;
  for (let row = 0; row < rows; row++) {
    const rowAssignments: Array<string | null> = [];
    for (let col = 0; col < cols; col++) {
      rowAssignments[col] = pool[index] ?? pool[0] ?? null;
      index += 1;
    }
    grid[row] = rowAssignments;
  }
  return grid;
};

interface TileResolverContext {
  assignments: TileAssignmentGrid;
  overrides: TileOverrideMap;
  tilesById: Map<string, TileVariant>;
  fallbackTile?: TileVariant;
}

const resolveTileVariant = (
  pattern: PatternType,
  canonicalRow: number,
  canonicalCol: number,
  context: TileResolverContext,
) => {
  const { assignments, overrides, tilesById, fallbackTile } = context;
  const overrideKey = createOverrideKey(pattern, canonicalRow, canonicalCol);
  const overrideId = overrides[overrideKey];
  if (overrideId) {
    const overrideTile = tilesById.get(overrideId);
    if (overrideTile && overrideTile.status === "ready" && overrideTile.image) {
      return overrideTile;
    }
  }
  const assignedId = assignments[canonicalRow]?.[canonicalCol];
  if (assignedId) {
    const assignedTile = tilesById.get(assignedId);
    if (assignedTile && assignedTile.status === "ready" && assignedTile.image) {
      return assignedTile;
    }
  }
  if (fallbackTile && fallbackTile.status === "ready" && fallbackTile.image) {
    return fallbackTile;
  }
  return null;
};
const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const HEX_SIDE_MIN_IN = 0.5;
const HEX_SIDE_MAX_IN = 24;
const TILE_INCH_MIN = 0.5;
const TILE_INCH_MAX = 60;

const STORAGE_KEY = "tiler-settings-v1";
const PACKAGE_VERSION = "tiler-package-v1";

const defaultRepeat: RepeatBlock = { widthTiles: 4, heightTiles: 6 };
const defaultTileSizeInches: TileSizeInches = { width: 6, height: 6 };
const defaultHexSideInches = 3;
const DEFAULT_PIXELS_PER_INCH = 50;
const DEFAULT_TILE_SOURCE_PX = 220;

const defaultGrout: GroutSettings = {
  widthPx: 4,
  heightPx: 4,
  widthInches: (4 / DEFAULT_TILE_SOURCE_PX) * defaultTileSizeInches.width,
  heightInches: (4 / DEFAULT_TILE_SOURCE_PX) * defaultTileSizeInches.height,
  color: "#d9d1c4",
  noise: 1,
};
const defaultHex: HexSettings = {
  sideLengthPx: 140,
  orientation: "pointy",
};
const defaultRunning: RunningBondSettings = { stagger: 0.5 };

const pxToInches = (px: number, pixelsPerInch: number) =>
  pixelsPerInch <= 0 ? 0 : px / pixelsPerInch;

const inchesToPx = (inches: number, pixelsPerInch: number) =>
  Math.max(0, inches * pixelsPerInch);

const getHorizontalGroutPx = (grout: GroutSettings) =>
  Math.max(0, grout.widthPx);

const getVerticalGroutPx = (grout: GroutSettings) =>
  Math.max(
    0,
    typeof grout.heightPx === "number" ? grout.heightPx : grout.widthPx,
  );

const formatInches = (inches: number) =>
  inches >= 10 ? inches.toFixed(1) : inches.toFixed(2);

const formatInchesForFile = (inches: number) =>
  formatInches(inches).replace(/\./g, "-");

interface PersistedState {
  pattern: PatternType;
  seed: string;
  repeatBlock: RepeatBlock;
  grout: GroutSettings;
  hex: HexSettings;
  running: RunningBondSettings;
  tileSizeInches?: TileSizeInches;
  hexSideInches?: number;
  tileOverrides?: TileOverrideMap;
  tiles: Array<{
    id: string;
    filename: string;
    weight: number;
    rotation?: number;
    dimensions?: { widthPx?: number; heightPx?: number };
    dataUrl?: string;
  }>;
}

interface ExportPackagePayload {
  version: string;
  exportedAt: string;
  state: PersistedState;
}

interface CreatePersistedStateOptions {
  includeTileData?: boolean;
}

type PersistedTileEntry = PersistedState["tiles"][number];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const extractPersistedState = (payload: unknown): PersistedState | null => {
  if (!isRecord(payload)) return null;
  if ("state" in payload) {
    const nestedState = (payload as { state?: unknown }).state;
    if (isRecord(nestedState)) {
      const version = (payload as { version?: unknown }).version;
      if (typeof version === "string" && version !== PACKAGE_VERSION) {
        console.warn(
          `Imported package version "${version}" does not match current version "${PACKAGE_VERSION}". Attempting to load anyway.`,
        );
      }
      return nestedState as unknown as PersistedState;
    }
  }
  if ("pattern" in payload && "tiles" in payload) {
    return payload as unknown as PersistedState;
  }
  return null;
};

function App() {
  const [pattern, setPattern] = useState<PatternType>("rectangular");
  const [seed, setSeed] = useState("TILER-SEED-1");
  const [repeatBlock, setRepeatBlock] = useState<RepeatBlock>(defaultRepeat);
  const [grout, setGrout] = useState<GroutSettings>(defaultGrout);
  const [hexSettings, setHexSettings] = useState<HexSettings>(defaultHex);
  const [runningSettings, setRunningSettings] =
    useState<RunningBondSettings>(defaultRunning);
  const [tiles, setTiles] = useState<TileVariant[]>([]);
  const [tileOverrides, setTileOverrides] = useState<TileOverrideMap>({});
  const [tileSizeInches, setTileSizeInches] = useState<TileSizeInches>(
    defaultTileSizeInches,
  );
  const [hexSideInches, setHexSideInches] = useState(defaultHexSideInches);
  const [isExporting, setIsExporting] = useState(false);
  const [isPackaging, setIsPackaging] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [lockGroutAxes, setLockGroutAxes] = useState(true);
  const [sidebarOffset, setSidebarOffset] = useState(0);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const showRepeatOutline = true;

  const hydrateTileFromDataUrl = useCallback(
    (tileEntry: PersistedTileEntry) => {
      if (!tileEntry.dataUrl) return;
      loadImage(tileEntry.dataUrl)
        .then((image) => {
          setTiles((current) =>
            current.map((tile) =>
              tile.id === tileEntry.id
                ? {
                    ...tile,
                    width: tileEntry.dimensions?.widthPx ?? image.width,
                    height: tileEntry.dimensions?.heightPx ?? image.height,
                    dataUrl: tileEntry.dataUrl,
                    image,
                    status: "ready",
                    error: undefined,
                  }
                : tile,
            ),
          );
        })
        .catch((error) => {
          console.error("Failed to load embedded tile", error);
          setTiles((current) =>
            current.map((tile) =>
              tile.id === tileEntry.id
                ? {
                    ...tile,
                    status: "missing",
                    error: "Embedded texture failed to load. Relink this tile.",
                  }
                : tile,
            ),
          );
        });
    },
    [],
  );

  const createPersistedState = useCallback(
    (options?: CreatePersistedStateOptions): PersistedState => {
      const includeTileData = Boolean(options?.includeTileData);
      return {
        pattern,
        seed,
        repeatBlock,
        grout,
        hex: hexSettings,
        hexSideInches,
        running: runningSettings,
        tileSizeInches,
        tileOverrides: { ...tileOverrides },
        tiles: tiles.map((tile) => ({
          id: tile.id,
          filename: tile.filename,
          weight: tile.weight,
          rotation: tile.rotation,
          dimensions:
            tile.width && tile.height
              ? { widthPx: tile.width, heightPx: tile.height }
              : undefined,
          dataUrl: includeTileData && tile.dataUrl ? tile.dataUrl : undefined,
        })),
      };
    },
    [
      grout,
      hexSettings,
      hexSideInches,
      pattern,
      repeatBlock,
      runningSettings,
      seed,
      tileOverrides,
      tileSizeInches,
      tiles,
    ],
  );

  const applyPersistedState = useCallback(
    (parsed: PersistedState) => {
      const storedRepeatBlock = parsed.repeatBlock ?? defaultRepeat;
      if (parsed.pattern) {
        const normalized = normalizePattern(parsed.pattern);
        if (normalized) setPattern(normalized);
      }
      if (parsed.seed) setSeed(parsed.seed);
      if (parsed.repeatBlock) setRepeatBlock(parsed.repeatBlock);
      if (parsed.grout) {
        setGrout((prev) => {
          const widthPx =
            typeof parsed.grout.widthPx === "number" &&
            parsed.grout.widthPx >= 0
              ? parsed.grout.widthPx
              : prev.widthPx;
          const widthInches =
            typeof parsed.grout.widthInches === "number" &&
            parsed.grout.widthInches >= 0
              ? parsed.grout.widthInches
              : pxToInches(widthPx, DEFAULT_PIXELS_PER_INCH);
          const heightPx =
            typeof parsed.grout.heightPx === "number" &&
            parsed.grout.heightPx >= 0
              ? parsed.grout.heightPx
              : widthPx;
          const heightInches =
            typeof parsed.grout.heightInches === "number" &&
            parsed.grout.heightInches >= 0
              ? parsed.grout.heightInches
              : pxToInches(heightPx, DEFAULT_PIXELS_PER_INCH);
          return {
            ...prev,
            ...parsed.grout,
            widthPx,
            widthInches,
            heightPx,
            heightInches,
            noise: 1,
          };
        });
      }
      if (parsed.hex) {
        setHexSettings((prev) => ({
          ...prev,
          ...parsed.hex,
          orientation: parsed.hex.orientation ?? prev.orientation,
        }));
      }
      if (parsed.running) {
        setRunningSettings((prev) => ({
          ...prev,
          ...parsed.running,
          stagger:
            typeof parsed.running.stagger === "number"
              ? clamp(parsed.running.stagger, 0, 1)
              : prev.stagger,
        }));
      }
      if (parsed.tileSizeInches) {
        setTileSizeInches((prev) => ({
          width:
            typeof parsed.tileSizeInches?.width === "number" &&
            parsed.tileSizeInches.width > 0
              ? parsed.tileSizeInches.width
              : prev.width,
          height:
            typeof parsed.tileSizeInches?.height === "number" &&
            parsed.tileSizeInches.height > 0
              ? parsed.tileSizeInches.height
              : prev.height,
        }));
      }
      if (
        typeof parsed.hexSideInches === "number" &&
        parsed.hexSideInches > 0
      ) {
        setHexSideInches(parsed.hexSideInches);
      } else if (parsed.hex?.sideLengthPx) {
        setHexSideInches(
          (prev) =>
            Math.max(
              HEX_SIDE_MIN_IN,
              pxToInches(parsed.hex.sideLengthPx, DEFAULT_PIXELS_PER_INCH),
            ) || prev,
        );
      }
      const preparedTiles: TileVariant[] = parsed.tiles
        ? parsed.tiles.map((tile) => ({
            id: tile.id,
            filename: tile.filename,
            weight: tile.weight ?? 1,
            rotation: tile.rotation ?? 0,
            width: tile.dimensions?.widthPx,
            height: tile.dimensions?.heightPx,
            dataUrl: tile.dataUrl,
            status: tile.dataUrl ? "loading" : "missing",
          }))
        : [];
      setTiles(
        normalizeTileWeights(
          preparedTiles,
          getTilesPerSheet(storedRepeatBlock),
        ),
      );
      if (
        parsed.tileOverrides &&
        typeof parsed.tileOverrides === "object" &&
        !Array.isArray(parsed.tileOverrides)
      ) {
        const normalizedOverrides: TileOverrideMap = {};
        for (const [key, value] of Object.entries(parsed.tileOverrides)) {
          const parsedKey = parseOverrideKey(key);
          if (!parsedKey) continue;
          const normalizedKey = createOverrideKey(
            parsedKey.pattern,
            parsedKey.row,
            parsedKey.col,
          );
          normalizedOverrides[normalizedKey] = value;
        }
        setTileOverrides(normalizedOverrides);
      } else {
        setTileOverrides({});
      }
      parsed.tiles?.forEach((tile) => {
        if (tile.dataUrl) hydrateTileFromDataUrl(tile);
      });
    },
    [
      hydrateTileFromDataUrl,
      setGrout,
      setHexSettings,
      setHexSideInches,
      setPattern,
      setRepeatBlock,
      setRunningSettings,
      setSeed,
      setTileOverrides,
      setTileSizeInches,
      setTiles,
    ],
  );

  const tilesPerSheet = useMemo(
    () => getTilesPerSheet(repeatBlock),
    [repeatBlock],
  );

  const enforceTileWeights = useCallback(
    (
      nextTiles: TileVariant[],
      options?: NormalizeTileWeightsOptions,
    ): TileVariant[] => normalizeTileWeights(nextTiles, tilesPerSheet, options),
    [tilesPerSheet],
  );

  useEffect(() => {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as PersistedState;
      applyPersistedState(parsed);
    } catch (error) {
      console.error("Failed to load stored settings", error);
    }
  }, [applyPersistedState]);

  useEffect(() => {
    setTiles((current) => enforceTileWeights(current));
  }, [enforceTileWeights]);

  useEffect(() => {
    const updateSidebarOffset = () => {
      if (typeof window === "undefined") return;
      const viewportWidth = window.innerWidth;
      if (viewportWidth <= 1024) {
        setSidebarOffset(0);
        return;
      }
      const root = document.documentElement;
      const fontSize = parseFloat(
        window.getComputedStyle(root).fontSize || "16",
      );
      const remSize = Number.isFinite(fontSize) ? fontSize : 16;
      const gapPx = 4 * remSize;
      const sidebarWidth = Math.min(
        360,
        Math.max(0, viewportWidth - gapPx * 2),
      );
      setSidebarOffset(gapPx + sidebarWidth);
    };
    updateSidebarOffset();
    window.addEventListener("resize", updateSidebarOffset);
    return () => window.removeEventListener("resize", updateSidebarOffset);
  }, []);

  useEffect(() => {
    const payload = createPersistedState();
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  }, [createPersistedState]);

  useEffect(() => {
    setTileOverrides((prev) => {
      if (!Object.keys(prev).length) return prev;
      const maxRows = Math.max(1, repeatBlock.heightTiles);
      const maxCols = Math.max(1, repeatBlock.widthTiles);
      const availableIds = new Set(tiles.map((tile) => tile.id));
      let changed = false;
      const next: TileOverrideMap = {};
      for (const [key, tileId] of Object.entries(prev)) {
        const parsed = parseOverrideKey(key);
        if (
          !parsed ||
          parsed.row < 0 ||
          parsed.col < 0 ||
          parsed.row >= maxRows ||
          parsed.col >= maxCols ||
          !availableIds.has(tileId)
        ) {
          changed = true;
          continue;
        }
        const normalizedKey = createOverrideKey(
          parsed.pattern,
          parsed.row,
          parsed.col,
        );
        if (normalizedKey !== key) changed = true;
        next[normalizedKey] = tileId;
      }
      return changed ? next : prev;
    });
  }, [repeatBlock, tiles]);

  const readyTiles = useMemo(
    () => tiles.filter((tile) => tile.status === "ready" && tile.image),
    [tiles],
  );

  const fallbackTile = readyTiles[0];

  const readyDisplayTiles = useMemo(
    () =>
      readyTiles.map((tile) => ({
        ...tile,
        rotation: tile.rotation ?? 0,
      })),
    [readyTiles],
  );

  const tilesById = useMemo(() => {
    const lookup = new Map<string, TileVariant>();
    tiles.forEach((tile) => lookup.set(tile.id, tile));
    return lookup;
  }, [tiles]);

  const hasOverrides = Object.keys(tileOverrides).length > 0;

  const tileAssignments = useMemo(
    () => createTileAssignments(tiles, repeatBlock, seed, pattern),
    [tiles, repeatBlock, seed, pattern],
  );

  const tileResolver = useMemo<TileResolverContext>(
    () => ({
      assignments: tileAssignments,
      overrides: tileOverrides,
      tilesById,
      fallbackTile,
    }),
    [tileAssignments, tileOverrides, tilesById, fallbackTile],
  );

  const tileMetrics = useMemo(() => {
    const width = readyTiles[0]?.width ?? DEFAULT_TILE_SOURCE_PX;
    const height = readyTiles[0]?.height ?? DEFAULT_TILE_SOURCE_PX;
    return { width, height };
  }, [readyTiles]);

  const sourceTileWidthPx = tileMetrics.width;
  const sourceTileHeightPx = tileMetrics.height;

  const rectTileWidthInches = Math.max(0.1, tileSizeInches.width);
  const rectTileHeightInches = Math.max(0.1, tileSizeInches.height);

  const pixelsPerInchEstimate = useMemo(() => {
    const candidates: number[] = [];
    if (rectTileWidthInches > 0 && sourceTileWidthPx > 0) {
      candidates.push(sourceTileWidthPx / rectTileWidthInches);
    }
    if (rectTileHeightInches > 0 && sourceTileHeightPx > 0) {
      candidates.push(sourceTileHeightPx / rectTileHeightInches);
    }
    if (candidates.length) {
      return (
        candidates.reduce((sum, value) => sum + value, 0) / candidates.length
      );
    }
    return DEFAULT_PIXELS_PER_INCH;
  }, [
    rectTileWidthInches,
    rectTileHeightInches,
    sourceTileWidthPx,
    sourceTileHeightPx,
  ]);

  const tileWidthPx = Math.max(1, rectTileWidthInches * pixelsPerInchEstimate);
  const tileHeightPx = Math.max(
    1,
    rectTileHeightInches * pixelsPerInchEstimate,
  );

  useEffect(() => {
    setGrout((prev) => {
      const baseWidthInches =
        typeof prev.widthInches === "number" &&
        Number.isFinite(prev.widthInches)
          ? Math.max(0, prev.widthInches)
          : Math.max(0, pxToInches(prev.widthPx, pixelsPerInchEstimate));
      const nextWidthPx = inchesToPx(baseWidthInches, pixelsPerInchEstimate);
      if (!Number.isFinite(nextWidthPx)) return prev;
      if (
        Math.abs(prev.widthPx - nextWidthPx) < 0.01 &&
        Math.abs((prev.widthInches ?? 0) - baseWidthInches) < 0.001
      ) {
        return prev;
      }
      return { ...prev, widthPx: nextWidthPx, widthInches: baseWidthInches };
    });
  }, [pixelsPerInchEstimate]);

  useEffect(() => {
    const nextSidePx = inchesToPx(hexSideInches, pixelsPerInchEstimate);
    if (!Number.isFinite(nextSidePx) || nextSidePx <= 0) return;
    setHexSettings((prev) =>
      Math.abs(prev.sideLengthPx - nextSidePx) < 0.1
        ? prev
        : { ...prev, sideLengthPx: nextSidePx },
    );
  }, [hexSideInches, pixelsPerInchEstimate]);

  const groutWidthPxX = getHorizontalGroutPx(grout);
  const groutWidthPxY = getVerticalGroutPx(grout);
  const normalizedGroutWidthInchesX =
    typeof grout.widthInches === "number" && Number.isFinite(grout.widthInches)
      ? Math.max(0, grout.widthInches)
      : Math.max(0, pxToInches(groutWidthPxX, pixelsPerInchEstimate));
  const normalizedGroutWidthInchesY =
    typeof grout.heightInches === "number" &&
    Number.isFinite(grout.heightInches)
      ? Math.max(0, grout.heightInches)
      : Math.max(0, pxToInches(groutWidthPxY, pixelsPerInchEstimate));
  const groutWidthInchesX = normalizedGroutWidthInchesX;
  const groutWidthInchesY = normalizedGroutWidthInchesY;
  const displayGroutWidthInchesX = Number.isFinite(groutWidthInchesX)
    ? Number(groutWidthInchesX.toFixed(3))
    : "";
  const displayGroutWidthInchesY = Number.isFinite(groutWidthInchesY)
    ? Number(groutWidthInchesY.toFixed(3))
    : "";

  const hexWidthInches =
    hexSettings.orientation === "pointy"
      ? Math.sqrt(3) * hexSideInches
      : 2 * hexSideInches;
  const hexHeightInches =
    hexSettings.orientation === "pointy"
      ? 2 * hexSideInches
      : Math.sqrt(3) * hexSideInches;
  const hexSpacingXBaseInches =
    hexSettings.orientation === "pointy"
      ? hexWidthInches
      : (3 / 2) * hexSideInches;
  const hexSpacingYBaseInches =
    hexSettings.orientation === "pointy"
      ? (3 / 2) * hexSideInches
      : hexHeightInches;
  const hexSpacingXInches = hexSpacingXBaseInches + groutWidthInchesX;
  const hexSpacingYInches = hexSpacingYBaseInches + groutWidthInchesY;

  const displayTileWidthInches =
    pattern === "hex" ? hexWidthInches : rectTileWidthInches;
  const displayTileHeightInches =
    pattern === "hex" ? hexHeightInches : rectTileHeightInches;
  const runningStaggerPercent = Math.round(
    clamp(runningSettings.stagger, 0, 1) * 100,
  );

  const repeatSizeInches = useMemo(() => {
    const tilesWide = Math.max(1, repeatBlock.widthTiles);
    const tilesTall = Math.max(1, repeatBlock.heightTiles);
    if (pattern === "hex") {
      return {
        width: tilesWide * hexSpacingXInches,
        height: tilesTall * hexSpacingYInches,
      };
    }
    const cellWidthInches = rectTileWidthInches + groutWidthInchesX;
    const cellHeightInches = rectTileHeightInches + groutWidthInchesY;
    return {
      width: tilesWide * cellWidthInches,
      height: tilesTall * cellHeightInches,
    };
  }, [
    pattern,
    repeatBlock.widthTiles,
    repeatBlock.heightTiles,
    hexSpacingXInches,
    hexSpacingYInches,
    rectTileWidthInches,
    rectTileHeightInches,
    groutWidthInchesX,
    groutWidthInchesY,
  ]);

  const updateTileInches = (axis: keyof TileSizeInches, value: number) => {
    if (!Number.isFinite(value)) return;
    const next = clamp(value, TILE_INCH_MIN, TILE_INCH_MAX);
    setTileSizeInches((prev) => {
      if (Math.abs(prev[axis] - next) < 0.001) return prev;
      return { ...prev, [axis]: next };
    });
  };

  const updateGroutWidthInches = (
    axis: "horizontal" | "vertical",
    value: number,
  ) => {
    if (!Number.isFinite(value) || value < 0) return;
    const inches = Math.max(0, value);
    const nextPx = inchesToPx(inches, pixelsPerInchEstimate);
    setGrout((prev) => {
      const next = { ...prev };
      let changed = false;
      const applyHorizontal = axis === "horizontal" || lockGroutAxes;
      const applyVertical = axis === "vertical" || lockGroutAxes;
      if (applyHorizontal) {
        const prevWidthInches =
          typeof prev.widthInches === "number"
            ? prev.widthInches
            : pxToInches(prev.widthPx, pixelsPerInchEstimate);
        if (
          Math.abs(prev.widthPx - nextPx) >= 0.01 ||
          Math.abs(prevWidthInches - inches) >= 0.001
        ) {
          next.widthPx = nextPx;
          next.widthInches = inches;
          changed = true;
        }
      }
      const prevHeightPx =
        typeof prev.heightPx === "number" ? prev.heightPx : prev.widthPx;
      const prevHeightInches =
        typeof prev.heightInches === "number"
          ? prev.heightInches
          : pxToInches(prevHeightPx, pixelsPerInchEstimate);
      if (applyVertical) {
        if (
          Math.abs(prevHeightPx - nextPx) >= 0.01 ||
          Math.abs(prevHeightInches - inches) >= 0.001
        ) {
          next.heightPx = nextPx;
          next.heightInches = inches;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  };

  const updateHexSideFromWidth = (nextWidthInches: number) => {
    if (!Number.isFinite(nextWidthInches) || nextWidthInches <= 0) return;
    const widthFactor = hexSettings.orientation === "pointy" ? Math.sqrt(3) : 2;
    const nextSide = clamp(
      nextWidthInches / widthFactor,
      HEX_SIDE_MIN_IN,
      HEX_SIDE_MAX_IN,
    );
    setHexSideInches(nextSide);
  };

  useEffect(() => {
    if (!lockGroutAxes) return;
    setGrout((prev) => {
      const prevWidthInches =
        typeof prev.widthInches === "number"
          ? prev.widthInches
          : pxToInches(prev.widthPx, pixelsPerInchEstimate);
      const prevHeightPx =
        typeof prev.heightPx === "number" ? prev.heightPx : prev.widthPx;
      const prevHeightInches =
        typeof prev.heightInches === "number"
          ? prev.heightInches
          : pxToInches(prevHeightPx, pixelsPerInchEstimate);
      if (
        Math.abs(prevHeightPx - prev.widthPx) < 0.01 &&
        Math.abs(prevHeightInches - prevWidthInches) < 0.001
      ) {
        return prev;
      }
      return {
        ...prev,
        heightPx: prev.widthPx,
        heightInches: prevWidthInches,
      };
    });
  }, [lockGroutAxes, pixelsPerInchEstimate]);

  const updateHexSideFromHeight = (nextHeightInches: number) => {
    if (!Number.isFinite(nextHeightInches) || nextHeightInches <= 0) return;
    const heightFactor =
      hexSettings.orientation === "pointy" ? 2 : Math.sqrt(3);
    const nextSide = clamp(
      nextHeightInches / heightFactor,
      HEX_SIDE_MIN_IN,
      HEX_SIDE_MAX_IN,
    );
    setHexSideInches(nextSide);
  };

  const updateRectangularStagger = (nextFraction: number) => {
    if (!Number.isFinite(nextFraction)) return;
    const clamped = clamp(nextFraction, 0, 1);
    setRunningSettings((prev) =>
      Math.abs(prev.stagger - clamped) < 0.001
        ? prev
        : { ...prev, stagger: clamped },
    );
  };

  const handleTileFiles = (files: FileList | null) => {
    if (!files?.length) return;
    Array.from(files).forEach((file) => {
      const id = createId();
      const placeholder: TileVariant = {
        id,
        filename: file.name,
        weight: 1,
        rotation: 0,
        status: "loading",
      };
      setTiles((current) => enforceTileWeights([...current, placeholder]));
      loadTileVariant(file, id);
    });
  };

  const handleRelink = (tileId: string, file: File) => {
    setTiles((current) =>
      current.map((tile) =>
        tile.id === tileId
          ? {
              ...tile,
              filename: file.name,
              status: "loading",
              error: undefined,
            }
          : tile,
      ),
    );
    loadTileVariant(file, tileId);
  };

  const loadTileVariant = (file: File, tileId: string) => {
    prepareTileVariant(file)
      .then((prepared) => {
        setTiles((current) =>
          current.map((tile) =>
            tile.id === tileId
              ? {
                  ...tile,
                  filename: file.name,
                  width: prepared.width,
                  height: prepared.height,
                  dataUrl: prepared.dataUrl,
                  image: prepared.image,
                  status: "ready",
                }
              : tile,
          ),
        );
      })
      .catch((error) => {
        console.error("Tile load failed", error);
        setTiles((current) =>
          current.map((tile) =>
            tile.id === tileId
              ? {
                  ...tile,
                  status: "missing",
                  error: "Unable to read file. Please try again.",
                }
              : tile,
          ),
        );
      });
  };

  const updateTileWeight = (tileId: string, nextWeight: number) => {
    setTiles((current) => {
      const updated = current.map((tile) =>
        tile.id === tileId ? { ...tile, weight: nextWeight } : tile,
      );
      return enforceTileWeights(updated, { pinnedTileId: tileId });
    });
  };

  const removeTile = (tileId: string) => {
    setTiles((current) =>
      enforceTileWeights(current.filter((tile) => tile.id !== tileId)),
    );
  };

  const cycleTileOverride = (overrideKey: string) => {
    if (readyDisplayTiles.length <= 1) return;
    setTileOverrides((prev) => {
      const currentId = prev[overrideKey];
      const currentIndex = currentId
        ? readyDisplayTiles.findIndex((tile) => tile.id === currentId)
        : -1;
      const nextIndex = (currentIndex + 1) % readyDisplayTiles.length;
      const nextTile = readyDisplayTiles[nextIndex];
      if (!nextTile) return prev;
      if (prev[overrideKey] === nextTile.id) return prev;
      return {
        ...prev,
        [overrideKey]: nextTile.id,
      };
    });
  };

  const resetTileOverrides = useCallback(() => {
    setTileOverrides((prev) => (Object.keys(prev).length ? {} : prev));
  }, []);

  const clearAllMaterials = useCallback(() => {
    setTiles([]);
    setTileOverrides({});
  }, []);

  const exportTexture = async () => {
    if (!readyDisplayTiles.length) return;
    setIsExporting(true);
    try {
      const repeatSize = getRepeatDimensions({
        pattern,
        repeatBlock,
        grout,
        hexSettings,
        tileWidth: tileMetrics.width,
        tileHeight: tileMetrics.height,
      });
      const shortSide = Math.max(
        1,
        Math.min(repeatSize.width, repeatSize.height),
      );
      const scale = 1000 / shortSide;
      const scaledWidth = Math.round(repeatSize.width * scale);
      const scaledHeight = Math.round(repeatSize.height * scale);
      const scaledGrout: GroutSettings = {
        ...grout,
        widthPx: groutWidthPxX * scale,
        heightPx: groutWidthPxY * scale,
      };
      const scaledHexSettings: HexSettings = {
        ...hexSettings,
        sideLengthPx: hexSettings.sideLengthPx * scale,
      };
      const repeatSizeInchesExport = repeatSizeInches;
      const repeatSizeSlug = `${formatInchesForFile(
        repeatSizeInchesExport.width,
      )}x${formatInchesForFile(repeatSizeInchesExport.height)}in`;
      const canvas = document.createElement("canvas");
      canvas.width = scaledWidth;
      canvas.height = scaledHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Unable to create canvas context");
      drawPattern(ctx, scaledWidth, scaledHeight, {
        pattern,
        repeatBlock,
        grout: scaledGrout,
        hexSettings: scaledHexSettings,
        runningSettings,
        readyTiles: readyDisplayTiles,
        tileResolver,
        showRepeatOutline: false,
        tileWidth: tileWidthPx * scale,
        tileHeight: tileHeightPx * scale,
        viewportOffsetX: 0,
        zoom: 1,
      });
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      if (!blob) throw new Error("Unable to export image");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `tile-map-${pattern}-${repeatSizeSlug}.png`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error("Export failed", error);
      alert("Failed to export texture. Check console for details.");
    } finally {
      setIsExporting(false);
    }
  };

  const exportPackage = async () => {
    if (!readyDisplayTiles.length) return;
    const incompleteTile = tiles.find(
      (tile) => tile.status !== "ready" || !tile.dataUrl,
    );
    if (incompleteTile) {
      alert(
        `All materials must be ready before saving a package. Please relink or remove "${incompleteTile.filename}".`,
      );
      return;
    }
    setIsPackaging(true);
    try {
      const payload: ExportPackagePayload = {
        version: PACKAGE_VERSION,
        exportedAt: new Date().toISOString(),
        state: createPersistedState({ includeTileData: true }),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: "application/json",
      });
      const repeatSizeSlug = `${formatInchesForFile(
        repeatSizeInches.width,
      )}x${formatInchesForFile(repeatSizeInches.height)}in`;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `tile-map-package-${pattern}-${repeatSizeSlug}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error("Package export failed", error);
      alert("Failed to save package. Check console for details.");
    } finally {
      setIsPackaging(false);
    }
  };

  const handleTriggerImport = () => {
    if (isImporting) return;
    importInputRef.current?.click();
  };

  const handleImportPackage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      event.target.value = "";
      return;
    }
    setIsImporting(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const state = extractPersistedState(parsed);
      if (!state) throw new Error("Invalid save file");
      applyPersistedState(state);
    } catch (error) {
      console.error("Import failed", error);
      alert("Failed to import package. Check console for details.");
    } finally {
      setIsImporting(false);
      event.target.value = "";
    }
  };

  return (
    <div className="app-shell">
      <aside className="controls-panel">
        <div className="controls-scroll">
          <section className="panel header-panel">
            <div className="panel-title-row">
              <h1>TMP</h1>
              <div>
                <input
                  ref={importInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={handleImportPackage}
                  style={{ display: "none" }}
                />
                <button
                  type="button"
                  className="icon-button"
                  title="Import package"
                  aria-label="Import package"
                  onClick={handleTriggerImport}
                  disabled={isImporting}
                >
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                    aria-hidden="true"
                  >
                    <path
                      d="M12 5v11"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                    <path
                      d="m7 10 5-5 5 5"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M5 19h14"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                  </svg>
                  <span className="sr-only">Import package</span>
                </button>
              </div>
            </div>
          </section>
          <section className="panel pattern-section">
            <h2>Pattern</h2>
            <label className="field">
              <span>Layout</span>
              <select
                value={pattern}
                onChange={(event) =>
                  setPattern(event.target.value as PatternType)
                }
              >
                <option value="rectangular">Rectangular</option>
                <option value="hex">Hexagonal</option>
              </select>
            </label>
            <div className="field-row">
              <label className="field compact">
                <span>Rows</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={repeatBlock.heightTiles}
                  onChange={(event) =>
                    setRepeatBlock((prev) => ({
                      ...prev,
                      heightTiles: Number(event.target.value),
                    }))
                  }
                />
              </label>
              <label className="field compact">
                <span>Columns</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={repeatBlock.widthTiles}
                  onChange={(event) =>
                    setRepeatBlock((prev) => ({
                      ...prev,
                      widthTiles: Number(event.target.value),
                    }))
                  }
                />
              </label>
            </div>
            <p className="sheet-size">
              Sheet {formatInches(repeatSizeInches.width)} in ×{" "}
              {formatInches(repeatSizeInches.height)} in
            </p>
          </section>
          <section className="panel material-section">
            <div className="panel-title-row">
              <h2>Material</h2>
              <button
                type="button"
                className="icon-button reset-overrides"
                title="Reset overrides"
                aria-label="Reset overrides"
                onClick={resetTileOverrides}
                disabled={!hasOverrides}
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  aria-hidden="true"
                >
                  <path
                    d="M10 4a8 8 0 1 1-5.657 13.657"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                  <path
                    d="M9 1v4H5"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span className="sr-only">Reset overrides</span>
              </button>
            </div>
            <div className="upload">
              <input
                id="materials-upload"
                type="file"
                accept="image/png"
                multiple
                onChange={(event) => {
                  handleTileFiles(event.target.files);
                  event.target.value = "";
                }}
              />
              <label htmlFor="materials-upload" className="button">
                Add materials
              </label>
              <button
                type="button"
                className="icon-button clear-materials-button"
                aria-label="Remove all materials"
                title="Remove all materials"
                onClick={clearAllMaterials}
                disabled={!tiles.length}
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
            <div className="field-grid">
              <label className="field">
                <span>Width (inches)</span>
                <input
                  type="number"
                  min={TILE_INCH_MIN}
                  max={TILE_INCH_MAX}
                  step={0.1}
                  value={
                    Number.isFinite(displayTileWidthInches)
                      ? displayTileWidthInches
                      : ""
                  }
                  onChange={(event) =>
                    pattern === "hex"
                      ? updateHexSideFromWidth(Number(event.target.value))
                      : updateTileInches("width", Number(event.target.value))
                  }
                />
              </label>
              <label className="field">
                <span>Height (inches)</span>
                <input
                  type="number"
                  min={TILE_INCH_MIN}
                  max={TILE_INCH_MAX}
                  step={0.1}
                  value={
                    Number.isFinite(displayTileHeightInches)
                      ? displayTileHeightInches
                      : ""
                  }
                  onChange={(event) =>
                    pattern === "hex"
                      ? updateHexSideFromHeight(Number(event.target.value))
                      : updateTileInches("height", Number(event.target.value))
                  }
                />
              </label>
            </div>
            {pattern === "rectangular" && (
              <label className="field">
                <span>Row offset ({runningStaggerPercent}% of tile width)</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={runningStaggerPercent}
                  onChange={(event) =>
                    updateRectangularStagger(Number(event.target.value) / 100)
                  }
                />
              </label>
            )}
            {!tiles.length && (
              <p className="empty">
                No materials yet. Import PNGs with transparent backgrounds.
              </p>
            )}
            <div className="tile-list">
              {tiles.map((tile) => (
                <article key={tile.id} className="tile-card">
                  <div className="tile-thumbnail">
                    {tile.status === "ready" && tile.dataUrl ? (
                      <img src={tile.dataUrl} alt="tile preview" />
                    ) : (
                      <div className="tile-placeholder">
                        <span>
                          {tile.status === "loading"
                            ? "Loading…"
                            : tile.error || "Missing preview"}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="tile-content">
                    <div className="tile-info">
                      <strong>{tile.filename}</strong>
                      <button onClick={() => removeTile(tile.id)}>
                        Remove
                      </button>
                    </div>
                    <label className="field tile-weight">
                      <span>
                        Weight ({tile.weight}:{tilesPerSheet})
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={tilesPerSheet}
                        step={1}
                        value={tile.weight}
                        onChange={(event) =>
                          updateTileWeight(tile.id, Number(event.target.value))
                        }
                      />
                    </label>
                    {tile.status === "missing" && (
                      <div className="tile-relink">
                        <p>
                          {tile.error ||
                            "Missing asset. Relink this file to preview."}
                        </p>
                        <label className="button ghost">
                          Relink
                          <input
                            type="file"
                            accept="image/png"
                            onChange={(event) => {
                              const file = event.target.files?.[0];
                              if (file) handleRelink(tile.id, file);
                              event.target.value = "";
                            }}
                          />
                        </label>
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </section>
          <section className="panel joints-section">
            <h2>Joints</h2>
            <label className="field">
              <span>Mortar color</span>
              <input
                type="color"
                value={grout.color}
                onChange={(event) =>
                  setGrout((prev) => ({ ...prev, color: event.target.value }))
                }
              />
            </label>
            <div className="field-grid spacing-grid">
              <label className="field">
                <span>Horizontal</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={displayGroutWidthInchesX}
                  onChange={(event) =>
                    updateGroutWidthInches(
                      "horizontal",
                      Number(event.target.value),
                    )
                  }
                />
              </label>
              <div className="lock-cell">
                <button
                  className={`lock-button${lockGroutAxes ? " active" : ""}`}
                  type="button"
                  aria-pressed={lockGroutAxes}
                  onClick={() => setLockGroutAxes((prev) => !prev)}
                >
                  <span aria-hidden="true" className="lock-icon">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                      <path
                        d="M7 11V8a5 5 0 0 1 10 0v3"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                      />
                      <rect
                        x="5"
                        y="11"
                        width="14"
                        height="9"
                        rx="2"
                        stroke="currentColor"
                        strokeWidth="2"
                      />
                    </svg>
                  </span>
                  <span className="sr-only">
                    {lockGroutAxes ? "Unlock spacing" : "Lock spacing"}
                  </span>
                </button>
              </div>
              <label className="field">
                <span>Vertical</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={displayGroutWidthInchesY}
                  disabled={lockGroutAxes}
                  onChange={(event) =>
                    updateGroutWidthInches(
                      "vertical",
                      Number(event.target.value),
                    )
                  }
                />
              </label>
            </div>
          </section>
        </div>
        <div className="controls-footer">
          <div className="footer-actions">
            <button
              type="button"
              className="button primary"
              disabled={!readyDisplayTiles.length || isExporting}
              onClick={exportTexture}
            >
              {isExporting ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              className="button ghost"
              disabled={!readyDisplayTiles.length || isPackaging || isExporting}
              onClick={exportPackage}
            >
              {isPackaging ? "Packaging…" : "Save package"}
            </button>
          </div>
        </div>
      </aside>
      <main className="preview-panel">
        <PreviewCanvas
          tiles={readyDisplayTiles}
          tileResolver={tileResolver}
          pattern={pattern}
          repeatBlock={repeatBlock}
          grout={grout}
          hexSettings={hexSettings}
          runningSettings={runningSettings}
          tileWidth={tileWidthPx}
          tileHeight={tileHeightPx}
          showRepeatOutline={showRepeatOutline}
          viewportOffsetX={sidebarOffset > 0 ? sidebarOffset / 2 : 0}
          onTileOverride={cycleTileOverride}
        />
      </main>
    </div>
  );
}

interface PreviewCanvasProps {
  tiles: TileVariant[];
  tileResolver: TileResolverContext;
  pattern: PatternType;
  repeatBlock: RepeatBlock;
  grout: GroutSettings;
  hexSettings: HexSettings;
  runningSettings: RunningBondSettings;
  tileWidth: number;
  tileHeight: number;
  showRepeatOutline: boolean;
  viewportOffsetX: number;
  onTileOverride: (key: string) => void;
}

const PreviewCanvas = ({
  tiles,
  tileResolver,
  pattern,
  repeatBlock,
  grout,
  hexSettings,
  runningSettings,
  tileWidth,
  tileHeight,
  showRepeatOutline,
  viewportOffsetX,
  onTileOverride,
}: PreviewCanvasProps) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 640, height: 640 });
  const viewportWidth = Math.max(200, size.width);
  const viewportHeight = Math.max(200, size.height);
  const effectiveViewportWidth = Math.max(
    200,
    viewportWidth - viewportOffsetX * 2,
  );
  const zoom = useMemo(
    () =>
      computeAutoZoom({
        viewportWidth: effectiveViewportWidth,
        viewportHeight,
        pattern,
        repeatBlock,
        grout,
        hexSettings,
        tileWidth,
        tileHeight,
      }),
    [
      effectiveViewportWidth,
      viewportHeight,
      pattern,
      repeatBlock,
      grout,
      hexSettings,
      tileWidth,
      tileHeight,
    ],
  );
  const groutWidthPxX = getHorizontalGroutPx(grout);
  const groutWidthPxY = getVerticalGroutPx(grout);
  const logicalViewportOffsetX =
    zoom !== 0 ? viewportOffsetX / zoom : viewportOffsetX;

  useEffect(() => {
    if (!wrapperRef.current) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      setSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      });
    });
    observer.observe(wrapperRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const width = viewportWidth;
    const height = viewportHeight;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.save();
    const scaledWidth = width / zoom;
    const scaledHeight = height / zoom;
    ctx.scale(dpr * zoom, dpr * zoom);
    drawPattern(ctx, scaledWidth, scaledHeight, {
      readyTiles: tiles,
      tileResolver,
      pattern,
      repeatBlock,
      grout,
      hexSettings,
      runningSettings,
      showRepeatOutline,
      tileWidth,
      tileHeight,
      viewportOffsetX: logicalViewportOffsetX,
      zoom,
    });
    ctx.restore();
  }, [
    viewportWidth,
    viewportHeight,
    tiles,
    tileResolver,
    pattern,
    repeatBlock,
    grout,
    hexSettings,
    runningSettings,
    showRepeatOutline,
    tileWidth,
    tileHeight,
    zoom,
    logicalViewportOffsetX,
  ]);

  const handleCanvasClick = useCallback(
    (event: MouseEvent<HTMLCanvasElement>) => {
      if (tiles.length <= 1) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const offsetX = (event.clientX - rect.left) / zoom;
      const offsetY = (event.clientY - rect.top) / zoom;
      const scaledWidth = viewportWidth / zoom;
      const scaledHeight = viewportHeight / zoom;
      const target =
        pattern === "hex"
          ? findHexCellAtPoint(
              offsetX,
              offsetY,
              scaledWidth,
              scaledHeight,
              repeatBlock,
              hexSettings,
              groutWidthPxX,
              groutWidthPxY,
              logicalViewportOffsetX,
            )
          : findRectCellAtPoint(
              offsetX,
              offsetY,
              scaledWidth,
              scaledHeight,
              repeatBlock,
              tileWidth,
              tileHeight,
              groutWidthPxX,
              groutWidthPxY,
              logicalViewportOffsetX,
            );
      if (!target) return;
      onTileOverride(
        createOverrideKey(pattern, target.canonicalRow, target.canonicalCol),
      );
    },
    [
      tiles.length,
      zoom,
      pattern,
      viewportWidth,
      viewportHeight,
      repeatBlock,
      hexSettings,
      groutWidthPxX,
      groutWidthPxY,
      tileWidth,
      tileHeight,
      logicalViewportOffsetX,
      onTileOverride,
    ],
  );

  return (
    <div className="preview-wrapper" ref={wrapperRef}>
      <canvas
        ref={canvasRef}
        className="preview-canvas"
        style={{ cursor: tiles.length > 1 ? "pointer" : "default" }}
        onClick={handleCanvasClick}
      />
      {!tiles.length && <div className="preview-placeholder"></div>}
    </div>
  );
};

interface GridCellCoordinate {
  row: number;
  col: number;
  canonicalRow: number;
  canonicalCol: number;
}

const findRectCellAtPoint = (
  x: number,
  y: number,
  viewportWidth: number,
  viewportHeight: number,
  repeatBlock: RepeatBlock,
  tileWidth: number,
  tileHeight: number,
  groutWidthX: number,
  groutWidthY: number,
  viewportOffsetX = 0,
): GridCellCoordinate | null => {
  if (!repeatBlock.widthTiles || !repeatBlock.heightTiles) return null;
  const spacingX = tileWidth + groutWidthX;
  const spacingY = tileHeight + groutWidthY;
  const blockWidthPx = repeatBlock.widthTiles * spacingX;
  const blockHeightPx = repeatBlock.heightTiles * spacingY;
  const originX = (viewportWidth - blockWidthPx) / 2 + viewportOffsetX;
  const originY = (viewportHeight - blockHeightPx) / 2;
  const localX = x - originX;
  const localY = y - originY;
  const bufferTiles = 1;
  if (
    localX < -bufferTiles * spacingX ||
    localY < -bufferTiles * spacingY ||
    localX > blockWidthPx + bufferTiles * spacingX ||
    localY > blockHeightPx + bufferTiles * spacingY
  ) {
    return null;
  }
  const col = Math.floor(localX / spacingX);
  const row = Math.floor(localY / spacingY);
  const withinTileX = localX - col * spacingX;
  const withinTileY = localY - row * spacingY;
  if (withinTileX < 0 || withinTileY < 0) return null;
  if (withinTileX > tileWidth || withinTileY > tileHeight) return null;
  const canonicalRow =
    repeatBlock.heightTiles > 0 ? wrapIndex(row, repeatBlock.heightTiles) : row;
  const canonicalCol =
    repeatBlock.widthTiles > 0 ? wrapIndex(col, repeatBlock.widthTiles) : col;
  if (
    canonicalRow < 0 ||
    canonicalCol < 0 ||
    canonicalRow >= repeatBlock.heightTiles ||
    canonicalCol >= repeatBlock.widthTiles
  ) {
    return null;
  }
  return { row, col, canonicalRow, canonicalCol };
};

const findHexCellAtPoint = (
  x: number,
  y: number,
  viewportWidth: number,
  viewportHeight: number,
  repeatBlock: RepeatBlock,
  hexSettings: HexSettings,
  groutWidthX: number,
  groutWidthY: number,
  viewportOffsetX = 0,
): GridCellCoordinate | null => {
  if (!repeatBlock.widthTiles || !repeatBlock.heightTiles) return null;
  const geometry = getHexGeometry(hexSettings, groutWidthX, groutWidthY);
  const rows = Math.max(1, repeatBlock.heightTiles);
  const cols = Math.max(1, repeatBlock.widthTiles);
  const totalWidth = cols * geometry.spacingX;
  const totalHeight = rows * geometry.spacingY;
  const originX =
    viewportWidth / 2 -
    totalWidth / 2 +
    geometry.tileWidth / 2 +
    viewportOffsetX;
  const originY =
    viewportHeight / 2 - totalHeight / 2 + geometry.tileHeight / 2;
  const innerSide = Math.max(6, hexSettings.sideLengthPx);
  const extraCols = Math.ceil(viewportWidth / geometry.spacingX) + 1;
  const extraRows = Math.ceil(viewportHeight / geometry.spacingY) + 1;

  for (let row = -extraRows; row <= rows + extraRows; row++) {
    const offsetX =
      geometry.rowOffsetX && Math.abs(row % 2) === 1 ? geometry.rowOffsetX : 0;
    const baseY = originY + row * geometry.spacingY;
    for (let col = -extraCols; col <= cols + extraCols; col++) {
      const offsetY =
        geometry.colOffsetY && Math.abs(col % 2) === 1
          ? geometry.colOffsetY
          : 0;
      const centerX = originX + col * geometry.spacingX + offsetX;
      const centerY = baseY + offsetY;
      const polygon = getHexPoints(
        centerX,
        centerY,
        innerSide,
        geometry.orientation,
      );
      if (isPointInPolygon(x, y, polygon)) {
        const canonicalRow = rows > 0 ? wrapIndex(row, rows) : row;
        const canonicalCol = cols > 0 ? wrapIndex(col, cols) : col;
        return { row, col, canonicalRow, canonicalCol };
      }
    }
  }
  return null;
};

const isPointInPolygon = (
  px: number,
  py: number,
  polygon: Array<[number, number]>,
) => {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
};

interface DrawOptions {
  readyTiles: TileVariant[];
  tileResolver: TileResolverContext;
  pattern: PatternType;
  repeatBlock: RepeatBlock;
  grout: GroutSettings;
  hexSettings: HexSettings;
  runningSettings: RunningBondSettings;
  showRepeatOutline: boolean;
  tileWidth?: number;
  tileHeight?: number;
  viewportOffsetX: number;
  zoom?: number;
}

const drawPattern = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  options: DrawOptions,
) => {
  const {
    readyTiles,
    tileResolver,
    pattern,
    repeatBlock,
    grout,
    hexSettings,
    runningSettings,
    showRepeatOutline,
    tileWidth = 220,
    tileHeight = 220,
    viewportOffsetX,
    zoom = 1,
  } = options;

  drawGroutBackground(ctx, width, height, grout.color, grout.noise);

  if (!readyTiles.length) {
    if (pattern === "hex") {
      drawHexGuides(ctx, width, height, {
        repeatBlock,
        grout,
        hexSettings,
        viewportOffsetX,
      });
    } else {
      drawRectGuides(ctx, width, height, {
        repeatBlock,
        grout,
        runningSettings,
        pattern,
        tileWidth,
        tileHeight,
        viewportOffsetX,
      });
    }
  } else if (pattern === "hex") {
    drawHexPattern(ctx, width, height, {
      tileResolver,
      grout,
      repeatBlock,
      hexSettings,
      viewportOffsetX,
    });
  } else {
    drawRectPattern(ctx, width, height, {
      tileResolver,
      grout,
      repeatBlock,
      runningSettings,
      pattern,
      tileWidth,
      tileHeight,
      viewportOffsetX,
    });
  }

  if (showRepeatOutline) {
    drawRepeatOutline(ctx, width, height, pattern, repeatBlock, {
      tileWidth,
      tileHeight,
      grout,
      hexSettings,
      viewportOffsetX,
      zoom,
    });
  }
};

const drawGroutBackground = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  color: string,
  noiseIntensity: number,
) => {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, width, height);

  if (noiseIntensity <= 0) return;

  const noiseCanvas = document.createElement("canvas");
  const size = 128;
  noiseCanvas.width = size;
  noiseCanvas.height = size;
  const noiseCtx = noiseCanvas.getContext("2d");
  if (!noiseCtx) return;
  const data = noiseCtx.createImageData(size, size);
  for (let i = 0; i < data.data.length; i += 4) {
    const variance = (Math.random() - 0.5) * 255 * noiseIntensity;
    const value = 220 + variance;
    data.data[i] = value;
    data.data[i + 1] = value;
    data.data[i + 2] = value;
    data.data[i + 3] = 20 + noiseIntensity * 60;
  }
  noiseCtx.putImageData(data, 0, 0);
  const pattern = ctx.createPattern(noiseCanvas, "repeat");
  if (!pattern) return;
  ctx.save();
  ctx.globalAlpha = 0.25 + noiseIntensity * 0.2;
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
};

interface RectGuidesOptions {
  repeatBlock: RepeatBlock;
  grout: GroutSettings;
  runningSettings: RunningBondSettings;
  pattern: PatternType;
  tileWidth: number;
  tileHeight: number;
  viewportOffsetX?: number;
}

const drawRectGuides = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  options: RectGuidesOptions,
) => {
  ctx.save();
  ctx.strokeStyle = "rgba(40, 30, 20, 0.45)";
  ctx.lineWidth = 1;
  walkRectGrid(
    width,
    height,
    options,
    ({ x, y, width: cellW, height: cellH }) =>
      ctx.strokeRect(x, y, cellW, cellH),
  );
  ctx.restore();
};

interface RectPatternOptions extends RectGuidesOptions {
  tileResolver: TileResolverContext;
}

const drawRectPattern = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  options: RectPatternOptions,
) => {
  const { tileResolver, pattern, tileWidth, tileHeight } = options;
  walkRectGrid(
    width,
    height,
    options,
    ({ x, y, canonicalRow, canonicalCol }) => {
      const variant = resolveTileVariant(
        pattern,
        canonicalRow,
        canonicalCol,
        tileResolver,
      );
      if (!variant?.image) return;
      drawImageWithRotation(
        ctx,
        variant.image,
        x,
        y,
        tileWidth,
        tileHeight,
        variant.rotation ?? 0,
      );
    },
  );
};

const drawImageWithRotation = (
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  x: number,
  y: number,
  width: number,
  height: number,
  rotation: number,
) => {
  ctx.save();
  const centerX = x + width / 2;
  const centerY = y + height / 2;
  ctx.translate(centerX, centerY);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(image, -width / 2, -height / 2, width, height);
  ctx.restore();
};

interface RectGridCell {
  x: number;
  y: number;
  row: number;
  col: number;
  canonicalRow: number;
  canonicalCol: number;
  width: number;
  height: number;
}

const walkRectGrid = (
  width: number,
  height: number,
  options: RectGuidesOptions,
  cb: (cell: RectGridCell) => void,
) => {
  const {
    repeatBlock,
    grout,
    runningSettings,
    pattern,
    tileWidth,
    tileHeight,
    viewportOffsetX = 0,
  } = options;
  const groutWidthX = getHorizontalGroutPx(grout);
  const groutWidthY = getVerticalGroutPx(grout);
  const spacingX = tileWidth + groutWidthX;
  const spacingY = tileHeight + groutWidthY;
  const blockWidthPx = repeatBlock.widthTiles * spacingX;
  const blockHeightPx = repeatBlock.heightTiles * spacingY;
  const originX = (width - blockWidthPx) / 2 + viewportOffsetX;
  const originY = (height - blockHeightPx) / 2;
  const colBuffer = Math.ceil(width / spacingX) + repeatBlock.widthTiles;
  const rowBuffer = Math.ceil(height / spacingY) + repeatBlock.heightTiles;

  for (
    let row = -rowBuffer;
    row <= repeatBlock.heightTiles + rowBuffer;
    row++
  ) {
    const y = originY + row * spacingY;
    const rowOffsetFactor =
      pattern === "rectangular" && isOdd(row) ? runningSettings.stagger : 0;
    const rowOffset = rowOffsetFactor * spacingX;
    for (
      let col = -colBuffer;
      col <= repeatBlock.widthTiles + colBuffer;
      col++
    ) {
      const x = originX + col * spacingX + rowOffset;
      const canonicalRow =
        repeatBlock.heightTiles > 0
          ? wrapIndex(row, repeatBlock.heightTiles)
          : row;
      const canonicalCol =
        repeatBlock.widthTiles > 0
          ? wrapIndex(col, repeatBlock.widthTiles)
          : col;
      cb({
        x,
        y,
        row,
        col,
        canonicalRow,
        canonicalCol,
        width: tileWidth,
        height: tileHeight,
      });
    }
  }
};

interface HexPatternOptions {
  tileResolver: TileResolverContext;
  grout: GroutSettings;
  repeatBlock: RepeatBlock;
  hexSettings: HexSettings;
  viewportOffsetX?: number;
}

const drawHexPattern = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  options: HexPatternOptions,
) => {
  const {
    tileResolver,
    grout,
    repeatBlock,
    hexSettings,
    viewportOffsetX = 0,
  } = options;
  const geometry = getHexGeometry(
    hexSettings,
    getHorizontalGroutPx(grout),
    getVerticalGroutPx(grout),
  );
  const innerSide = Math.max(6, hexSettings.sideLengthPx);

  iterateHexGrid(
    width,
    height,
    repeatBlock,
    geometry,
    viewportOffsetX,
    (cell) => {
      const variant = resolveTileVariant(
        "hex",
        cell.canonicalRow,
        cell.canonicalCol,
        tileResolver,
      );
      if (!variant?.image) return;
      drawHexTile(
        ctx,
        cell.centerX,
        cell.centerY,
        geometry.orientation,
        innerSide,
        variant.image,
        variant.rotation ?? 0,
      );
    },
  );
};

const drawHexGuides = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  options: {
    repeatBlock: RepeatBlock;
    grout: GroutSettings;
    hexSettings: HexSettings;
    viewportOffsetX?: number;
  },
) => {
  const geometry = getHexGeometry(
    options.hexSettings,
    getHorizontalGroutPx(options.grout),
    getVerticalGroutPx(options.grout),
  );
  const innerSide = Math.max(6, options.hexSettings.sideLengthPx);
  ctx.save();
  ctx.strokeStyle = "rgba(30, 20, 10, 0.55)";
  ctx.lineWidth = 1;
  iterateHexGrid(
    width,
    height,
    options.repeatBlock,
    geometry,
    options.viewportOffsetX ?? 0,
    (cell) => {
      const polygon = getHexPoints(
        cell.centerX,
        cell.centerY,
        innerSide,
        geometry.orientation,
      );
      ctx.beginPath();
      polygon.forEach(([x, y], index) => {
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.stroke();
    },
  );
  ctx.restore();
};

interface HexGridCell {
  centerX: number;
  centerY: number;
  row: number;
  col: number;
  canonicalRow: number;
  canonicalCol: number;
}

interface HexGeometry {
  orientation: HexSettings["orientation"];
  spacingX: number;
  spacingY: number;
  rowOffsetX: number;
  colOffsetY: number;
  tileWidth: number;
  tileHeight: number;
}

const iterateHexGrid = (
  width: number,
  height: number,
  repeatBlock: RepeatBlock,
  geometry: HexGeometry,
  viewportOffsetX: number,
  cb: (cell: HexGridCell) => void,
) => {
  const { spacingX, spacingY, rowOffsetX, colOffsetY } = geometry;
  const cols = Math.max(repeatBlock.widthTiles, 1);
  const rows = Math.max(repeatBlock.heightTiles, 1);
  const totalWidth = cols * spacingX;
  const totalHeight = rows * spacingY;
  const originX =
    width / 2 - totalWidth / 2 + geometry.tileWidth / 2 + viewportOffsetX;
  const originY = height / 2 - totalHeight / 2 + geometry.tileHeight / 2;
  const extraCols = Math.ceil(width / spacingX) + 2;
  const extraRows = Math.ceil(height / spacingY) + 2;

  for (let row = -extraRows; row <= rows + extraRows; row++) {
    const offsetX = rowOffsetX && isOdd(row) ? rowOffsetX : 0;
    const baseY = originY + row * spacingY;
    for (let col = -extraCols; col <= cols + extraCols; col++) {
      const offsetY = colOffsetY && isOdd(col) ? colOffsetY : 0;
      const centerX = originX + col * spacingX + offsetX;
      const centerY = baseY + offsetY;
      const canonicalRow = rows > 0 ? wrapIndex(row, rows) : row;
      const canonicalCol = cols > 0 ? wrapIndex(col, cols) : col;
      cb({ centerX, centerY, row, col, canonicalRow, canonicalCol });
    }
  }
};

const drawHexTile = (
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  orientation: HexSettings["orientation"],
  side: number,
  image: HTMLImageElement,
  rotation: number,
) => {
  const polygon = getHexPoints(centerX, centerY, side, orientation);
  const bounds =
    orientation === "pointy"
      ? { width: Math.sqrt(3) * side, height: 2 * side }
      : { width: 2 * side, height: Math.sqrt(3) * side };

  ctx.save();
  ctx.beginPath();
  polygon.forEach(([x, y], index) => {
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.clip();
  drawImageWithRotation(
    ctx,
    image,
    centerX - bounds.width / 2,
    centerY - bounds.height / 2,
    bounds.width,
    bounds.height,
    rotation,
  );
  ctx.restore();
};

const getHexPoints = (
  cx: number,
  cy: number,
  side: number,
  orientation: HexSettings["orientation"],
) => {
  const offset = orientation === "pointy" ? -Math.PI / 2 : -Math.PI / 6;
  const points: Array<[number, number]> = [];
  for (let i = 0; i < 6; i++) {
    const angle = offset + (i * Math.PI) / 3;
    points.push([cx + side * Math.cos(angle), cy + side * Math.sin(angle)]);
  }
  return points;
};

const getHexGeometry = (
  hexSettings: HexSettings,
  groutWidthX: number,
  groutWidthY?: number,
): HexGeometry => {
  const s = hexSettings.sideLengthPx;
  const groutOffsetX = Math.max(0, groutWidthX);
  const groutOffsetY = Math.max(
    0,
    typeof groutWidthY === "number" ? groutWidthY : groutWidthX,
  );
  if (hexSettings.orientation === "pointy") {
    const tileWidth = Math.sqrt(3) * s;
    const tileHeight = 2 * s;
    const spacingX = tileWidth + groutOffsetX;
    const spacingY = (3 / 2) * s + groutOffsetY;
    return {
      orientation: "pointy",
      spacingX,
      spacingY,
      rowOffsetX: spacingX / 2,
      colOffsetY: 0,
      tileWidth,
      tileHeight,
    };
  }

  const tileWidth = 2 * s;
  const tileHeight = Math.sqrt(3) * s;
  const spacingX = (3 / 2) * s + groutOffsetX;
  const spacingY = tileHeight + groutOffsetY;
  return {
    orientation: "flat",
    spacingX,
    spacingY,
    rowOffsetX: 0,
    colOffsetY: spacingY / 2,
    tileWidth,
    tileHeight,
  };
};

const isOdd = (value: number) => Math.abs(value % 2) === 1;
const wrapIndex = (value: number, modulo: number) =>
  ((value % modulo) + modulo) % modulo;

interface RepeatDimensionOptions {
  pattern: PatternType;
  repeatBlock: RepeatBlock;
  grout: GroutSettings;
  hexSettings: HexSettings;
  tileWidth: number;
  tileHeight: number;
}

function getRepeatDimensions(options: RepeatDimensionOptions) {
  const { pattern, repeatBlock, grout, hexSettings, tileWidth, tileHeight } =
    options;
  if (pattern === "hex") {
    const geometry = getHexGeometry(
      hexSettings,
      getHorizontalGroutPx(grout),
      getVerticalGroutPx(grout),
    );
    return {
      width: Math.max(1, repeatBlock.widthTiles) * geometry.spacingX,
      height: Math.max(1, repeatBlock.heightTiles) * geometry.spacingY,
    };
  }

  const spacingX = tileWidth + getHorizontalGroutPx(grout);
  const spacingY = tileHeight + getVerticalGroutPx(grout);
  return {
    width: Math.max(1, repeatBlock.widthTiles) * spacingX,
    height: Math.max(1, repeatBlock.heightTiles) * spacingY,
  };
}

interface DisplayDimensionOptions extends RepeatDimensionOptions {}

function getDisplayDimensions(options: DisplayDimensionOptions) {
  const repeatSize = getRepeatDimensions(options);
  const buffer = getBufferPadding(options);
  return {
    width: repeatSize.width + buffer.width,
    height: repeatSize.height + buffer.height,
  };
}

function getBufferPadding(options: RepeatDimensionOptions) {
  const { pattern, grout, hexSettings, tileWidth, tileHeight } = options;
  const bufferTiles = 1 * 2;
  if (pattern === "hex") {
    const geometry = getHexGeometry(
      hexSettings,
      getHorizontalGroutPx(grout),
      getVerticalGroutPx(grout),
    );
    return {
      width: geometry.spacingX * bufferTiles,
      height: geometry.spacingY * bufferTiles,
    };
  }
  const spacingX = tileWidth + getHorizontalGroutPx(grout);
  const spacingY = tileHeight + getVerticalGroutPx(grout);
  return {
    width: spacingX * bufferTiles,
    height: spacingY * bufferTiles,
  };
}

const drawRepeatOutline = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  pattern: PatternType,
  repeatBlock: RepeatBlock,
  options: {
    tileWidth: number;
    tileHeight: number;
    grout: GroutSettings;
    hexSettings: HexSettings;
    viewportOffsetX?: number;
    zoom?: number;
  },
) => {
  const {
    tileWidth,
    tileHeight,
    grout,
    hexSettings,
    viewportOffsetX = 0,
    zoom = 1,
  } = options;
  const repeatSize = getRepeatDimensions({
    pattern,
    repeatBlock,
    grout,
    hexSettings,
    tileWidth,
    tileHeight,
  });
  const originX = (width - repeatSize.width) / 2 + viewportOffsetX;
  const originY = (height - repeatSize.height) / 2;
  ctx.save();
  const zoomScale = zoom > 0 ? zoom : 1;
  const baseStrokePx = 3;
  const dashPattern = [6, 6];
  ctx.strokeStyle = "rgba(10, 10, 10, 0.95)";
  ctx.lineWidth = baseStrokePx / zoomScale;
  ctx.setLineDash(dashPattern.map((segment) => segment / zoomScale));
  ctx.strokeRect(originX, originY, repeatSize.width, repeatSize.height);
  ctx.restore();
};

function computeAutoZoom(options: {
  viewportWidth: number;
  viewportHeight: number;
  pattern: PatternType;
  repeatBlock: RepeatBlock;
  grout: GroutSettings;
  hexSettings: HexSettings;
  tileWidth: number;
  tileHeight: number;
}) {
  const {
    viewportWidth,
    viewportHeight,
    pattern,
    repeatBlock,
    grout,
    hexSettings,
    tileWidth,
    tileHeight,
  } = options;
  if (viewportWidth <= 0 || viewportHeight <= 0) return 1;
  const targetSize = getDisplayDimensions({
    pattern,
    repeatBlock,
    grout,
    hexSettings,
    tileWidth,
    tileHeight,
  });
  const marginFactor = 1.05;
  const widthRatio =
    targetSize.width > 0
      ? viewportWidth / (targetSize.width * marginFactor)
      : 1;
  const heightRatio =
    targetSize.height > 0
      ? viewportHeight / (targetSize.height * marginFactor)
      : 1;
  const zoom = Math.min(1, widthRatio, heightRatio);
  return zoom > 0 && Number.isFinite(zoom) ? zoom : 1;
}

const createRng = (seed: string) => {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h += (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), 1 | t);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const createId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `tile-${Date.now()}-${Math.random().toString(16).slice(2)}`;

const fileToDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });

const trimTransparent = async (image: HTMLImageElement) => {
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Unable to create trimming context");
  ctx.drawImage(image, 0, 0);
  const { data, width, height } = ctx.getImageData(
    0,
    0,
    canvas.width,
    canvas.height,
  );
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha > 5) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return { dataUrl: canvas.toDataURL("image/png"), width, height };
  }

  const trimmedWidth = maxX - minX + 1;
  const trimmedHeight = maxY - minY + 1;
  const trimmedCanvas = document.createElement("canvas");
  trimmedCanvas.width = trimmedWidth;
  trimmedCanvas.height = trimmedHeight;
  const trimmedCtx = trimmedCanvas.getContext("2d");
  if (!trimmedCtx) throw new Error("Unable to trim tile");
  trimmedCtx.drawImage(
    canvas,
    minX,
    minY,
    trimmedWidth,
    trimmedHeight,
    0,
    0,
    trimmedWidth,
    trimmedHeight,
  );
  return {
    dataUrl: trimmedCanvas.toDataURL("image/png"),
    width: trimmedWidth,
    height: trimmedHeight,
  };
};

const prepareTileVariant = async (file: File) => {
  const dataUrl = await fileToDataUrl(file);
  const image = await loadImage(dataUrl);
  const trimmed = await trimTransparent(image);
  const trimmedImage = await loadImage(trimmed.dataUrl);
  return { ...trimmed, dataUrl: trimmed.dataUrl, image: trimmedImage };
};
export default App;
