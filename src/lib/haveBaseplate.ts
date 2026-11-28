import { spacerMargins, type DrawerInput } from './layout/drawer';

/** Systems whose bins hang from a board, rather than sitting on a Gridfinity baseplate. */
export const usesAttachments = (d: Pick<DrawerInput, 'enclosure'>): boolean =>
  d.enclosure === 'skadis' || d.enclosure === 'opengrid' || d.enclosure === 'multiboard';

/**
 * Words for "Just bins" drawers (DrawerInput.haveBaseplate) in the Print
 * panel: what such a drawer doesn't print, and why a job has nothing on it.
 * (The Drawer panel's are in components/HaveBaseplate.tsx.)
 */

/** What a bins-only drawer doesn't print: "baseplate", "carry case", "wall grid", "baseplate and spacer strips". */
export function haveWhat(d: DrawerInput): string {
  if (d.enclosure === 'case') return 'carry case';
  if (d.enclosure === 'wall') return 'wall grid';
  if (d.enclosure === 'skadis') return 'Skådis board';
  if (d.enclosure === 'opengrid') return 'openGrid board';
  if (d.enclosure === 'multiboard') return 'Multiboard board';
  return spacerMargins(d) ? 'baseplate and spacer strips' : 'baseplate';
}

/** "baseplate not printed (you have it)", "baseplate and spacer strips not printed (you have them)". */
export function notPrintedNote(d: DrawerInput): string {
  const what = haveWhat(d);
  return `${what} not printed (you have ${what.includes(' and ') ? 'them' : 'it'})`;
}

export interface EmptyJob {
  /** Plates in the job. */
  plates: number;
  /** Parts left out because they're printed already ("only what's changed"). */
  leftOut: number;
  /** The drawers being printed. */
  drawers: { drawer: DrawerInput; bins: readonly unknown[] }[];
  include: { baseplate: boolean; bins: boolean };
  /** Printing just the selected bins (store PrintScope 'selected'). */
  selected: boolean;
}

/** Why a print job has nothing on its plates, in a sentence; null when it has plates. */
export function nothingToPrint(j: EmptyJob): string | null {
  if (j.plates > 0) return null;
  if (j.leftOut > 0) return 'Nothing to print: everything in this job is printed already. Turn off Only what’s changed to print it again.';
  const boards = j.drawers.some((d) => usesAttachments(d.drawer));
  const onlyBoards = !!j.drawers.length && j.drawers.every((d) => usesAttachments(d.drawer));
  const things = boards ? 'bins or attachments' : 'bins';
  const bins = j.drawers.reduce((t, d) => t + (usesAttachments(d.drawer) ? d.drawer.attachments?.length ?? 0 : d.bins.length), 0);
  if (j.selected && !bins) return `Nothing to print: no ${things} are selected. Select the ones to print on the ${onlyBoards ? 'Attachments' : 'Bins'} tab.`;
  const have = j.drawers.filter((d) => d.drawer.haveBaseplate);
  const base = j.selected
    ? `just the selected ${boards ? 'bins and attachments' : 'bins'} print`
    : j.drawers.length && have.length === j.drawers.length
      ? have.length > 1
        ? `you have the ${boards ? 'boards or baseplates' : 'baseplates'} of these drawers`
        : `you have the ${haveWhat(have[0].drawer)} (${boards ? 'Just bins & attachments' : 'Just bins'})`
      : !j.include.baseplate
        ? `${onlyBoards ? 'Board' : boards ? 'Boards & baseplates' : 'Baseplate'} is switched off`
        : null;
  const noBins = !j.include.bins ? `${boards ? 'Bins & attachments' : 'Bins'} is switched off` : !bins
    ? onlyBoards ? 'there are no bins or attachments yet: add some on the Attachments tab'
      : boards ? 'there are no bins or attachments yet: add some on the Bins or Attachments tab'
        : 'there are no bins yet: draw some on the Bins tab'
    : null;
  if (base && noBins) return `Nothing to print: ${base}, and ${noBins}.`;
  // Something should print, so it didn't fit (the job's warnings say what).
  return 'Nothing to print: nothing in this job fits the printer (see the notes above).';
}
