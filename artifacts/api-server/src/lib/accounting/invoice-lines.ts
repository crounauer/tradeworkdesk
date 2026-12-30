export function accountingLineItems(invoiceData: {
  lines: Array<Record<string, unknown>>;
  vat_rate: number;
}): Array<{ description: string; quantity: number; unit_price: number; tax_percentage: number; item_name?: string }> {
  return invoiceData.lines
    .filter((line) => line.status !== "to_order")
    .map((line) => ({
      description: String(line.description || ""),
      quantity: Number(line.quantity || 0),
      unit_price: Number(line.unit_price || 0),
      tax_percentage: invoiceData.vat_rate,
      item_name: line.item_name
        ? String(line.item_name).charAt(0).toUpperCase() + String(line.item_name).slice(1)
        : undefined,
    }));
}
