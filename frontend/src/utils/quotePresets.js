export const quotePresetLimit = 30;
export const quotePresetLabelLimit = 100;

export const quoteRequirementLists = [
  { key: 'video', label: 'Video' },
  { key: 'photos', label: 'Photos' },
  { key: 'other', label: 'Other' },
];

export const quotePresetGroups = [
  { label: 'Item requirements', lists: quoteRequirementLists },
  { label: 'Client deliverables', lists: [{ key: 'softCopies', label: 'Soft copies' }] },
  {
    label: 'Album options',
    lists: [
      { key: 'albumSizes', label: 'Sizes' },
      { key: 'albumPaperFinishes', label: 'Paper finishes' },
      { key: 'albumCovers', label: 'Covers' },
      { key: 'albumBindings', label: 'Bindings' },
      { key: 'albumPresentationBoxes', label: 'Presentation boxes' },
    ],
  },
];

export const defaultQuotePresets = {
  video: [
    'Traditional video', 'Wedding cinematography', 'Wedding documentary',
    'Aerial videography', 'Highlight film', 'Same-day edit',
  ],
  photos: [
    'Traditional photos', 'Candid photos', 'Editorials', 'Fine art photography',
    'Couple portraits', 'Semi candid', 'Studio portraits', 'Aerial photography',
    'Group portraits', 'Event detail photography',
  ],
  other: ['LED wall & wireless', 'Live streaming', 'Multi-camera coverage', 'Event audio recording'],
  softCopies: [
    'Complete RAW data', 'Edited wedding highlights', 'Edited documentary video',
    'Traditional videos', 'Edited photos', 'Reels', 'Wedding teaser', 'Full ceremony edit',
    'Private online photo gallery', 'Livestream recording',
  ],
  albumSizes: [
    '8 × 16 in (open spread)', '8 × 24 in (open spread)', '10 × 20 in (open spread)',
    '12 × 18 in (open spread)', '12 × 24 in (open spread)', '12 × 30 in (open spread)',
    '12 × 36 in (open spread)', '15 × 24 in (open spread)', '16 × 24 in (open spread)',
    '18 × 24 in (open spread)', '8 × 8 in (closed album)', '10 × 10 in (closed album)',
    '12 × 12 in (closed album)',
  ],
  albumPaperFinishes: ['Lustre', 'Matte', 'Glossy', 'Fine art matte'],
  albumCovers: ['Linen', 'Leatherette', 'Genuine leather', 'Acrylic', 'Photo wrap'],
  albumBindings: ['Layflat flush mount', 'Matted album', 'Perfect bound'],
  albumPresentationBoxes: ['Matching presentation box', 'Linen presentation box', 'No presentation box'],
};

export function quotePresetsWithDefaults(saved) {
  return Object.fromEntries(Object.entries(defaultQuotePresets).map(([key, defaults]) => [
    key, Array.isArray(saved?.[key]) ? [...saved[key]] : [...defaults],
  ]));
}

export function quotePresetListError(list) {
  if (list.length > quotePresetLimit) return `Use up to ${quotePresetLimit} presets per list.`;
  const labels = list.map(label => label.trim());
  if (labels.some(label => !label)) return 'Give each preset a name or remove its empty row.';
  if (labels.some(label => label.length > quotePresetLabelLimit || /[\r\n\t\u2028\u2029]/.test(label))) {
    return `Use a single line of up to ${quotePresetLabelLimit} characters for each preset.`;
  }
  return new Set(labels.map(label => label.toLowerCase())).size < labels.length ? 'Use unique names within this preset list.' : '';
}

export function changedQuotePresetLists(current, baseline) {
  return Object.fromEntries(Object.keys(defaultQuotePresets)
    .filter(key => JSON.stringify(current[key]) !== JSON.stringify(baseline[key]))
    .map(key => [key, current[key]]));
}
