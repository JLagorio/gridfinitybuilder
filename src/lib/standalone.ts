/** The mounting system stays part of a standalone bin's design. */
export type StandaloneSystem = 'gridfinity' | 'skadis' | 'opengrid' | 'multiboard' | 'case' | 'wall';

export const STANDALONE_SYSTEMS: { value: StandaloneSystem; label: string }[] = [
  { value: 'gridfinity', label: 'Gridfinity' },
  { value: 'skadis', label: 'Skådis' },
  { value: 'opengrid', label: 'openGrid' },
  { value: 'multiboard', label: 'Multiboard' },
  { value: 'case', label: 'Gridfinity carry case' },
  { value: 'wall', label: 'Gridfinity wall grid' },
];

export const standaloneName = (system: StandaloneSystem) => `${STANDALONE_SYSTEMS.find((s) => s.value === system)!.label} bins`;
export const standaloneWall = (system: StandaloneSystem) => system === 'skadis' || system === 'opengrid' || system === 'multiboard';
