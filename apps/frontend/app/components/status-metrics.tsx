type Metric = {
  label: string;
  value: string;
  detail: string;
};

type StatusMetricsProps = {
  metrics: Metric[];
};

export function StatusMetrics({ metrics }: StatusMetricsProps) {
  return (
    <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
      {metrics.map((metric) => (
        <section key={metric.label} className="border border-neutral-300 bg-white p-3">
          <p className="text-neutral-500">{metric.label}</p>
          <p className="mt-1 text-xl font-semibold">{metric.value}</p>
          <p className="mt-1 text-xs text-neutral-500">{metric.detail}</p>
        </section>
      ))}
    </div>
  );
}
