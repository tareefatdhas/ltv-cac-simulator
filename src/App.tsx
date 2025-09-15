import React, { useEffect, useMemo, useRef, useState } from "react";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip as RTooltip, Legend, ResponsiveContainer, ReferenceLine } from "recharts";
import { motion } from "framer-motion";

/**
 * LTV & CAC Simulator — simplified mode for first-year students
 *
 * Simple mode exposes only: Price, Churn, Paid Spend, Visitor→Lead, Lead→Customer.
 * All other variables are fixed assumptions (shown in an Assumptions card).
 *
 * Advanced mode restores all controls.
 */

const currency = (n: number, code: string = "USD") =>
  !isFinite(n) || isNaN(n) ? "—" : n.toLocaleString(undefined, { style: "currency", currency: code, maximumFractionDigits: 0 });
const currency1 = (n: number, code: string = "USD") =>
  !isFinite(n) || isNaN(n) ? "—" : n.toLocaleString(undefined, { style: "currency", currency: code, maximumFractionDigits: 2 });
const currencyCompact = (n: number, code: string = "USD") =>
  !isFinite(n) || isNaN(n) ? "—" : new Intl.NumberFormat(undefined, { style: "currency", currency: code, notation: "compact", maximumFractionDigits: 1 }).format(n);

const CURRENCY_SYMBOLS: Record<string, string> = { USD: "$", THB: "฿", EUR: "€", GBP: "£", INR: "₹" };
const currencySymbol = (code: string) => CURRENCY_SYMBOLS[code] ?? code;

// Rate conversions between monthly and annual
const annualFromMonthlyRate = (monthly: number) => 1 - Math.pow(1 - clamp(monthly, 0, 1), 12);
const monthlyFromAnnualRate = (annual: number) => 1 - Math.pow(1 - clamp(annual, 0, 1), 1 / 12);
const pct = (n: number) => (!isFinite(n) || isNaN(n) ? "—" : (n * 100).toFixed(1) + "%");
const months = (n: number) => (!isFinite(n) || isNaN(n) ? "—" : n.toFixed(1) + " mo");
const ratioFmt = (n: number) => (!isFinite(n) || isNaN(n) ? "—" : n.toFixed(2) + "×");

// Static FX rates relative to USD (approximate)
const FX: Record<string, number> = {
  USD: 1,
  THB: 36,
  EUR: 0.92,
  GBP: 0.78,
  INR: 84,
};

// Clamp helper
const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);

// -------------------- Inputs --------------------
interface Inputs {
  // Revenue & retention
  price: number; // $/customer/month
  grossMargin: number; // 0..1
  churn: number; // monthly churn 0..1
  discount: number; // monthly discount rate 0..1

  // Acquisition funnel & costs (monthly)
  paidSpend: number; // $ per month on paid
  cpc: number; // cost per click
  organicVisitors: number; // visitors/month (not paid)
  visitToLead: number; // 0..1
  leadToCustomer: number; // 0..1
  fixedSalesMkt: number; // $ salaries/tools/etc per month
}

// Defaults reflect typical early SaaS (USD base)
const DEFAULTS: Inputs = {
  price: 20,
  grossMargin: 0.8,
  churn: 0.05,
  discount: 0.01, // ≈12% annual
  paidSpend: 10000,
  cpc: 2.5,
  organicVisitors: 0,
  visitToLead: 0.05,
  leadToCustomer: 0.2,
  fixedSalesMkt: 15000,
};

const SIMPLE_ASSUMPTIONS_USD: Partial<Inputs> = {
  grossMargin: 0.8,
  discount: 0.01,
  cpc: 2.5,
  organicVisitors: 0,
  fixedSalesMkt: 15000,
};

function scaleMoneyFields(values: Inputs, multiplier: number): Inputs {
  return {
    ...values,
    price: values.price * multiplier,
    paidSpend: values.paidSpend * multiplier,
    cpc: values.cpc * multiplier,
    fixedSalesMkt: values.fixedSalesMkt * multiplier,
  };
}

function getSimpleAssumptions(currency: string, preset?: string): Partial<Inputs> {
  const m = FX[currency] ?? 1;
  let cpcUSD = SIMPLE_ASSUMPTIONS_USD.cpc!;
  let organic = SIMPLE_ASSUMPTIONS_USD.organicVisitors!;
  let fixedUSD = SIMPLE_ASSUMPTIONS_USD.fixedSalesMkt!;
  let gm = SIMPLE_ASSUMPTIONS_USD.grossMargin!;

  switch (preset) {
    case "b2b_saas":
      cpcUSD = 8;
      organic = 4000;
      fixedUSD = 25000;
      break;
    case "b2c_sub":
      cpcUSD = 1.5;
      organic = 8000;
      fixedUSD = 20000;
      break;
    case "plg":
      cpcUSD = 2.0;
      organic = 10000;
      fixedUSD = 18000;
      break;
    case "spotify":
      cpcUSD = 1.2;
      organic = 20000;
      fixedUSD = 30000;
      break;
    case "netflix":
      cpcUSD = 2.0;
      organic = 25000;
      fixedUSD = 40000;
      break;
    case "m365":
      cpcUSD = 8.0;
      organic = 10000;
      fixedUSD = 35000;
      break;
    case "grab_ride":
      cpcUSD = 0.25;
      organic = 15000;
      fixedUSD = 25000;
      gm = 0.35; // lower gross margin for ride-hailing
      break;
    case "grab_food":
      cpcUSD = 0.35;
      organic = 18000;
      fixedUSD = 25000;
      gm = 0.25; // lower gross margin for food delivery
      break;
  }

  return {
    grossMargin: gm,
    discount: SIMPLE_ASSUMPTIONS_USD.discount!,
    cpc: cpcUSD * m,
    organicVisitors: organic,
    fixedSalesMkt: fixedUSD * m,
  };
}

