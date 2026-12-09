import ProductDeviceMockup from './ProductDeviceMockup';
import './productPhonePreview.css';

export default function ProductPhonePreview({ title, theme = 'light', children }) {
  return <div className="sos-sample-phone">
    <ProductDeviceMockup device="phone" theme={theme} title={title}>
      <div className="sos-sample-screen">{children}</div>
    </ProductDeviceMockup>
  </div>;
}
