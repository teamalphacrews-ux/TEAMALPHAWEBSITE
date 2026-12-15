import valueParser from 'postcss-value-parser';

// Resolve legacy fixed sizes to the nearest workspace token. The CSS fallbacks
// retain the authored values outside commercial screens (including print).
function token(name, raw) {
  return `var(--sx-${name}, ${raw})`;
}

function pixels(raw) {
  const length = valueParser.unit(raw);
  if (length?.unit === 'px') return Number(length.number);
  if (length?.unit === 'rem') return Number(length.number) * 16;
  return null;
}

function gap(raw) {
  const px = pixels(raw);
  if (!px || px < 0 || px > 48 || px % 4 === 0) return raw;
  return token('gap-' + Math.max(1, Math.round(px / 4)), raw);
}

function caption(raw) {
  const px = pixels(raw);
  return px >= 8 && px < 12 ? token('caption-size', raw) : raw;
}

function leading(raw) {
  return Number(raw) > 0 && Number(raw) < 1.3 ? token('compact-leading', raw) : raw;
}

export function workspaceRhythm() {
  return {
    postcssPlugin: 'studio-workspace-rhythm',
    OnceExit(root) {
      const file = root.source?.input.file;
      if (!file || !/[/\\]src[/\\]/.test(file)) return;
      root.walkDecls(/^(font|font-size|line-height|(?:grid-)?(?:row-|column-)?gap)$/, decl => {
        if (decl.parent.type !== 'rule' || decl.value.includes('var(--sx-gap-')) return;
        if (decl.prop === 'font-size') decl.value = caption(decl.value);
        else if (decl.prop === 'line-height') decl.value = leading(decl.value);
        else if (decl.prop === 'font') {
          const parts = valueParser(decl.value);
          const size = parts.nodes.find(node => node.type === 'word' && pixels(node.value));
          if (size) size.value = caption(size.value);
          const line = parts.nodes.findIndex(node => node.type === 'div' && node.value === '/');
          if (line !== -1 && parts.nodes[line + 1]?.type === 'word') {
            const height = parts.nodes[line + 1];
            height.value = leading(height.value);
          }
          decl.value = parts.toString();
        } else {
          const parts = valueParser(decl.value);
          for (const part of parts.nodes) if (part.type === 'word') part.value = gap(part.value);
          decl.value = parts.toString();
        }
      });
    },
  };
}