// -------------------- Core calculations --------------------
function computeDerived(inp: Inputs) {
  const gm = clamp(inp.grossMargin, 0, 1);
  const churn = clamp(inp.churn, 0, 1);
  const discount = clamp(inp.discount, 0, 1);
  const v2l = clamp(inp.visitToLead, 0, 1);
  const l2c = clamp(inp.leadToCustomer, 0, 1);

  const paidVisitors = inp.cpc > 0 ? inp.paidSpend / inp.cpc : 0;
  const totalVisitors = paidVisitors + Math.max(0, inp.organicVisitors);
  const leads = totalVisitors * v2l;
  const newCustomers = leads * l2c;

  const totalAcqCost = Math.max(0, inp.paidSpend) + Math.max(0, inp.fixedSalesMkt);
  const cac = newCustomers > 0 ? totalAcqCost / newCustomers : Infinity;

  const monthlyContribution = Math.max(0, inp.price) * gm; // contribution per active customer per month
  const denom = churn + discount; // steady-state, geometric-series approximation
  const ltv = denom > 0 ? monthlyContribution / denom : Infinity;
  const expectedLifetime = denom > 0 ? 1 / denom : Infinity; // months

  const payback = monthlyContribution > 0 ? cac / monthlyContribution : Infinity;
  const ltvOverCac = cac > 0 ? ltv / cac : Infinity;

  return {
    paidVisitors,
    totalVisitors,
    leads,
    newCustomers,
    totalAcqCost,
    cac,
    monthlyContribution,
    ltv,
    payback,
    ltvOverCac,
    expectedLifetime,
  };
}

// -------------------- Health scoring (unit economics) --------------------
type Tone = "green" | "yellow" | "orange" | "red" | "neutral";

function toneRank(t: Tone): number {
  switch (t) {
    case "green":
      return 0;
    case "yellow":
      return 1;
    case "orange":
      return 2;
    case "red":
      return 3;
    default:
      return -1;
  }
}

function toneForRatio(ratio: number): Tone {
  if (!isFinite(ratio)) return "red";
  if (ratio >= 3) return "green";
  if (ratio >= 2) return "yellow";
  if (ratio >= 1) return "orange";
  return "red";
}

function toneForPayback(paybackMonths: number): Tone {
  if (!isFinite(paybackMonths)) return "red";
  if (paybackMonths <= 12) return "green";
  if (paybackMonths <= 15) return "yellow";
  if (paybackMonths <= 18) return "orange";
  return "red";
}

function worstTone(a: Tone, b: Tone): Tone {
  return toneRank(a) >= toneRank(b) ? a : b;
}

function toneLabel(tone: Tone): string {
  switch (tone) {
    case "green":
      return "Healthy";
    case "yellow":
      return "Okay";
    case "orange":
      return "Weak";
    case "red":
      return "Broken";
    default:
      return "";
  }
}

function toneClasses(tone: Tone) {
  switch (tone) {
    case "green":
      return { container: "border-green-300 bg-green-50", value: "text-green-900", dot: "bg-green-500" } as const;
    case "yellow":
      return { container: "border-yellow-300 bg-yellow-50", value: "text-yellow-900", dot: "bg-yellow-500" } as const;
    case "orange":
      return { container: "border-orange-300 bg-orange-50", value: "text-orange-900", dot: "bg-orange-500" } as const;
    case "red":
      return { container: "border-red-300 bg-red-50", value: "text-red-900", dot: "bg-red-500" } as const;
    default:
      return { container: "border-gray-200 bg-white", value: "text-gray-900", dot: "bg-gray-300" } as const;
  }
}

// -------------------- Benchmarks for tooltips --------------------
const BENCHMARKS = {
  visitToLead: [
    { label: "B2C ecommerce", range: "1–3%" },
    { label: "B2B SaaS (typical)", range: "2–5%" },
    { label: "Self-serve/PLG", range: "3–7%" },
  ],
  leadToCustomer: [
    { label: "Cold outbound", range: "1–5%" },
    { label: "Inbound qualified", range: "10–20%" },
    { label: "Sales-qualified (SQL→Closed)", range: "20–30%" },
  ],
  churn: [
    { label: "B2C subscription", range: "5–10% / mo" },
    { label: "SMB SaaS", range: "3–7% / mo" },
    { label: "Mid-market/Enterprise", range: "1–3% / mo" },
  ],
} as const;

