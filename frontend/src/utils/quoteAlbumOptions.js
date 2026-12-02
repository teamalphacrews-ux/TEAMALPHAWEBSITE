export const quoteAlbumFields = [
  { key: 'pageCount', label: 'Number of pages' },
  { key: 'size', label: 'Size', presetKey: 'albumSizes' },
  { key: 'paperFinish', label: 'Paper finish', presetKey: 'albumPaperFinishes' },
  { key: 'cover', label: 'Cover', presetKey: 'albumCovers' },
  { key: 'binding', label: 'Binding', presetKey: 'albumBindings' },
  { key: 'presentationBox', label: 'Presentation box', presetKey: 'albumPresentationBoxes' },
];

export function albumPageCountError(pageCount) {
  if (pageCount === undefined) return '';
  return Number.isSafeInteger(pageCount) && pageCount > 0
    ? ''
    : 'Enter a whole number of pages greater than zero.';
}
