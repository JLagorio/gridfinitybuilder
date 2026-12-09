import { registerAttachmentUi } from '../uiRegistry';
import type { TowelHolderOptions } from './towelHolder';

const bar = (o: TowelHolderOptions) => o.style === 'bar';
const grip = (o: TowelHolderOptions) => o.style === 'grip';

registerAttachmentUi({
  type: 'towelHolder',
  label: 'Dish towel holder',
  description: 'A towel bar on two arms, or push-in grips that pinch a towel’s corner: kitchen and tea towels, cloths.',
  group: 'kitchen',
  fields: [
    {
      key: 'style',
      label: 'Style',
      kind: 'select',
      options: [
        { value: 'bar', label: 'Towel bar', title: 'Drape the towel over a bar between two arms' },
        { value: 'grip', label: 'Push-in grip', title: 'Push a corner of the towel into a slit that pinches it' },
      ],
    },
    {
      key: 'towel',
      label: 'Towel',
      kind: 'preset',
      when: bar,
      presets: [
        { value: 'tea', label: 'Tea towel, folded in thirds (about 50 × 70 cm)', set: { width: 180, rod: 14, reach: 32 } },
        { value: 'half', label: 'Dish towel, folded in half', set: { width: 250, rod: 16, reach: 35, source: 'dowel' } },
        { value: 'cloth', label: 'Dish cloth or flannel', set: { width: 120, rod: 12, reach: 28 } },
        { value: 'two', label: 'Two towels side by side', set: { width: 320, rod: 16, reach: 38, source: 'dowel' } },
      ],
      hint: 'Typical sizes: measure your towel folded the way you hang it.',
    },
    { key: 'width', label: 'Towel width', kind: 'length', min: 40, max: 400, hint: 'Room between the arms: the towel folded as it hangs.', when: bar },
    { key: 'rod', label: 'Bar diameter', kind: 'length', min: 6, max: 30, hint: 'Thicker is stiffer, and dries the fold faster.', when: bar },
    {
      key: 'source',
      label: 'Bar',
      kind: 'select',
      when: bar,
      options: [
        { value: 'printed', label: 'Printed', title: 'Prints alongside, lying down' },
        { value: 'dowel', label: 'Dowel', title: 'A wooden dowel or metal rod you cut to length' },
      ],
    },
    { key: 'reach', label: 'Bar out from the board', kind: 'length', min: 15, max: 120, hint: 'To the bar’s centre: room for the towel’s fold behind it.', when: bar },
    { key: 'count', label: 'Grips', kind: 'number', min: 1, max: 8, hint: 'Side by side, 40 mm apart.', when: grip },
    { key: 'depth', label: 'Grip depth', kind: 'length', min: 25, max: 80, hint: 'How far each grip stands out from the board.', when: grip },
    {
      key: 'gap',
      label: 'Slit width',
      kind: 'length',
      min: 0.6,
      max: 4,
      hint: 'Thinner pinches harder: about 1 mm for thin tea towels, 2 mm for thick terry. PETG flexes best.',
      when: grip,
    },
    { key: 'height', label: 'Height', kind: 'length', min: 25, max: 200, hint: 'The back’s height. The bar sits at its bottom, so taller hangs it lower; a grip is as tall as the back.' },
  ],
});
