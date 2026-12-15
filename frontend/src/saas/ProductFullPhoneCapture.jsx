import { hasOriginalPhoneCaptures, phoneGalleryScreens } from './productPhoneCaptures';
import useProductPhoneWidth from './useProductPhoneWidth';
import './productFullPhoneCapture.css';

export default function ProductFullPhoneCapture({ capture, className = '', loading = 'lazy', framed = true, children }) {
  const phone = useProductPhoneWidth();
  const classes = ['sx-full-phone-capture', className].filter(Boolean).join(' ');
  const screenshot = {
    src: capture.src,
    alt: capture.alt,
    width: capture.width,
    height: capture.height,
    loading,
    decoding: 'async',
  };

  if ((!phone && framed !== 'always') || !framed) {
    return children
      ? <span className={classes + ' sx-unframed-media'}>{children}</span>
      : <img className={classes} {...screenshot} />;
  }

  const includesStatusBar = capture.includesStatusBar ?? (hasOriginalPhoneCaptures && phoneGalleryScreens.includes(capture));
  return <span className={`${classes} sx-iphone-capture`} data-system-bar={includesStatusBar || undefined} data-capture-theme={capture.theme}>
    <span className="sx-iphone-display">
      {children ?? <img {...screenshot} />}
    </span>
  </span>;
}
