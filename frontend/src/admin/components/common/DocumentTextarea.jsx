import { useLayoutEffect, useRef } from 'react';

export default function DocumentTextarea({ value = '', singleLine = false, onChange, className = '', ...props }) {
  const field = useRef(null);

  useLayoutEffect(() => {
    const input = field.current;
    if (CSS.supports('field-sizing', 'content')) return;

    // Size to the rendered lines in browsers without CSS content sizing.
    const resize = () => {
      const borders = input.offsetHeight - input.clientHeight;
      input.style.height = 'auto';
      input.style.height = `${input.scrollHeight + borders}px`;
      if (document.activeElement !== input) input.scrollTop = 0;
    };

    resize();
    let width = input.clientWidth;
    const observer = new ResizeObserver(() => {
      if (input.clientWidth === width) return;
      width = input.clientWidth;
      resize();
    });
    observer.observe(input);
    document.fonts.addEventListener('loadingdone', resize);
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', resize);
    };
  }, [value]);

  return (
    <textarea
      {...props}
      className={`studio-document-textarea ${className}`.trim()}
      ref={field}
      value={value}
      onBlur={event => { event.currentTarget.scrollTop = 0; }}
      onChange={event => onChange(singleLine ? event.target.value.replace(/[\r\n]+/g, ' ') : event.target.value)}
      onKeyDown={singleLine ? event => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault();
      } : undefined}
    />
  );
}
