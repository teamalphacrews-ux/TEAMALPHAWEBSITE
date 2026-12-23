import { hydrateRoot } from 'react-dom/client';
import ProductHome from './ProductHome';

// The standalone commercial entry shares the preview's complete product page.
const root = document.getElementById('studio-home-root');
if (root) hydrateRoot(root, <ProductHome />);
