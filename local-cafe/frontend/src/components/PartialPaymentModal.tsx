import { useEffect, useState } from "react";
import { Banknote, Smartphone, Split } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

function formatINR(value: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(value);
}

function roundTwo(value: number) {
  return Math.round(value * 100) / 100;
}

export function PartialPaymentModal({
  open,
  onOpenChange,
  totalAmount,
  initialUpiAmount,
  initialCashAmount,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  totalAmount: number;
  initialUpiAmount?: number;
  initialCashAmount?: number;
  onApply: (split: { upiAmount: number; cashAmount: number }) => void;
}) {
  const payable = roundTwo(Math.max(0, totalAmount));
  const [upiInput, setUpiInput] = useState("");
  const [cashInput, setCashInput] = useState("");

  useEffect(() => {
    if (!open) return;
    const initUpi = initialUpiAmount ?? 0;
    const initCash = initialCashAmount ?? 0;
    if (Math.abs(initUpi + initCash - payable) <= 0.05 && (initUpi > 0 || initCash > 0)) {
      setUpiInput(String(initUpi));
      setCashInput(String(initCash));
    } else {
      const halfUpi = roundTwo(payable / 2);
      const restCash = roundTwo(Math.max(0, payable - halfUpi));
      setUpiInput(String(halfUpi));
      setCashInput(String(restCash));
    }
  }, [open, payable, initialUpiAmount, initialCashAmount]);

  const upiVal = upiInput === "" ? NaN : Number(upiInput);
  const cashVal = cashInput === "" ? NaN : Number(cashInput);
  const enteredSum =
    Number.isFinite(upiVal) && Number.isFinite(cashVal) ? roundTwo(upiVal + cashVal) : NaN;
  const diff = Number.isFinite(enteredSum) ? roundTwo(payable - enteredSum) : NaN;
  const isValid =
    Number.isFinite(upiVal) &&
    Number.isFinite(cashVal) &&
    upiVal >= 0 &&
    cashVal >= 0 &&
    Math.abs(diff) <= 0.05;

  function handleUpiChange(raw: string) {
    setUpiInput(raw);
    if (raw === "") {
      setCashInput(String(payable));
      return;
    }
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) {
      const remainingCash = roundTwo(Math.max(0, payable - parsed));
      setCashInput(String(remainingCash));
    }
  }

  function handleCashChange(raw: string) {
    setCashInput(raw);
    if (raw === "") {
      setUpiInput(String(payable));
      return;
    }
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) {
      const remainingUpi = roundTwo(Math.max(0, payable - parsed));
      setUpiInput(String(remainingUpi));
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!isValid) return;
    onApply({ upiAmount: roundTwo(upiVal), cashAmount: roundTwo(cashVal) });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="font-serif text-lg flex items-center gap-2">
            <Split className="h-5 w-5 text-[#8E6314]" />
            Split Payment (UPI + Cash)
          </DialogTitle>
          <DialogDescription className="text-xs">
            Enter how much was collected via UPI and Cash for this bill.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 pt-1">
          <div className="rounded-xl border border-[#ECD7A9] bg-[#FAF3E6]/70 px-3.5 py-2.5 flex items-center justify-between text-xs">
            <span className="font-medium text-[#5E544B]">Payable Bill Total</span>
            <span className="text-base font-bold tabular-nums text-foreground">
              {formatINR(payable)}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3">
            <div className="space-y-1.5">
              <label
                htmlFor="partialUpiAmount"
                className="text-xs font-semibold text-foreground flex items-center gap-1.5"
              >
                <Smartphone size={13} className="text-[#8E6314]" />
                UPI Amount (₹)
              </label>
              <input
                id="partialUpiAmount"
                type="number"
                min="0"
                step="0.01"
                autoFocus
                value={upiInput}
                onChange={(e) => handleUpiChange(e.target.value)}
                placeholder="0"
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm font-semibold tabular-nums text-foreground focus:outline-none focus:ring-2 focus:ring-[#B58428]/30"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="partialCashAmount"
                className="text-xs font-semibold text-foreground flex items-center gap-1.5"
              >
                <Banknote size={13} className="text-emerald-700" />
                Cash Amount (₹)
              </label>
              <input
                id="partialCashAmount"
                type="number"
                min="0"
                step="0.01"
                value={cashInput}
                onChange={(e) => handleCashChange(e.target.value)}
                placeholder="0"
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm font-semibold tabular-nums text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
              />
            </div>
          </div>

          <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs flex items-center justify-between tabular-nums">
            <span className="text-muted-foreground">UPI + Cash Total</span>
            {isValid ? (
              <span className="font-semibold text-emerald-700">
                {formatINR(enteredSum)} (Balanced)
              </span>
            ) : (
              <span className="font-semibold text-rose-700">
                {!Number.isFinite(diff)
                  ? "Enter both amounts"
                  : diff > 0
                  ? `Remaining ${formatINR(diff)}`
                  : `Exceeds total by ${formatINR(Math.abs(diff))}`}
              </span>
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
              className="text-xs"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!isValid}
              className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
            >
              Apply Split
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
