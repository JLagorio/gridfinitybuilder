import { useStore } from '../state/store';
import { useEffect, useState } from 'react';
import { setPrinterAt } from '../state/printers';
import { baseplatePrinter, printerNames, printerSetup } from '../lib/layout/fleet';
import { NOZZLES } from '../lib/layout/plan';
import { calibrationClearance, calibrationKey, fitFeedback, loadProfileCatalog, profileCatalog, profileOf, PROFILE_MATERIALS, PROCESS_QUALITIES, type PrintProfileChoice } from '../lib/printProfiles';
import { findPrinter } from '../lib/printers';
import { Select, Segmented } from './fields';

/** Shared by the first printer and each additional printer card. */
export function PrinterProfileFields({ printerIndex = 0 }: { printerIndex?: number }) {
  const setup = useStore((s) => s.setup);
  const [catalogError, setCatalogError] = useState('');
  useEffect(() => { let mounted = true; loadProfileCatalog().then(() => { if (mounted) useStore.setState((s) => ({ setup: { ...s.setup } })); }).catch(() => { if (mounted) setCatalogError('Printer profiles could not load. Reload Gridfit to try again.'); }); return () => { mounted = false; }; }, []);
  const local = printerSetup(setup, printerIndex);
  const profile = profileOf(local);
  const cat = profileCatalog(local);
  const printer = findPrinter(local.printerId);
  const setProfile = (patch: Partial<PrintProfileChoice>) => setPrinterAt(printerIndex, { profile: { ...profile, ...patch } });
  const materials = cat ? PROFILE_MATERIALS.filter((m) => !!cat.materials[m]) : PROFILE_MATERIALS;
  return <div className="printer-profile">
    {catalogError && <p className="field-error">{catalogError}</p>}
    <Segmented label="Nozzle" value={local.nozzle ?? 0.4} options={NOZZLES.map((n) => ({ value: n, label: `${n} mm` }))} onChange={(nozzle) => setPrinterAt(printerIndex, { nozzle })} />
    <Select label="Process" value={profile.process} options={PROCESS_QUALITIES.map((id) => ({ value: id, label: cat ? cat.processes[id].name.split(' @')[0] : `${id[0].toUpperCase()}${id.slice(1)}` }))} onChange={(process) => setProfile({ process })} />
    <Select label="Material" value={profile.material} options={[...new Set([profile.material, ...materials])].map((m) => ({ value: m, label: m }))} onChange={(material) => setProfile({ material })} hint="Default for this printer. A filament slot's own material takes precedence." />
    <p className="field-hint">{printer.bambu ? (cat && cat.materials[profile.material] ? 'Compatible Bambu Studio presets are included in the export. Estimates use these settings.' : 'No compatible preset is available for this combination. Choose another material or nozzle before exporting a Bambu project.') : 'Estimates use this profile. Set the same nozzle, material and process in your slicer for STL or plain 3MF.'}</p>
    <FitCalibrationFields printerIndex={printerIndex} />
  </div>;
}

export function FitCalibrationFields({ printerIndex }: { printerIndex?: number }) {
  const setup = useStore((s) => s.setup);
  const index = printerIndex ?? baseplatePrinter(setup);
  const local = printerSetup(setup, index);
  const clearance = calibrationClearance(setup, index);
  const record = setup.calibrations?.[calibrationKey(local)];
  const names = printerNames(setup);
  const active = baseplatePrinter(setup) === index;
  return <details className="advanced" open={record ? true : undefined}>
    <summary>Remembered fit · {clearance > 0 ? '+' : ''}{clearance.toFixed(2)} mm per side</summary>
    <p className="field-hint">Print the test-fit kit, try its bin in the baseplate, then record the result. Tight adds 0.05 mm clearance per side; loose removes it. Only the feet change. Saved for {names[index]}, {local.nozzle ?? 0.4} mm, {profileOf(local).material}.</p>
    <div className="button-row">
      {(['tight', 'fits', 'loose'] as const).map((result) => <button key={result} aria-pressed={record?.result === result} onClick={() => useStore.getState().setSetup({ calibrations: fitFeedback(setup, index, result) })}>{result === 'fits' ? 'Fits well' : result === 'tight' ? 'Too tight' : 'Too loose'}</button>)}
      {record && <button onClick={() => { const calibrations = { ...setup.calibrations }; delete calibrations[calibrationKey(local)]; useStore.getState().setSetup({ calibrations }); }}>Reset fit</button>}
    </div>
    <p className="field-hint">{active ? 'This fit applies to all generated bin feet in the job and the test-fit kit, so mating parts stay consistent across printers.' : `This fit is saved. The job currently uses ${names[baseplatePrinter(setup)]}'s fit; choose this printer under Baseplate prints on to use this one.`}{record && record.result !== 'fits' ? ' Print the updated kit and check again before the full job.' : ''}</p>
  </details>;
}
