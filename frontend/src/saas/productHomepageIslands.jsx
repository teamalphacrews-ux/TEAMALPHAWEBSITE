import { createRoot } from 'react-dom/client';
import ProductHome from './ProductHome';

// The standalone commercial entry shares the preview's complete product page.
const root = document.getElementById('studio-home-root');
if (root) createRoot(root).render(<ProductHome />);
