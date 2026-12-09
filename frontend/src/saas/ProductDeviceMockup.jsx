import { BatteryFull, Radio, Wifi } from 'lucide-react';
import './productDeviceMockup.css';

export default function ProductDeviceMockup({
  device = 'desktop', theme = 'light', title = 'Studio X OS', className = '', children,
}) {
  return (
    <div className={'sx-device ' + className} data-device={device} data-device-theme={theme}>
      {device !== 'desktop' && (
        <div className="sx-device-status" aria-hidden="true">
          <span>9:41</span>
          <i className="sx-device-camera" />
          <span><Radio /><Wifi /><BatteryFull /></span>
        </div>
      )}
      {device !== 'phone' && (
        <div className="sx-device-chrome" aria-hidden="true">
          <span><i /><i /><i /></span>
          <span>{title}</span>
        </div>
      )}
      <div className="sx-device-screen">{children}</div>
      {device !== 'desktop' && <div className="sx-device-home" aria-hidden="true"><i /></div>}
    </div>
  );
}
