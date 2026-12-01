import { useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
} from "lucide-react";
import {
  CsvImportResult,
  importMenuCsv,
  importRawMaterialsCsv,
  importRecipesCsv,
} from "@/lib/api";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

export type CsvImportKind = "menu" | "raw_materials" | "recipes";

interface TemplateSpec {
  title: string;
  subtitle: string;
  filename: string;
  csvContent: string;
  optionsGuide: { field: string; values: string }[];
  upload: (file: File) => Promise<CsvImportResult>;
}

const TEMPLATES: Record<CsvImportKind, TemplateSpec> = {
  menu: {
    title: "Import Menu Items (CSV)",
    subtitle:
      "Categories are automatically matched or created by name. Existing dishes in the same category update automatically.",
    filename: "kusum-kunja-menu-template.csv",
    upload: importMenuCsv,
    csvContent: [
      "# MENU CSV IMPORT GUIDE — Lines starting with # are automatically ignored",
      "# REQUIRED: name | category (auto-created if new) | price (or sizes)",
      "# BOOLEANS (true/false or yes/no): available (default true) | is_veg (true=Veg, false=Non-Veg, default true) | is_bestseller (default false) | is_spicy (default false) | track_inventory (default false)",
      "# SIZES OPTION: Leave blank for single price, OR use Label:Price separated by | (example: Regular:149|Large:199)",
      "# STOCK UNITS (when track_inventory=true): portions, pieces, packs, cups, kg, g, litres, ml (default portions)",
      "# IMAGE_URL: Optional /uploads/filename.jpg or https://... URL",
      "name,category,price,description,available,is_veg,is_bestseller,is_spicy,sort_order,sizes,track_inventory,inventory_quantity,inventory_unit,low_stock_threshold,image_url",
      'Cappuccino,Coffee,149,"Espresso with steamed milk and silky foam",true,true,true,false,1,"Regular:149|Large:199",false,0,portions,5,',
      'Iced Mocha,Coffee,159,"Chilled espresso blended with chocolate and milk",true,true,false,false,2,,false,0,portions,5,',
      'Chicken Momo,Momo,169,"Steamed dumplings served with spicy red chutney",true,false,true,true,1,,true,30,plates,5,',
    ].join("\r\n"),
    optionsGuide: [
      { field: "name, category, price", values: "Required (category auto-created if not present)" },
      { field: "available, is_veg, is_bestseller, is_spicy", values: "true / false (also yes / no, 1 / 0)" },
      { field: "sizes", values: "Optional variants: Regular:149|Large:199 or JSON array" },
      { field: "track_inventory, inventory_quantity, inventory_unit, low_stock_threshold", values: "Optional stock tracking (units: portions, pieces, packs, cups, etc.)" },
      { field: "sort_order, description, image_url", values: "Optional number / text / safe URL (/uploads/... or https://...)" },
    ],
  },
  raw_materials: {
    title: "Import Raw Materials (CSV)",
    subtitle:
      "Creates new ingredients/supplies or updates matching ones by SKU or Name (including stock audit entries).",
    filename: "kusum-kunja-raw-materials-template.csv",
    upload: importRawMaterialsCsv,
    csvContent: [
      "# RAW MATERIALS CSV IMPORT GUIDE — Lines starting with # are automatically ignored",
      "# REQUIRED: name | base_unit",
      "# ALL ALLOWED base_unit VALUES: kg | g | litres | ml | pieces | packs | portions",
      "# CATEGORY OPTIONS: Meat & Poultry | Dairy & Cheese | Fresh Produce | Coffee & Tea | Bakery & Flour | Dry Goods & Spices | Packaging & Disposables | Cleaning & Supplies | Beverage Syrups | Other",
      "# EXPIRY_DATE FORMAT: Optional YYYY-MM-DD (example: 2027-06-30)",
      "name,category,sku,base_unit,current_stock,low_stock_threshold,unit_cost,supplier,batch_number,expiry_date",
      "Arabica Coffee Beans,Coffee & Tea,RM-COF-01,kg,10,2,720,Blue Tokai Roasters,BATCH-2026-A,2027-06-30",
      "Whole Milk,Dairy & Cheese,RM-MLK-01,litres,20,5,68,Amul Dairy,,",
      "Takeaway Paper Cups (250ml),Packaging & Disposables,RM-CUP-250,pieces,500,100,4.5,EcoPack India,,",
    ].join("\r\n"),
    optionsGuide: [
      { field: "name, base_unit", values: "Required. Allowed base_unit: kg, g, litres, ml, pieces, packs, portions" },
      { field: "category", values: "Meat & Poultry, Dairy & Cheese, Fresh Produce, Coffee & Tea, Bakery & Flour, Dry Goods & Spices, Packaging & Disposables, Cleaning & Supplies, Beverage Syrups, Other" },
      { field: "sku, supplier, batch_number", values: "Optional text (SKU matches existing items on re-import)" },
      { field: "current_stock, low_stock_threshold, unit_cost", values: "Optional numeric values (current_stock >= 0, default threshold 2)" },
      { field: "expiry_date", values: "Optional date in YYYY-MM-DD format" },
    ],
  },
  recipes: {
    title: "Import Dish Recipes Mapping (CSV)",
    subtitle:
      "Links menu dishes to raw material quantities per serving so stock auto-deducts on every order.",
    filename: "kusum-kunja-recipes-template.csv",
    upload: importRecipesCsv,
    csvContent: [
      "# DISH RECIPES MAPPING CSV GUIDE — Import Menu and Raw Materials first",
      "# REQUIRED: menu_item (exact dish name) | raw_material (exact ingredient name or SKU) | quantity (> 0) | unit",
      "# ALLOWED unit VALUES: kg | g (for mass stock) | litres | ml (for liquid stock) | pieces | packs | portions",
      "# TIP: Multiple rows with the same menu_item automatically combine into that dish's full recipe",
      "menu_item,raw_material,quantity,unit,notes",
      "Cappuccino,Arabica Coffee Beans,18,g,Double espresso shot",
      "Cappuccino,Whole Milk,180,ml,Steamed milk & microfoam",
      "Cappuccino,Takeaway Paper Cups (250ml),1,pieces,Default cup",
    ].join("\r\n"),
    optionsGuide: [
      { field: "menu_item", values: "Exact Menu Item name (e.g. Cappuccino)" },
      { field: "raw_material", values: "Exact Raw Material name or SKU (e.g. Whole Milk)" },
      { field: "quantity, unit", values: "Amount per 1 dish serving; unit must match dimension (kg/g, litres/ml, or discrete)" },
      { field: "notes", values: "Optional preparation note" },
    ],
  },
};

