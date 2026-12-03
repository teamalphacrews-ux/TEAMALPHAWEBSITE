import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import { screenTypography } from './styles/screenTypography.js';

export default {
  plugins: [tailwindcss(), autoprefixer(), screenTypography()],
};