// -------------------- Sensitivity engine --------------------
const PARAMS_ALL: { key: keyof Inputs; label: string; kind: "money" | "rate" | "other" }[] = [
  { key: "price", label: "Price (monthly)", kind: "money" },
  { key: "grossMargin", label: "Gross margin", kind: "rate" },
  { key: "churn", label: "Churn (monthly)", kind: "rate" },
  { key: "discount", label: "Discount rate (monthly)", kind: "rate" },
  { key: "paidSpend", label: "Paid spend (monthly)", kind: "money" },
  { key: "cpc", label: "Cost per click (CPC)", kind: "money" },
  { key: "organicVisitors", label: "Organic visitors (monthly)", kind: "other" },
  { key: "visitToLead", label: "Visitor → Lead", kind: "rate" },
  { key: "leadToCustomer", label: "Lead → Customer", kind: "rate" },
  { key: "fixedSalesMkt", label: "Fixed S&M costs (monthly)", kind: "money" },
];

const PARAMS_SIMPLE_KEYS: (keyof Inputs)[] = [
  "price",
  "churn",
  "paidSpend",
  "visitToLead",
  "leadToCustomer",
];

function generateSensitivityData(inp: Inputs, target: keyof Inputs, spanPct: number) {
  const steps = 21; // 21 points
  const data = [] as { x: number; label: string; LTV: number; CAC: number; Ratio: number }[];
  const baseline = inp[target] as number;
  const minMult = 1 - spanPct;
  const maxMult = 1 + spanPct;

  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    const mult = minMult + t * (maxMult - minMult);
    const modified: Inputs = { ...inp, [target]: (inp[target] as number) * mult } as Inputs;

    if (["grossMargin", "churn", "discount", "visitToLead", "leadToCustomer"].includes(target as string)) {
      const raw = baseline * mult;
      (modified as any)[target] = clamp(raw, 0, 1);
    }

    const d = computeDerived(modified);
    data.push({ x: mult, label: (mult * 100).toFixed(0) + "%", LTV: d.ltv, CAC: d.cac, Ratio: d.ltvOverCac });
  }
  return data;
}

// -------------------- UI Elements --------------------
function InfoTooltip({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="relative inline-block group">
      <span className="inline-flex cursor-help items-center align-middle" aria-label={title} title={title}>
        <svg className="ml-1 h-4 w-4 text-gray-400 group-hover:text-gray-600" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor">
          <path d="M18 10A8 8 0 11 2 10a8 8 0 0116 0zM9 7h2V5H9v2zm0 8h2V9H9v6z" />
        </svg>
      </span>
      <div className="pointer-events-none absolute z-20 hidden w-80 -translate-x-1/2 rounded-xl border border-gray-200 bg-white p-4 text-sm md:text-base text-gray-800 shadow-xl group-hover:block left-1/2 mt-2">
        {children}
      </div>
    </div>
  );
}

function Label({ title, hint, tip }: { title: string; hint?: string; tip?: React.ReactNode }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="text-sm font-medium text-gray-800">{title}</span>
      {hint && <span className="text-xs text-gray-500">{hint}</span>}
      {tip}
    </div>
  );
}

function NumberInput({ value, onChange, min, step = 1, placeholder, disabled, prefix, suffix, focusColor = "indigo", accent = false }: { value: number; onChange: (v: number) => void; min?: number; step?: number; placeholder?: string; disabled?: boolean; prefix?: string; suffix?: string; focusColor?: "indigo" | "amber"; accent?: boolean }) {
  return (
    <div className="relative">
      {prefix && (
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-gray-500" aria-hidden>
          {prefix}
        </span>
      )}
      {suffix && (
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-500" aria-hidden>
          {suffix}
        </span>
      )}
      <input
        type="number"
        className={`w-full rounded-xl border px-3 py-2 text-sm transition-colors focus:outline-none ${
          disabled
            ? "border-gray-200 bg-gray-50 text-gray-500 cursor-not-allowed opacity-70"
            : `${
                accent
                  ? focusColor === "amber"
                    ? "border-amber-300 bg-amber-50 hover:border-amber-400"
                    : "border-indigo-300 bg-indigo-50 hover:border-indigo-400"
                  : "border-gray-300 bg-white hover:border-gray-400"
              } text-gray-900 shadow-sm ${
                focusColor === "amber"
                  ? "focus:border-amber-500 focus:ring-2 focus:ring-amber-500"
                  : "focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500"
              }`
        } ${prefix ? "pl-10" : ""} ${suffix ? "pr-12" : ""}`}
        value={Number.isFinite(value) ? value : 0}
        onChange={(e) => onChange(e.target.value === "" ? 0 : parseFloat(e.target.value))}
        min={min}
        step={step}
        placeholder={placeholder}
        disabled={disabled}
        title={disabled ? "Locked in Simple mode" : undefined}
      />
    </div>
  );
}

