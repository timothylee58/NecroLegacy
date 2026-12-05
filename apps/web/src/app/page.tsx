import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRight, Boxes, Code2, FileScan, ScanSearch, ShieldAlert, Skull, Sigma } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AutopsySlab, Bat, Fog, SurgicalLamp } from "@/components/autopsy/illustrations";

const WORKBENCH = "/workbench";

const STEPS = [
  { n: "I", name: "Vision extractor", body: "Scanned forms and printouts are deskewed, contrast-enhanced and split into cells. Image input only." },
  { n: "II", name: "Schema archaeologist", body: "Recovers record layouts, field offsets and foreign keys from fixed-width, COBOL and POS dumps." },
  { n: "III", name: "ML rot scorer", body: "An isolation forest scores every row as an outlier and places each entity in 3D space." },
  { n: "IV", name: "Rot detector", body: "Deterministic rules flag orphan keys, byte-offset overflows and negative inventory as critical." },
  { n: "V", name: "API resurrector", body: "Generates a typed FastAPI wrapper around the recovered schema, syntax-checked before you see it." },
];

const FEATURES = [
  { icon: ScanSearch, title: "Find silent data rot", body: "Corrupt rows that still parse are the dangerous ones. Every finding names the record, the field and the byte offset." },
  { icon: Sigma, title: "Scores come from math, not a model", body: "Rules and an isolation forest run first. The LLM only explains findings; it never computes a score." },
  { icon: Boxes, title: "See the whole system in 3D", body: "Entities sit on an autopsy table. Healthy ones pulse steadily, critical ones glow crimson. Every node also has a keyboard and screen-reader path." },
  { icon: FileScan, title: "Read scans, not just files", body: "Upload an image of a legacy report. Confident regions mark green, low-confidence or defective regions mark crimson." },
  { icon: Code2, title: "Ship a modern wrapper", body: "Leave with a FastAPI service that exposes the recovered records, ready to drop in front of the old system." },
  { icon: ShieldAlert, title: "Safe to try", body: "Built-in presets are synthetic. Uploads are size-limited and sanitized before any text reaches a prompt." },
];

const INPUTS = ["Fixed-width batch dumps", "COBOL copybook output", "POS and ERP exports", "Logistics inventory files", "Scanned legacy documents"];

function Section({ id, label, title, children }: { id: string; label: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="border-t border-border">
      <div className="mx-auto max-w-[80rem] px-8 py-20">
        <p className="label">{label}</p>
        <h2 id={`${id}-title`} className="mt-2 max-w-3xl font-display text-4xl uppercase leading-none tracking-notice text-foreground sm:text-5xl">
          {title}
        </h2>
        <div className="mt-12">{children}</div>
      </div>
    </section>
  );
}