export function CsvImportDialog({
  open,
  onOpenChange,
  defaultKind,
  allowRecipeSwitch = false,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultKind: CsvImportKind;
  allowRecipeSwitch?: boolean;
  onImported: () => void;
}) {
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [kind, setKind] = useState<CsvImportKind>(defaultKind);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<CsvImportResult | null>(null);

  const spec = TEMPLATES[kind];

  const handleDownloadTemplate = () => {
    const csvWithBom = "\uFEFF" + spec.csvContent;
    const url = URL.createObjectURL(new Blob([csvWithBom], { type: "text/csv;charset=utf-8;" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = spec.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast({
      title: "Template downloaded",
      description: `${spec.filename} includes all columns and valid options.`,
    });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setImporting(true);
    setResult(null);
    try {
      const res = await spec.upload(file);
      setResult(res);
      onImported();
      const summaryParts = [
        res.created ? `${res.created} created` : null,
        res.updated ? `${res.updated} updated` : null,
        res.categoriesCreated ? `${res.categoriesCreated} new categories` : null,
        res.recipesSaved ? `${res.recipesSaved} recipes saved (${res.ingredientLinks || 0} ingredients)` : null,
      ].filter(Boolean);
      toast({
        title: "CSV import completed",
        description: summaryParts.length > 0 ? summaryParts.join(" · ") : "Processed CSV rows.",
      });
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "CSV import failed",
        description: err.message,
      });
    } finally {
      setImporting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!importing) {
          if (nextOpen) {
            setKind(defaultKind);
            setResult(null);
          }
          onOpenChange(nextOpen);
        }
      }}
    >
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-serif">
            <FileSpreadsheet className="h-5 w-5 text-[#8E6314]" />
            {spec.title}
          </DialogTitle>
          <DialogDescription>{spec.subtitle}</DialogDescription>
        </DialogHeader>

        {allowRecipeSwitch && (
          <div className="flex gap-1.5 rounded-lg bg-muted/60 p-1 border border-border/70">
            <button
              type="button"
              onClick={() => {
                setKind("raw_materials");
                setResult(null);
              }}
              className={`flex-1 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                kind === "raw_materials"
                  ? "bg-card text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              1. Raw Materials &amp; Stock
            </button>
            <button
              type="button"
              onClick={() => {
                setKind("recipes");
                setResult(null);
              }}
              className={`flex-1 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                kind === "recipes"
                  ? "bg-card text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              2. Dish Recipes Mapping
            </button>
          </div>
        )}

        {/* Primary Action Buttons: Download Template & Upload CSV */}
        <div className="grid gap-2.5 sm:grid-cols-2">
          <Button
            type="button"
            variant="outline"
            onClick={handleDownloadTemplate}
            disabled={importing}
            className="h-10 justify-center gap-2 border-[#ECD7A9] bg-[#FBF7EF] text-[#6E4C10] hover:bg-[#FAF3E6]"
          >
            <Download className="h-4 w-4" />
            Download CSV Template
          </Button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={handleFileChange}
          />
          <Button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={importing}
            className="h-10 justify-center gap-2"
          >
            {importing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Importing...
              </>
            ) : (
              <>
                <Upload className="h-4 w-4" />
                Select CSV &amp; Import
              </>
            )}
          </Button>
        </div>

        {/* All Possible Options Reference */}
        <div className="rounded-lg border border-border/70 bg-muted/30 p-3 space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            Template Columns &amp; All Allowed Options
          </p>
          <div className="space-y-1.5 text-xs">
            {spec.optionsGuide.map((row) => (
              <div key={row.field} className="grid grid-cols-1 sm:grid-cols-12 gap-1">
                <span className="sm:col-span-5 font-mono text-[11px] font-semibold text-foreground break-words">
                  {row.field}
                </span>
                <span className="sm:col-span-7 text-muted-foreground">{row.values}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Import Result Feedback */}
        {result && (
          <div className="rounded-lg border border-border bg-card p-3 space-y-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-emerald-700">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                Import finished:{" "}
                {[
                  result.created !== undefined ? `${result.created} created` : null,
                  result.updated !== undefined ? `${result.updated} updated` : null,
                  result.categoriesCreated ? `${result.categoriesCreated} new categories` : null,
                  result.recipesSaved !== undefined ? `${result.recipesSaved} recipes saved` : null,
                  result.ingredientLinks ? `${result.ingredientLinks} ingredients linked` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
            {result.errors.length > 0 && (
              <div className="rounded border border-amber-300 bg-amber-50 p-2 space-y-1 text-amber-900">
                <p className="flex items-center gap-1 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  {result.errors.length} row(s) skipped:
                </p>
                <ul className="max-h-28 overflow-y-auto list-disc pl-4 space-y-0.5 text-[11px]">
                  {result.errors.map((err, idx) => (
                    <li key={idx}>
                      Line {err.line}: {err.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" size="sm" disabled={importing} onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