function RateInput({ value, onChange, step = 0.1, disabled, prefix, suffix, focusColor = "indigo", accent = false }: { value: number; onChange: (v: number) => void; step?: number; disabled?: boolean; prefix?: string; suffix?: string; focusColor?: "indigo" | "amber"; accent?: boolean }) {
  const [local, setLocal] = useState<number>(parseFloat((value * 100).toFixed(2)));
  useEffect(() => {
    setLocal(parseFloat((value * 100).toFixed(2)));
  }, [value]);
  return (
    <div className="relative">
      {prefix && (
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-gray-500" aria-hidden>
          {prefix}
        </span>
      )}
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-500" aria-hidden>
        {suffix ?? "%"}
      </span>
      <input
        type="number"
        className={`w-full rounded-xl border px-3 py-2 text-sm transition-colors focus:outline-none ${
          disabled
            ? "border-gray-200 bg-gray-50 text-gray-500 cursor-not-allowed opacity-70"
            : `${
                accent
                  ? focusColor === "amber"
                    ? "border-amber-300 bg-amber-50 hover:border-amber-400"
                    : "border-indigo-300 bg-indigo-50 hover:border-indigo-400"
                  : "border-gray-300 bg-white hover:border-gray-400"
              } text-gray-900 shadow-sm ${
                focusColor === "amber"
                  ? "focus:border-amber-500 focus:ring-2 focus:ring-amber-500"
                  : "focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500"
              }`
        } ${prefix ? "pl-10" : ""} pr-10`}
        value={local}
        onChange={(e) => {
          const raw = e.target.value === "" ? 0 : parseFloat(e.target.value);
          setLocal(raw);
          onChange(clamp(raw / 100, 0, 1));
        }}
        min={0}
        max={100}
        step={step}
        disabled={disabled}
        title={disabled ? "Locked in Simple mode" : undefined}
      />
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold text-gray-900">{value}</div>
      {sub && <div className="mt-1 text-xs text-gray-500">{sub}</div>}
    </div>
  );
}