function Specimen() {
  const rows = [
    { sev: "Critical", entity: "ORDER_LINE", detail: "customer_id 40817 has no parent in CUSTOMER", tone: "text-crimson-ink" },
    { sev: "Critical", entity: "INVENTORY", detail: "qty_on_hand = -14 at offset 212", tone: "text-crimson-ink" },
    { sev: "Medium", entity: "SKU_MASTER", detail: "price field outlier, isolation score 0.71", tone: "text-ochre" },
    { sev: "No anomalies", entity: "STORE", detail: "42 rows checked", tone: "text-verdigris" },
  ];
  return (
    <figure className="border border-border bg-slab" aria-label="Example autopsy report, synthetic data">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <span className="label">Case file · synthetic POS dump</span>
        <span className="font-mono text-xs text-muted-foreground">4 entities</span>
      </div>
      <div className="px-4 pb-2 pt-5">
        <p className="notice text-3xl sm:text-4xl">Cause of death:</p>
        <p className="notice text-3xl text-crimson-ink sm:text-4xl">Two critical anomalies</p>
      </div>
      <ul className="mt-4">
        {rows.map((r) => (
          <li key={r.entity} className="flex items-start gap-3 border-t border-border px-4 py-3">
            <Skull aria-hidden className={`mt-0.5 h-4 w-4 shrink-0 ${r.tone}`} />
            <div className="min-w-0">
              <p className="font-mono text-xs text-foreground">{r.entity}</p>
              <p className="mt-0.5 text-sm text-muted-foreground">{r.detail}</p>
            </div>
            <span className={`ml-auto shrink-0 text-xs font-semibold ${r.tone}`}>{r.sev}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

export default function Page() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[80rem] items-center gap-8 px-8">
          <Link href="/" className="flex items-center gap-2 font-display text-xl uppercase tracking-notice">
            <Bat className="h-4 w-8 text-tallow" />
            NecroLegacy
          </Link>
          <nav aria-label="Primary" className="ml-4 hidden gap-6 text-sm text-muted-foreground md:flex">
            <a className="hover:text-tallow" href="#how">How it works</a>
            <a className="hover:text-tallow" href="#features">Features</a>
            <a className="hover:text-tallow" href="#inputs">Supported files</a>
          </nav>
          <Button asChild size="sm" className="ml-auto">
            <Link href={WORKBENCH}>Open workbench</Link>
          </Button>
        </div>
      </header>

      <main id="main">
        <section aria-labelledby="hero-title" className="relative overflow-hidden">
          <div className="lamp-glow pointer-events-none absolute inset-0 motion-reduce:animate-none" aria-hidden />
          <SurgicalLamp className="pointer-events-none absolute left-1/2 top-0 hidden h-16 w-40 -translate-x-1/2 text-bone-dim lg:block" />
          <div className="relative mx-auto grid max-w-[80rem] gap-14 px-8 pb-24 pt-24 lg:grid-cols-[1.1fr_1fr] lg:items-center">
            <div>
              <p className="label">Digital autopsy for legacy systems</p>
              <h1 id="hero-title" className="notice mt-4 text-[clamp(2.75rem,6.2vw,5.5rem)]">
                Your legacy data is rotting.
                <span className="block text-crimson-ink">Find out where.</span>
              </h1>
              <p className="mt-6 max-w-xl text-base leading-relaxed text-muted-foreground">
                Drop in a COBOL, POS or batch dump, or a scan of a legacy report. NecroLegacy recovers the schema, scores every record for corruption, and hands you a modern API wrapper in minutes.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Button asChild size="default" className="h-12 px-6 text-base">
                  <Link href={WORKBENCH}>
                    Start a free autopsy <ArrowRight aria-hidden className="h-4 w-4" />
                  </Link>
                </Button>
                <Button asChild variant="outline" className="h-12 px-6 text-base">
                  <a href="#how">See how it works</a>
                </Button>
              </div>
              <p className="mt-4 text-sm text-muted-foreground">No sign-up. Try the built-in synthetic presets or upload your own file.</p>
            </div>
            <Specimen />
          </div>
          <Fog className="pointer-events-none absolute inset-x-0 bottom-0 motion-reduce:hidden" />
        </section>

        <section aria-label="Who it is for" className="border-t border-border">
          <div className="mx-auto flex max-w-[80rem] flex-wrap items-center gap-x-10 gap-y-3 px-8 py-6 text-sm text-muted-foreground">
            <span className="label">Built for teams modernizing</span>
            <span>ERP systems</span>
            <span>POS networks</span>
            <span>Logistics platforms</span>
            <span>Mainframe batch jobs</span>
          </div>
        </section>

        <Section id="how" label="How it works" title="Five procedures, always in this order">
          <ol className="border border-border">
            {STEPS.map((s) => (
              <li key={s.n} className="grid gap-2 border-b border-border px-5 py-5 last:border-b-0 sm:grid-cols-[4rem_14rem_1fr] sm:items-baseline sm:gap-6">
                <span className="font-display text-3xl text-tallow">{s.n}</span>
                <span className="font-mono text-sm">{s.name}</span>
                <span className="text-sm leading-relaxed text-muted-foreground">{s.body}</span>
              </li>
            ))}
          </ol>
        </Section>

        <Section id="features" label="Features" title="Everything you need to trust the old system again">
          <ul className="grid gap-x-12 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map(({ icon: Icon, title, body }) => (
              <li key={title}>
                <Icon aria-hidden className="h-6 w-6 text-tallow" />
                <h3 className="mt-4 text-base font-semibold">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{body}</p>
              </li>
            ))}
          </ul>
        </Section>

        <Section id="inputs" label="Supported files" title="Bring the files nobody wants to open">
          <div className="grid gap-10 lg:grid-cols-2 lg:items-center">
            <ul className="border border-border">
              {INPUTS.map((i) => (
                <li key={i} className="border-b border-border px-5 py-4 text-sm last:border-b-0">{i}</li>
              ))}
            </ul>
            <div className="relative">
              <AutopsySlab className="h-auto w-full text-bone-dim" />
            </div>
          </div>
          <p className="mt-6 max-w-2xl text-sm text-muted-foreground">Text dumps up to 5 MB and images up to 10 MB. Nothing leaves the analysis pipeline you configure.</p>
        </Section>

        <section aria-labelledby="cta-title" className="border-t border-border">
          <div className="mx-auto max-w-[80rem] px-8 py-24 text-center">
            <h2 id="cta-title" className="notice mx-auto max-w-3xl text-4xl sm:text-6xl">Open the case file</h2>
            <p className="mx-auto mt-4 max-w-xl text-muted-foreground">Run your first autopsy on a synthetic preset in under a minute.</p>
            <Button asChild className="mt-8 h-12 px-8 text-base">
              <Link href={WORKBENCH}>
                Open workbench <ArrowRight aria-hidden className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-[80rem] flex-wrap items-center justify-between gap-4 px-8 py-8 text-sm text-muted-foreground">
          <span className="font-display uppercase tracking-notice text-foreground">NecroLegacy</span>
          <span>Kiroween 2026 · Frankenstein category. Presets contain synthetic data only.</span>
        </div>
      </footer>
    </div>
  );
}
