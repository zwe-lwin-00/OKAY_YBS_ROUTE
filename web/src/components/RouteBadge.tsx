const colors = ["#087054", "#225399", "#803d87", "#a0470c", "#a0324a", "#11667c"];

export function RouteBadge({ line }: { line: string }) {
  const number = line.match(/^\d+/)?.[0];
  const color = colors[Number(number ?? 0) % colors.length];
  return (
    <span className="route-chip shrink-0" style={{ backgroundColor: color }} aria-hidden="true">
      {number ?? "YBS"}
    </span>
  );
}
