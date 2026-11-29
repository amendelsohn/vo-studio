import type { AssetClient, EditorExtension, PaletteTabDef } from '../../src/plugin/editor';

/**
 * The plugins' editor extensions, as the project loaded them (main.tsx reads
 * them from the project's virtual module and installs them here before the
 * app mounts). Tests install their own.
 */
let installed: EditorExtension[] = [];

export const installEditorExtensions = (exts: EditorExtension[]) => {
  installed = exts;
};

export const editorExtensions = (): readonly EditorExtension[] => installed;

/** The inspector a plugin gives an element type, in place of its declared fields. */
export const inspectorFor = (type: string) => installed.find((x) => x.inspectors?.[type])?.inspectors?.[type];

export const multiInspectors = () => installed.flatMap((x) => [...(x.multiInspectors ?? [])]);
export const stageOverlays = () => installed.flatMap((x) => [...(x.stageOverlays ?? [])]);
export const pluginPaletteTabs = (): PaletteTabDef[] => installed.flatMap((x) => [...(x.paletteTabs ?? [])]);

/** The palette tab that browses an asset kind, if a plugin has one. */
export const assetTab = (kind: string): PaletteTabDef | undefined => pluginPaletteTabs().find((t) => t.asset === kind);

export const assetClient = (kind: string): AssetClient | undefined => installed.find((x) => x.assets?.[kind])?.assets?.[kind];

export const snapsFor = (type: string) => installed.find((x) => x.snaps?.[type])?.snaps?.[type];
