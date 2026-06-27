export function toUnits(value: string | null | undefined): number {
  if (!value) return 0;

  const [wholePart, decimalPart = ""] = value.split(".");
  const normalizedDecimal = decimalPart.padEnd(4, "0").slice(0, 4);

  return Number(wholePart) * 10000 + Number(normalizedDecimal);
}

export function formatUnits(units: number): string {
  const sign = units < 0 ? "-" : "";
  const abs = Math.abs(units);
  const whole = Math.floor(abs / 10000);
  const decimal = String(abs % 10000).padStart(4, "0");

  return `${sign}${whole}.${decimal}`;
}

export function formatDecimal(value: string | null | undefined): string {
  return formatUnits(toUnits(value));
}
