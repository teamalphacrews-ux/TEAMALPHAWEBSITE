import './productFullPhoneCapture.css';

export default function ProductFullPhoneCapture({ capture, className = '', loading = 'lazy' }) {
  return <img className={['sx-full-phone-capture', className].filter(Boolean).join(' ')}
    src={capture.src} alt={capture.alt} width={capture.width} height={capture.height}
    loading={loading} decoding="async" />;
}
