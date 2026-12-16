/**
 * Login backdrop: an exam hall seen from above, two papers alternating, one seat lit — what the product does, drawn
 * in its own teal. Decorative only.
 */
export function SeatPattern({ className }: { className?: string }) {
  const cols = 14;
  const rows = 12;
  const size = 62;
  const gap = 18;
  const step = size + gap;
  const lit = { r: 8, c: 11 };
  return (
    <svg aria-hidden="true" className={className} viewBox={`0 0 ${cols * step} ${rows * step}`} preserveAspectRatio="xMaxYMax slice" xmlns="http://www.w3.org/2000/svg">
      {Array.from({ length: rows * cols }).map((_, i) => {
        const r = Math.floor(i / cols);
        const c = i % cols;
        const on = r === lit.r && c === lit.c;
        return (
          <rect
            key={i}
            x={c * step + gap / 2}
            y={r * step + gap / 2}
            width={size}
            height={size}
            rx={16}
            fill={on ? '#f0cd8c' : '#ffffff'}
            fillOpacity={on ? 0.95 : (r + c) % 2 === 0 ? 0.075 : 0.03}
          />
        );
      })}
    </svg>
  );
}