// -------------------- Main Component --------------------
export default function LTVCACSimulator() {
  const [inp, setInp] = useState<Inputs>(DEFAULTS);
  const [sensParam, setSensParam] = useState<keyof Inputs>("churn");
  const [span, setSpan] = useState<number>(0.2); // ±20%
  const [simpleMode, setSimpleMode] = useState<boolean>(true);
  const [currencyCode, setCurrencyCode] = useState<string>("USD");
  const [preset, setPreset] = useState<string>("custom");
  const prevCurrencyRef = useRef<string>("USD");
  const [pricePer, setPricePer] = useState<"month" | "year">("month");
  const [churnPer, setChurnPer] = useState<"month" | "year">("month");

  // When switching to simple mode, enforce fixed assumptions (scaled by currency)
  const SIMPLE_ASSUMPTIONS: Partial<Inputs> = useMemo(() => getSimpleAssumptions(currencyCode, preset), [currencyCode, preset]);

  const current = useMemo<Inputs>(() => ({ ...inp, ...(simpleMode ? SIMPLE_ASSUMPTIONS : {}) } as Inputs), [inp, simpleMode, SIMPLE_ASSUMPTIONS]);

  const d = useMemo(() => computeDerived(current), [current]);
  const overallTone: "green" | "yellow" | "orange" | "red" | "neutral" = useMemo(() => {
    const t1 = toneForRatio(d.ltvOverCac);
    const t2 = toneForPayback(d.payback);
    return worstTone(t1, t2);
  }, [d]);

  const allowedParams = simpleMode ? PARAMS_ALL.filter(p => PARAMS_SIMPLE_KEYS.includes(p.key)) : PARAMS_ALL;
  const sensData = useMemo(() => generateSensitivityData(current, (allowedParams.find(p => p.key === sensParam) ? sensParam : allowedParams[0].key), span), [current, sensParam, span]);

  const reset = () => {
    const m = FX[currencyCode] ?? 1;
    setInp(scaleMoneyFields(DEFAULTS, m));
    setPreset("custom");
  };

  // Scale money inputs when currency changes to preserve economic invariants
  useEffect(() => {
    const prev = prevCurrencyRef.current;
    if (prev !== currencyCode) {
      const from = FX[prev] ?? 1;
      const to = FX[currencyCode] ?? 1;
      const mult = to / from;
      setInp((v) => scaleMoneyFields(v, mult));
      prevCurrencyRef.current = currencyCode;
    }
  }, [currencyCode]);

  const applyPreset = (name: string) => {
    setPreset(name);
    const m = FX[currencyCode] ?? 1;
    if (name === "b2b_saas") {
      setInp((prev) => ({
        ...prev,
        price: 50 * m,
        churn: 0.03,
        paidSpend: 20000 * m,
        visitToLead: 0.04,
        leadToCustomer: 0.25,
        // CPC/Organic/Fixed handled via SIMPLE_ASSUMPTIONS
      }));
    } else if (name === "b2c_sub") {
      setInp((prev) => ({
        ...prev,
        price: 12 * m,
        churn: 0.08,
        paidSpend: 15000 * m,
        visitToLead: 0.03,
        leadToCustomer: 0.15,
      }));
    } else if (name === "plg") {
      setInp((prev) => ({
        ...prev,
        price: 20 * m,
        churn: 0.04,
        paidSpend: 8000 * m,
        visitToLead: 0.06,
        leadToCustomer: 0.18,
      }));
    } else if (name === "spotify") {
      setInp((prev) => ({
        ...prev,
        price: 10.99 * m,
        churn: 0.04,
        paidSpend: 250000 * m,
        visitToLead: 0.05,
        leadToCustomer: 0.18,
      }));
    } else if (name === "netflix") {
      setInp((prev) => ({
        ...prev,
        price: 15.49 * m,
        churn: 0.03,
        paidSpend: 400000 * m,
        visitToLead: 0.045,
        leadToCustomer: 0.2,
      }));
    } else if (name === "m365") {
      setInp((prev) => ({
        ...prev,
        price: 12 * m,
        churn: 0.02,
        paidSpend: 120000 * m,
        visitToLead: 0.035,
        leadToCustomer: 0.22,
      }));
    } else if (name === "grab_ride") {
      setInp((prev) => ({
        ...prev,
        price: 5 * m, // higher effective ARPU proxy per active user
        churn: 0.12,
        paidSpend: 300000 * m,
        visitToLead: 0.06,
        leadToCustomer: 0.12,
      }));
    } else if (name === "grab_food") {
      setInp((prev) => ({
        ...prev,
        price: 8 * m, // higher ARPU proxy for frequent orders
        churn: 0.15,
        paidSpend: 500000 * m,
        visitToLead: 0.05,
        leadToCustomer: 0.1,
      }));
    }
  };

  return (
    <div className="mx-auto max-w-7xl p-6">
      <div className="mb-2 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <motion.h1 initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }} className="text-3xl font-bold tracking-tight">
          LTV & CAC Simulator
        </motion.h1>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-gray-700">Currency</label>
          <select
            className="rounded-xl border border-gray-300 bg-white px-3 py-1 text-sm"
            value={currencyCode}
            onChange={(e) => setCurrencyCode(e.target.value)}
          >
            <option value="USD">USD</option>
            <option value="THB">THB</option>
            <option value="EUR">EUR</option>
            <option value="GBP">GBP</option>
            <option value="INR">INR</option>
          </select>
          <label className="ml-3 text-xs text-gray-700">Preset</label>
          <select
            className="rounded-xl border border-gray-300 bg-white px-3 py-1 text-sm"
            value={preset}
            onChange={(e) => applyPreset(e.target.value)}
          >
            <option value="custom">Custom</option>
            <option value="b2b_saas">B2B SaaS</option>
            <option value="b2c_sub">B2C Subscription</option>
            <option value="plg">PLG</option>
            <option value="spotify">Spotify (example)</option>
            <option value="netflix">Netflix (example)</option>
            <option value="m365">Microsoft 365 (example)</option>
            <option value="grab_ride">Grab (Ride-hailing)</option>
            <option value="grab_food">GrabFood (Food delivery)</option>
          </select>
        </div>
      </div>
      <p className="mb-6 text-sm text-gray-600">Enter monthly values. In Simple mode, key assumptions are fixed to reduce cognitive load.</p>

      {/* Layout */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Inputs */}
        <div className="lg:col-span-1">
          <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-semibold">Inputs</h2>
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-gray-700">
                  <input type="checkbox" checked={simpleMode} onChange={(e) => setSimpleMode(e.target.checked)} /> Simple mode
                </label>
                <div className="inline-flex overflow-hidden rounded-xl border border-gray-300 text-xs">
                  <button
                    className={`px-3 py-1 ${pricePer === "month" && churnPer === "month" ? "bg-gray-100 text-gray-900" : "bg-white text-gray-700"}`}
                    onClick={() => {
                      if (pricePer === "year") {
                        setInp({ ...inp, price: Math.max(0, inp.price / 12), churn: monthlyFromAnnualRate(inp.churn) });
                      }
                      setPricePer("month");
                      setChurnPer("month");
                    }}
                  >
                    per month
                  </button>
                  <button
                    className={`border-l border-gray-300 px-3 py-1 ${pricePer === "year" && churnPer === "year" ? "bg-gray-100 text-gray-900" : "bg-white text-gray-700"}`}
                    onClick={() => {
                      if (pricePer === "month") {
                        setInp({ ...inp, price: Math.max(0, inp.price * 12), churn: annualFromMonthlyRate(inp.churn) });
                      }
                      setPricePer("year");
                      setChurnPer("year");
                    }}
                  >
                    per year
                  </button>
                </div>
                <button onClick={reset} className="rounded-xl border border-gray-300 px-3 py-1 text-xs hover:bg-gray-50">Reset defaults</button>
              </div>
            </div>

            <div className="space-y-4">
              <div>
                <Label title={`Price (per customer per ${pricePer})`} />
                <NumberInput accent focusColor="amber" prefix={currencySymbol(currencyCode)} value={pricePer === "month" ? inp.price : inp.price * 12} onChange={(v) => setInp({ ...inp, price: Math.max(0, pricePer === "month" ? v : v / 12) })} min={0} step={1} />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label title="Gross margin" hint="%" />
                  <RateInput suffix="%" value={simpleMode ? SIMPLE_ASSUMPTIONS.grossMargin! : inp.grossMargin} onChange={(v) => setInp({ ...inp, grossMargin: v })} disabled={simpleMode} />
                </div>
                <div>
                  <Label
                    title={`Churn (${churnPer})`}
                    hint="%"
                    tip={
                      <InfoTooltip title="Typical churn benchmarks">
                        <div className="font-semibold">Churn</div>
                        <ul className="mt-1 list-inside list-disc space-y-1">
                          {BENCHMARKS.churn.map((b) => (
                            <li key={b.label}><span className="text-gray-800">{b.label}:</span> {b.range}</li>
                          ))}
                        </ul>
                        <div className="mt-2 text-[10px] text-gray-500">Lower is better; retain more customers.</div>
                      </InfoTooltip>
                    }
                  />
                  <RateInput accent focusColor="amber" suffix="%" value={churnPer === "month" ? inp.churn : annualFromMonthlyRate(inp.churn)} onChange={(v) => setInp({ ...inp, churn: churnPer === "month" ? v : monthlyFromAnnualRate(v) })} />
                </div>
              </div>

              <div>
                <Label title="Discount rate (monthly)" hint="%" />
                <RateInput suffix="%" value={simpleMode ? SIMPLE_ASSUMPTIONS.discount! : inp.discount} onChange={(v) => setInp({ ...inp, discount: v })} disabled={simpleMode} />
              </div>

              <div className="mt-4 border-t pt-4">
                <h3 className="mb-2 text-sm font-semibold text-gray-700">Acquisition funnel & costs (monthly)</h3>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label title="Paid spend" />
                    <NumberInput prefix={currencySymbol(currencyCode)} suffix="/ mo" value={inp.paidSpend} onChange={(v) => setInp({ ...inp, paidSpend: Math.max(0, v) })} min={0} step={100} />
                  </div>
                  <div>
                    <Label title="Cost per click (CPC)" />
                    <NumberInput prefix={currencySymbol(currencyCode)} suffix="/ click" value={simpleMode ? SIMPLE_ASSUMPTIONS.cpc! : inp.cpc} onChange={(v) => setInp({ ...inp, cpc: Math.max(0.01, v) })} min={0.01} step={0.01} disabled={simpleMode} />
                  </div>
                </div>
                <div className="mt-1 text-[11px] text-gray-500">Paid visitors ≈ Paid spend ÷ CPC = {Math.round(d.paidVisitors).toLocaleString()} / mo</div>

                <div className="mt-3">
                  <Label title="Organic visitors per month" />
                  <NumberInput suffix="/ mo" value={simpleMode ? SIMPLE_ASSUMPTIONS.organicVisitors! : inp.organicVisitors} onChange={(v) => setInp({ ...inp, organicVisitors: Math.max(0, v) })} min={0} step={100} disabled={simpleMode} />
                </div>
                <div className="mt-1 text-[11px] text-gray-500">Total visitors / mo ≈ Paid visitors + Organic visitors = {Math.round(d.totalVisitors).toLocaleString()}</div>

                <div className="mt-3 grid grid-cols-2 gap-4">
                  <div>
                    <Label
                      title="Visitor → Lead"
                      hint="%"
                      tip={
                        <InfoTooltip title="Typical V→L benchmarks">
                          <div className="font-semibold">Visitor → Lead</div>
                          <ul className="mt-1 list-inside list-disc space-y-1">
                            {BENCHMARKS.visitToLead.map((b) => (
                              <li key={b.label}><span className="text-gray-800">{b.label}:</span> {b.range}</li>
                            ))}
                          </ul>
                          <div className="mt-2 text-[10px] text-gray-500">Ranges vary by channel and offer.</div>
                        </InfoTooltip>
                      }
                    />
                    <RateInput accent focusColor="amber" suffix="%" value={inp.visitToLead} onChange={(v) => setInp({ ...inp, visitToLead: v })} />
                  </div>
                  <div>
                    <Label
                      title="Lead → Customer"
                      hint="%"
                      tip={
                        <InfoTooltip title="Typical L→C benchmarks">
                          <div className="font-semibold">Lead → Customer</div>
                          <ul className="mt-1 list-inside list-disc space-y-1">
                            {BENCHMARKS.leadToCustomer.map((b) => (
                              <li key={b.label}><span className="text-gray-800">{b.label}:</span> {b.range}</li>
                            ))}
                          </ul>
                          <div className="mt-2 text-[10px] text-gray-500">Assumes leads are qualified at each stage.</div>
                        </InfoTooltip>
                      }
                    />
                    <RateInput accent focusColor="amber" suffix="%" value={inp.leadToCustomer} onChange={(v) => setInp({ ...inp, leadToCustomer: v })} />
                  </div>
                </div>

                <div className="mt-3">
                  <Label title="Fixed sales & marketing costs" />
                  <NumberInput prefix={currencySymbol(currencyCode)} suffix="/ mo" value={simpleMode ? SIMPLE_ASSUMPTIONS.fixedSalesMkt! : inp.fixedSalesMkt} onChange={(v) => setInp({ ...inp, fixedSalesMkt: Math.max(0, v) })} min={0} step={100} disabled={simpleMode} />
                </div>
              </div>
            </div>
          </div>

          {/* Assumptions (only shown when simple mode) */}
          {simpleMode && (
            <div className="mt-6 rounded-2xl border border-gray-200 bg-white p-4 text-sm text-gray-700 shadow-sm">
              <h3 className="mb-2 text-sm font-semibold">Assumptions (locked)</h3>
              <ul className="list-inside list-disc space-y-1">
                <li>Gross margin: {pct(SIMPLE_ASSUMPTIONS.grossMargin!)} </li>
                <li>Discount rate: {pct(SIMPLE_ASSUMPTIONS.discount!)} per month (~12% annual)</li>
                <li>CPC: {currency1(SIMPLE_ASSUMPTIONS.cpc!, currencyCode)} </li>
                <li>Organic visitors: {Math.round(SIMPLE_ASSUMPTIONS.organicVisitors!).toLocaleString()} / mo</li>
                <li>Fixed Sales & Marketing: {currency(Math.round(SIMPLE_ASSUMPTIONS.fixedSalesMkt!), currencyCode)} / mo</li>
              </ul>
            </div>
          )}

          {/* Formula card */}
          <div className="mt-6 rounded-2xl border border-gray-200 bg-white p-4 text-sm text-gray-700 shadow-sm">
            <h3 className="mb-2 text-sm font-semibold">Formulas</h3>
            <ul className="list-inside list-disc space-y-1">
              <li>LTV = (Price × Gross Margin) ÷ (Churn + Discount)</li>
              <li>CAC = (Paid Spend + Fixed S&M Costs) ÷ New Customers</li>
              <li>New Customers = Visitors × (Visitor→Lead) × (Lead→Customer)</li>
              <li>Visitors = (Paid Spend ÷ CPC) + Organic Visitors</li>
              <li>Payback (months) = CAC ÷ (Price × Gross Margin)</li>
            </ul>
          </div>
        </div>

        {/* Outputs */}
        <div className="lg:col-span-2">
          {/* KPI summary with tone banner */}
          <div className="mb-3 rounded-xl border border-gray-200 bg-white p-3 text-xs text-gray-700">
            <div className="flex items-center gap-2">
              <span className={`inline-block h-2 w-2 rounded-full ${toneClasses(overallTone).dot}`}></span>
              <span className="font-medium">Unit economics status:</span>
              <span>{toneLabel(overallTone)}</span>
              <span className="text-gray-400">•</span>
              <span>{d.ltvOverCac >= 3 ? "LTV/CAC ≥ 3×" : "LTV/CAC < 3×"}</span>
              <span className="text-gray-400">•</span>
              <span>{d.payback <= 12 ? "Payback ≤ 12 mo" : "Payback > 12 mo"}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
            <div className={`rounded-2xl border p-4 shadow-sm ${toneClasses(toneForRatio(d.ltvOverCac)).container}`}>
              <div className="text-xs text-gray-600">LTV</div>
              <div className={`mt-1 text-2xl font-semibold ${toneClasses(toneForRatio(d.ltvOverCac)).value}`}>{currencyCompact(Math.round(d.ltv), currencyCode)}</div>
              <div className="mt-1 text-xs text-gray-600">{currency1(d.monthlyContribution, currencyCode)} / mo contribution</div>
            </div>

            <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
              <div className="text-xs text-gray-500">CAC</div>
              <div className="mt-1 text-2xl font-semibold text-gray-900">{currencyCompact(Math.round(d.cac), currencyCode)}</div>
              <div className="mt-1 text-xs text-gray-500">{Math.round(d.newCustomers).toLocaleString()} new customers / mo</div>
            </div>

            <div className={`rounded-2xl border p-4 shadow-sm ${toneClasses(toneForRatio(d.ltvOverCac)).container}`}>
              <div className="text-xs text-gray-600">LTV/CAC</div>
              <div className={`mt-1 text-2xl font-semibold ${toneClasses(toneForRatio(d.ltvOverCac)).value}`}>{ratioFmt(d.ltvOverCac)}</div>
              <div className="mt-1 text-xs text-gray-600">{d.ltvOverCac < 3 ? "Below 3× target" : "Healthy"}</div>
            </div>

            <div className={`rounded-2xl border p-4 shadow-sm ${toneClasses(toneForPayback(d.payback)).container}`}>
              <div className="text-xs text-gray-600">Payback</div>
              <div className={`mt-1 text-2xl font-semibold ${toneClasses(toneForPayback(d.payback)).value}`}>{months(d.payback)}</div>
              <div className="mt-1 text-xs text-gray-600">{d.payback <= 12 ? "≤ 12 mo target" : "> 12 mo"}</div>
            </div>

            <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
              <div className="text-xs text-gray-500">Expected lifetime</div>
              <div className="mt-1 text-2xl font-semibold text-gray-900">{months(d.expectedLifetime)}</div>
              <div className="mt-1 text-xs text-gray-500">= 1 / (Churn + Discount)</div>
            </div>
          </div>

          {/* Funnel snapshot */}
          <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
              <div className="text-xs text-gray-500">Visitors / mo</div>
              <div className="mt-1 text-2xl font-semibold">{Math.round(d.totalVisitors).toLocaleString()}</div>
              <div className="mt-1 text-xs text-gray-500">Paid: {Math.round(d.paidVisitors).toLocaleString()}</div>
            </div>
            <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
              <div className="text-xs text-gray-500">Leads / mo</div>
              <div className="mt-1 text-2xl font-semibold">{Math.round(d.leads).toLocaleString()}</div>
              <div className="mt-1 text-xs text-gray-500">V→L: {pct(current.visitToLead)}</div>
            </div>
            <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
              <div className="text-xs text-gray-500">New customers / mo</div>
              <div className="mt-1 text-2xl font-semibold">{Math.round(d.newCustomers).toLocaleString()}</div>
              <div className="mt-1 text-xs text-gray-500">L→C: {pct(current.leadToCustomer)}</div>
            </div>
          </div>

          {/* Sensitivity controls */}
          <div className="mt-6 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <h3 className="text-md font-semibold">Sensitivity explorer</h3>
              <div className="flex items-center gap-2">
                <span className="text-sm text-gray-700">Parameter</span>
                <select
                  className="rounded-xl border border-gray-300 bg-white px-3 py-1 text-sm"
                  value={sensParam as string}
                  onChange={(e) => setSensParam(e.target.value as keyof Inputs)}
                >
                  {(allowedParams).map((p) => (
                    <option key={p.key as string} value={p.key as string}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-sm text-gray-700">Range</span>
                <select
                  className="rounded-xl border border-gray-300 bg-white px-3 py-1 text-sm"
                  value={span}
                  onChange={(e) => setSpan(parseFloat(e.target.value))}
                >
                  <option value={0.1}>±10%</option>
                  <option value={0.2}>±20%</option>
                  <option value={0.3}>±30%</option>
                  <option value={0.5}>±50%</option>
                </select>
              </div>
            </div>

            {/* Chart: Dollars */}
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={sensData} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} tickFormatter={(v) => (isFinite(v) ? new Intl.NumberFormat(undefined, { style: "currency", currency: currencyCode, notation: "compact", maximumFractionDigits: 1 }).format(Math.round(v as number)) : "∞")} />
                  <RTooltip formatter={(v: any, name: any) => (name === "Ratio" ? ratioFmt(v as number) : currency(Math.round(v as number), currencyCode))} />
                  <Legend />
                  <ReferenceLine x={"100%"} stroke="#999" strokeDasharray="4 4" />
                  <Line type="monotone" dataKey="LTV" stroke="#2563eb" dot={false} strokeWidth={2} />
                  <Line type="monotone" dataKey="CAC" stroke="#10b981" dot={false} strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>

            {/* Chart: Ratio */}
            <div className="mt-6 h-56 w-full">
              <ResponsiveContainer width="100%">
                <LineChart data={sensData} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} tickFormatter={(v) => (isFinite(v) ? v.toFixed(1) + "×" : "∞")} />
                  <RTooltip formatter={(v: any) => ratioFmt(v as number)} />
                  <Legend />
                  <ReferenceLine x={"100%"} stroke="#999" strokeDasharray="4 4" />
                  <Line type="monotone" dataKey="Ratio" stroke="#f59e0b" dot={false} strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Teaching notes */}
          <div className="mt-6 rounded-2xl border border-gray-200 bg-white p-4 text-sm text-gray-700 shadow-sm">
            <h3 className="mb-2 text-sm font-semibold">Teaching notes</h3>
            <ul className="list-inside list-disc space-y-1">
              <li>Target LTV/CAC ≥ 3× and payback ≤ 12 months.</li>
              <li>Churn and gross margin strongly influence LTV.</li>
              <li>CAC depends on spend and conversion; fixes in conversion often beat more spend.</li>
              <li>Discount rate approximates risk/time value; higher earlier-stage.</li>
              <li>Use the sensitivity explorer for "what if" questions.</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
