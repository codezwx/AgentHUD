/** 指标卡（复用总览页 db-metric 形态，本页只用最简版本） */
export function Metric({
  label,
  value,
  sub,
  title,
}: {
  label: string;
  value: string;
  sub?: string;
  title?: string;
}) {
  return (
    <div className="db-card db-metric" title={title}>
      <div className="db-metric__label">{label}</div>
      <div className="db-metric__value num">
        <span>{value}</span>
      </div>
      {sub && <div className="db-metric__sub">{sub}</div>}
    </div>
  );
}
