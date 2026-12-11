import { useState } from "react";
import { Link } from "wouter";
import { ArrowLeft, BookmarkPlus, Droplets, Flame, Info, Zap } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SEOHead } from "@/components/seo-head";
import { SaveToJobDialog } from "@/components/save-to-job-dialog";

const WATER_SPECIFIC_HEAT_KWH_PER_LITRE_C = 4.186 / 3600;
const OIL_KWH_PER_LITRE = 10.35;

type Fuel = "electric" | "gas" | "oil";

interface FuelResult {
  fuel: Fuel;
  label: string;
  cost: number;
  inputEnergy: number;
  annualCost: number;
  fuelQuantity: number;
  unit: string;
}

function numberValue(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function money(value: number): string {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "GBP",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value / 100);
}

export default function HotWaterCost() {
  const [volume, setVolume] = useState("200");
  const [coldTemperature, setColdTemperature] = useState("15");
  const [hotTemperature, setHotTemperature] = useState("60");
  const [heatsPerWeek, setHeatsPerWeek] = useState("7");
  const [electricRate, setElectricRate] = useState("24");
  const [gasRate, setGasRate] = useState("7");
  const [oilRate, setOilRate] = useState("65");
  const [electricEfficiency, setElectricEfficiency] = useState("100");
  const [gasEfficiency, setGasEfficiency] = useState("90");
  const [oilEfficiency, setOilEfficiency] = useState("90");
  const [saveOpen, setSaveOpen] = useState(false);

  const litres = numberValue(volume);
  const temperatureRise = numberValue(hotTemperature) - numberValue(coldTemperature);
  const weeklyHeats = numberValue(heatsPerWeek);
  const usefulEnergy = litres * temperatureRise * WATER_SPECIFIC_HEAT_KWH_PER_LITRE_C;
  const ratesValid =
    numberValue(electricRate) > 0 &&
    numberValue(gasRate) > 0 &&
    numberValue(oilRate) > 0;
  const efficienciesValid =
    numberValue(electricEfficiency) > 0 &&
    numberValue(gasEfficiency) > 0 &&
    numberValue(oilEfficiency) > 0 &&
    numberValue(electricEfficiency) <= 100 &&
    numberValue(gasEfficiency) <= 100 &&
    numberValue(oilEfficiency) <= 100;
  const isValid = litres > 0 && temperatureRise > 0 && ratesValid && efficienciesValid;

  const fuelResults: FuelResult[] = isValid
    ? ([
        {
          fuel: "electric",
          label: "Electric",
          inputEnergy: usefulEnergy / (numberValue(electricEfficiency) / 100),
          cost: usefulEnergy / (numberValue(electricEfficiency) / 100) * numberValue(electricRate),
          annualCost: 0,
          fuelQuantity: usefulEnergy / (numberValue(electricEfficiency) / 100),
          unit: "kWh",
        },
        {
          fuel: "gas",
          label: "Gas",
          inputEnergy: usefulEnergy / (numberValue(gasEfficiency) / 100),
          cost: usefulEnergy / (numberValue(gasEfficiency) / 100) * numberValue(gasRate),
          annualCost: 0,
          fuelQuantity: usefulEnergy / (numberValue(gasEfficiency) / 100),
          unit: "kWh",
        },
        {
          fuel: "oil",
          label: "Heating oil",
          inputEnergy: usefulEnergy / (numberValue(oilEfficiency) / 100),
          cost: usefulEnergy / (numberValue(oilEfficiency) / 100) / OIL_KWH_PER_LITRE * numberValue(oilRate),
          annualCost: 0,
          fuelQuantity: usefulEnergy / (numberValue(oilEfficiency) / 100) / OIL_KWH_PER_LITRE,
          unit: "litres",
        },
      ] satisfies FuelResult[]).map(result => ({
        ...result,
        annualCost: result.cost * Math.max(weeklyHeats, 0) * 52,
      })).sort((a, b) => a.cost - b.cost)
    : [];

  const cheapest = fuelResults[0];
  const mostExpensive = fuelResults[fuelResults.length - 1];

  function formatResult(): string {
    if (!isValid || !cheapest || !mostExpensive) return "HOT WATER HEATING COST COMPARISON\nEnter valid cylinder, tariff and efficiency values.";

    return [
      "HOT WATER HEATING COST COMPARISON",
      `Cylinder: ${litres} litres, heated from ${coldTemperature}°C to ${hotTemperature}°C`,
      `Useful heat required: ${usefulEnergy.toFixed(2)} kWh`,
      "",
      ...fuelResults.map(result =>
        `${result.label}: ${money(result.cost)} per full heat (${result.fuelQuantity.toFixed(2)} ${result.unit} used)${weeklyHeats > 0 ? `; ${money(result.annualCost)} per year at ${weeklyHeats} full-cylinder heats/week` : ""}`
      ),
      "",
      `Cheapest: ${cheapest.label} at ${money(cheapest.cost)} per full heat`,
      `Saving against ${mostExpensive.label}: ${money(mostExpensive.cost - cheapest.cost)} per full heat${weeklyHeats > 0 ? ` or ${money(mostExpensive.annualCost - cheapest.annualCost)} per year` : ""}`,
      "Tariffs exclude standing charges. Oil conversion uses 10.35 kWh/litre. Cylinder and distribution losses are excluded.",
    ].join("\n");
  }

  const fuelStyles = {
    electric: { icon: Zap, colour: "text-yellow-600", background: "bg-yellow-50" },
    gas: { icon: Flame, colour: "text-orange-600", background: "bg-orange-50" },
    oil: { icon: Droplets, colour: "text-blue-600", background: "bg-blue-50" },
  };

  return (
    <div className="max-w-7xl mx-auto p-4 md:p-6 space-y-6 pb-20">
      <SEOHead
        title="Hot Water Heating Cost Calculator — Oil vs Gas vs Electric"
        description="Compare the cost of heating a hot water cylinder with heating oil, gas or electricity using your current energy tariffs and overnight electric rate."
        canonical="https://www.tradeworkdesk.co.uk/tools/hot-water-cost"
      />
      <div>
        <Link href="/tools" className="inline-flex items-center text-sm text-muted-foreground hover:text-primary mb-4">
          <ArrowLeft className="w-4 h-4 mr-1" /> Back to Tools
        </Link>
        <h1 className="text-2xl font-bold">Hot Water Heating Cost</h1>
        <p className="text-muted-foreground text-sm mt-1">Compare oil, gas and electricity using your own tariffs</p>
      </div>

      <Card className="p-4 space-y-4">
        <h2 className="font-semibold text-sm">Cylinder Details</h2>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div>
            <Label className="text-xs">Cylinder volume (litres)</Label>
            <Input type="number" min="1" step="1" value={volume} onChange={event => setVolume(event.target.value)} />
          </div>
          <div>
            <Label className="text-xs">Starting water temp (°C)</Label>
            <Input type="number" step="1" value={coldTemperature} onChange={event => setColdTemperature(event.target.value)} />
          </div>
          <div>
            <Label className="text-xs">Target water temp (°C)</Label>
            <Input type="number" step="1" value={hotTemperature} onChange={event => setHotTemperature(event.target.value)} />
          </div>
          <div>
            <Label className="text-xs">Full heats per week</Label>
            <Input type="number" min="0" step="1" value={heatsPerWeek} onChange={event => setHeatsPerWeek(event.target.value)} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          A full heat means all of the stored water is raised through the selected temperature range. Adjust this for partial daily reheats.
        </p>
      </Card>

      <Card className="p-4 space-y-4">
        <h2 className="font-semibold text-sm">Energy Tariffs and Efficiencies</h2>
        <p className="text-xs text-muted-foreground">The starting tariffs are examples only. Replace them with the current unit rates from your bills or supplier.</p>
        <div className="grid md:grid-cols-3 gap-4">
          <div className="rounded-lg border p-4 space-y-3">
            <div className="flex items-center gap-2 font-medium"><Zap className="w-4 h-4 text-yellow-600" />Electric</div>
            <div>
              <Label className="text-xs">Electric tariff (p/kWh)</Label>
              <Input type="number" min="0.01" step="0.01" value={electricRate} onChange={event => setElectricRate(event.target.value)} />
              <p className="text-xs text-muted-foreground mt-1">Use your overnight or off-peak unit rate if that is when the immersion heats.</p>
            </div>
            <div>
              <Label className="text-xs">Heating efficiency (%)</Label>
              <Input type="number" min="1" max="100" step="1" value={electricEfficiency} onChange={event => setElectricEfficiency(event.target.value)} />
            </div>
          </div>
          <div className="rounded-lg border p-4 space-y-3">
            <div className="flex items-center gap-2 font-medium"><Flame className="w-4 h-4 text-orange-600" />Gas</div>
            <div>
              <Label className="text-xs">Gas tariff (p/kWh)</Label>
              <Input type="number" min="0.01" step="0.01" value={gasRate} onChange={event => setGasRate(event.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Boiler and coil efficiency (%)</Label>
              <Input type="number" min="1" max="100" step="1" value={gasEfficiency} onChange={event => setGasEfficiency(event.target.value)} />
            </div>
          </div>
          <div className="rounded-lg border p-4 space-y-3">
            <div className="flex items-center gap-2 font-medium"><Droplets className="w-4 h-4 text-blue-600" />Heating oil</div>
            <div>
              <Label className="text-xs">Oil price (p/litre)</Label>
              <Input type="number" min="0.01" step="0.01" value={oilRate} onChange={event => setOilRate(event.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Boiler and coil efficiency (%)</Label>
              <Input type="number" min="1" max="100" step="1" value={oilEfficiency} onChange={event => setOilEfficiency(event.target.value)} />
            </div>
          </div>
        </div>
      </Card>

      {isValid && cheapest ? (
        <>
          <Card className="p-4 md:p-6 border-emerald-200 bg-emerald-50/50">
            <div className="text-xs font-medium text-emerald-700 uppercase tracking-wide">Lowest cost option</div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="text-2xl font-bold">{cheapest.label}</h2>
              <span className="text-xl font-semibold text-emerald-700">{money(cheapest.cost)} per full heat</span>
            </div>
            <p className="text-sm text-muted-foreground mt-2">
              Heating {litres} litres by {temperatureRise}°C requires {usefulEnergy.toFixed(2)} kWh of useful heat.
              {fuelResults[1] && ` ${cheapest.label} is ${money(fuelResults[1].cost - cheapest.cost)} cheaper per heat than the next option.`}
            </p>
          </Card>

          <div className="grid md:grid-cols-3 gap-4">
            {fuelResults.map((result, index) => {
              const style = fuelStyles[result.fuel];
              const Icon = style.icon;
              const saving = result.cost - cheapest.cost;
              return (
                <Card key={result.fuel} className={`p-4 ${index === 0 ? "border-emerald-300 ring-1 ring-emerald-200" : ""}`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 font-semibold">
                      <span className={`rounded-lg p-2 ${style.background}`}><Icon className={`w-4 h-4 ${style.colour}`} /></span>
                      {result.label}
                    </div>
                    {index === 0 && <span className="text-xs font-medium text-emerald-700 bg-emerald-100 rounded-full px-2 py-0.5">Cheapest</span>}
                  </div>
                  <div className="text-3xl font-bold mt-4">{money(result.cost)}</div>
                  <div className="text-xs text-muted-foreground">per full cylinder heat</div>
                  <div className="mt-3 pt-3 border-t space-y-1 text-sm">
                    <div className="flex justify-between gap-3"><span className="text-muted-foreground">Fuel used</span><span>{result.fuelQuantity.toFixed(2)} {result.unit}</span></div>
                    <div className="flex justify-between gap-3"><span className="text-muted-foreground">Input energy</span><span>{result.inputEnergy.toFixed(2)} kWh</span></div>
                    {weeklyHeats > 0 && <div className="flex justify-between gap-3"><span className="text-muted-foreground">Annual cost</span><span>{money(result.annualCost)}</span></div>}
                    {index > 0 && weeklyHeats > 0 && <div className="flex justify-between gap-3 text-emerald-700"><span>Annual extra</span><span>+{money(saving * weeklyHeats * 52)}</span></div>}
                  </div>
                </Card>
              );
            })}
          </div>
        </>
      ) : (
        <Card className="p-4 text-sm text-amber-800 bg-amber-50 border-amber-200">
          Enter positive values for the cylinder, tariffs and efficiencies. The target temperature must be above the starting temperature, and efficiencies must not exceed 100%.
        </Card>
      )}

      <div className="flex items-start gap-2 text-xs text-muted-foreground bg-slate-50 rounded-lg p-3">
        <Info className="w-4 h-4 mt-0.5 shrink-0" />
        <p>
          Estimate only. Standing charges, immersion element power, boiler cycling, cylinder heat loss, pipe losses and maintenance are excluded.
          Heating oil is converted at 10.35 kWh per litre. Use your actual boiler or cylinder efficiency where known.
        </p>
      </div>

      <Button onClick={() => setSaveOpen(true)} disabled={!isValid} className="gap-2">
        <BookmarkPlus className="w-4 h-4" /> Save to Job
      </Button>

      <SaveToJobDialog
        open={saveOpen}
        onClose={() => setSaveOpen(false)}
        content={formatResult()}
        toolName="Hot Water Heating Cost"
      />
    </div>
  );
}
