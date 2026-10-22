import type { PrintSetup } from '../lib/layout/plan';
import { withPrintProfileSettings, type BambuProfileBundle } from '../lib/export/bambu';

/** Missing settings stop an export; they must never silently select the wrong nozzle/material. */
export async function bambuSettings(printerId: string, setup?: PrintSetup): Promise<string | undefined> {
  const url = setup ? `bambu/profiles/${printerId}-${setup.nozzle ?? 0.4}.json` : `bambu/${printerId}.json`;
  const res = await fetch(`${import.meta.env.BASE_URL}${url}`);
  if (!res.ok) throw new Error('Printer presets could not be loaded. Reconnect or reload Gridfit, then export again.');
  return setup ? withPrintProfileSettings(await res.json() as BambuProfileBundle, setup) : await res.text();
}
