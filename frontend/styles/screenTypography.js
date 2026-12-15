import postcss from 'postcss';
import valueParser from 'postcss-value-parser';

const scale = 'var(--sx-screen-type-scale, 1)';
const lengths = /^(?:px|pt|pc|in|cm|mm|q|rem|r(?:ex|ch|cap|ic|lh)|(?:[sld]?v|cq)(?:w|h|i|b|min|max))$/i;
const relativeLengths = /^(?:%|em|ex|ch|cap|ic|lh)$/i;
const mathFunctions = new Set(['calc', 'clamp', 'min', 'max']);

function unit(node) {
  return node.type === 'word' && valueParser.unit(node.value)?.unit;
}

function scaled(value) {
  return `calc(${value} * ${scale})`;
}

// em and % already follow their parent's scaled text. A mixed expression such
// as max(16px, 1em) needs only its independent lengths scaled.
function sizeValue(node) {
  const original = valueParser.stringify(node);
  if (lengths.test(unit(node))) return scaled(original);
  if (node.type !== 'function') return original;
  if (node.value === 'var') return scaled(original);
  if (!mathFunctions.has(node.value)) return original;
  let relative = false;
  valueParser.walk(node.nodes, child => {
    if (relativeLengths.test(unit(child))) relative = true;
  });
  if (!relative) return scaled(original);
  valueParser.walk(node.nodes, child => {
    if (lengths.test(unit(child)) || (child.type === 'function' && child.value === 'var')) {
      const value = scaled(valueParser.stringify(child));
      child.type = 'word';
      child.value = value;
      return false;
    }
  });
  return valueParser.stringify(node);
}

function resize(decl) {
  // Imported CSS can pass through both an asset build and an enclosing bundle.
  if (decl.value.includes('--sx-screen-type-scale')) return;
  // The root sets the rem unit for layout as well as for text.
  if (decl.parent.selectors.every(selector => ['html', ':root', ':host'].includes(selector))) return;
  const parsed = valueParser(decl.value);
  // In a font shorthand the size precedes /line-height and the font family.
  // A single var() shorthand can contain a complete font; it isn't a length.
  const node = decl.prop === 'font-size' ? parsed.nodes[0] : parsed.nodes.find(part =>
    lengths.test(unit(part)) || relativeLengths.test(unit(part)) ||
    (part.type === 'function' && (mathFunctions.has(part.value) ||
      (part.value === 'var' && part.nodes[0]?.value === '--sx-caption-size')))
  );
  if (!node) return;
  const size = sizeValue(node);
  node.type = 'word';
  node.value = size;
  decl.value = parsed.toString();
}

export function screenTypography() {
  return {
    postcssPlugin: 'studio-screen-typography',
    // Tailwind generates declarations in its own pass, including @apply rules.
    OnceExit(root) {
      root.walkDecls(/^(font|font-size)$/, decl => {
        if (decl.parent.type === 'rule') resize(decl);
      });
    },
  };
}

export function scaleTypographyCss(css) {
  return postcss([screenTypography()]).process(css, { from: undefined }).css;
}
