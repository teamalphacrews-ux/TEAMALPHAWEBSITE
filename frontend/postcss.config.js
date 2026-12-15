import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import { screenTypography } from './styles/screenTypography.js';
import { workspaceRhythm } from './styles/workspaceRhythm.js';

export default {
  plugins: [tailwindcss(), autoprefixer(), workspaceRhythm(), screenTypography()],
};
